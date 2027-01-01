import type { Archive, Journal, Observation, Source } from './model'
import { fields, list, text } from './legacyFields'
import { linkTargets, matchExists, type LinkTarget } from './archiveLinks'
import { checkSourceGroups } from './archiveIdentity'
import { parseText, previousTxtRules, replayLegacyTxtSource } from './text'
import { normalizeLegacyWorkspace, validateJournal } from './validate'

export { combine, inspectEmpty } from './archiveMerge'

const packageName = 'idle-growth-journal'
const nativeVersion = 15

// The old version describes which tables the file contains. In particular a
// missing v14 validation table is a damaged file, not a pre-validation backup.
const introduced: Record<keyof Journal, number> = {
  observations: 1,
  events: 1,
  sources: 1,
  settings: 1,
  deletions: 2,
  workspace: 3,
  aliases: 5,
  historyRevision: 5,
  balances: 6,
  planTrials: 8,
  forecastChecks: 9,
  validationRuns: 14,
  entries: nativeVersion,
  drafts: nativeVersion,
}

function unpack(text: string): Journal {
  let input: unknown
  try {
    input = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    throw new Error('文件不是有效的 JSON，请重新选择完整备份。')
  }
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    !('schemaVersion' in input)
  )
    throw new Error('找不到备份版本，请选择成长助手生成的完整备份。')
  const { schemaVersion, ...fields }: Record<string, unknown> = input
  if (
    typeof schemaVersion !== 'number' ||
    !Number.isInteger(schemaVersion) ||
    schemaVersion < 1 ||
    schemaVersion > nativeVersion
  )
    throw new Error('不支持此备份版本，请核对文件或更新应用。')
  const native = schemaVersion === nativeVersion
  if (native) {
    if (fields.format !== packageName) throw new Error('不是成长助手的完整备份格式。')
    delete fields.format
  }
  for (const key of Object.keys(fields)) {
    if (!Object.hasOwn(introduced, key))
      throw new Error('备份包含无法识别的字段「' + key + '」。')
  }
  for (const [key, since] of Object.entries(introduced)) {
    if (schemaVersion < since) {
      if (Object.hasOwn(fields, key)) throw new Error('此版本不支持字段「' + key + '」。')
      if (key !== 'historyRevision') fields[key] = key === 'drafts' ? {} : []
    } else if (!Object.hasOwn(fields, key)) {
      if (key === 'aliases' && !native) fields.aliases = []
      else if (key !== 'historyRevision')
        throw new Error('备份缺少字段「' + key + '」，请检查是否完整。')
    }
  }
  if (!native) fields.workspace = normalizeLegacyWorkspace(fields.workspace)
  validateJournal(fields)
  return fields
}

type Claim = { id: string; line: number; original?: Observation; linked?: LinkTarget }
type Replay = Awaited<ReturnType<typeof parseText>>

// The source text may legitimately contain skipped or invalid lines. Only
// require a parsed row for claims actually present, never import extra rows.
function compareRows(source: Source, parsed: Replay, claims: Claim[]): string | undefined {
  if (parsed.source.id !== source.id) return '来源摘要与原文不符。'
  const rows = new Map(parsed.rows.map((row) => [row.sourceLine, row]))
  for (const { id, line, original, linked } of claims) {
    const replay = rows.get(line)
    const hint = '来源原文第 ' + line + ' 行'
    if (!replay || replay.id !== id) return hint + '与记录编号不符。'
    if (linked && !matchExists(linked, replay)) return hint + '找不到对应的实测版本。'
    // Imported order can only be proven when the first saved version is
    // known. Older archives kept the last position after a manual reorder.
    if (!original || original.firstKnownAt === undefined || original.editedAt !== undefined)
      continue
    const { time, level, note } = original
    if (
      replay.level !== level ||
      replay.time.timestamp !== time.timestamp ||
      replay.time.precision !== time.precision ||
      replay.time.timeZone !== time.timeZone ||
      (replay.note ?? '') !== (note ?? '')
    )
      return hint + '与首次记录的等级、时间或备注不符。'
  }
}

async function replaySources(data: Journal) {
  if (!data.sources.length) return
  const byFile = new Map<string, Claim[]>()
  const links = linkTargets(data)
  function claim(id: string, sourceId?: string, line?: number, fact?: Observation) {
    if (sourceId === undefined || line === undefined) return
    const earliest = fact?.revisions?.[0]?.row ?? fact
    const list = byFile.get(sourceId) ?? []
    list.push({ id, line, original: earliest && 'level' in earliest ? earliest : undefined })
    byFile.set(sourceId, list)
  }
  for (const row of data.observations) claim(row.id, row.sourceFileId, row.sourceLine, row)
  for (const deletion of data.deletions) {
    // Imported events may reference the line as evidence, but they are
    // not the level measurement generated from that line.
    if (deletion.kind !== 'observation') continue
    const { row, id, sourceFileId, sourceLine } = deletion
    claim(id, sourceFileId, sourceLine, row && 'level' in row ? row : undefined)
  }
  // Process files one at a time to keep the replay bounded by the largest
  // file, even for many editions of the same history.
  files: for (const source of data.sources) {
    const claims = byFile.get(source.id) ?? []
    for (const link of source.matches ?? [])
      claims.push({ id: link.observationId, line: link.line, linked: links.get(link.recordId) })
    const parsed = await parseText(
      source.rawText,
      source.format,
      source.timeZone,
      source.fileName,
    )
    const problem = compareRows(source, parsed, claims)
    if (!problem) continue
    // Before date parsing was tightened, malformed TXT dates could leave
    // the previous date in effect. Never mix interpretations within a file.
    if (source.format === 'txt' && parsed.source.id === source.id && parsed.issues.length) {
      for (const rules of previousTxtRules) {
        const legacy = await replayLegacyTxtSource(source, rules)
        if (!compareRows(source, legacy, claims)) continue files
      }
    }
    throw new Error(problem)
  }
}

export async function decodeBackup(json: string): Promise<Journal> {
  const data = unpack(json)
  checkSourceGroups(data)
  await replaySources(data)
  return data
}

// 2026-12-30.1 sorted all aliased inputs by ID. The original verifier
// reconstructs observations first, including versions later deleted.
// Restore that grouping only for v14, preserving order inside each group.
function compatibleRuns({ validationRuns, events, deletions }: Archive) {
  if (!validationRuns.length) return validationRuns
  const eventIds = new Set(events.map((event) => event.id))
  for (const d of deletions) if (d.kind === 'event') eventIds.add(d.id)
  if (!eventIds.size) return validationRuns
  return validationRuns.map((value) => {
    const run = fields(value)
    const observations: unknown[] = []
    const changes: unknown[] = []
    for (const tuple of list(run.inputs)) {
      const group = eventIds.has(text(list(tuple)[0])) ? changes : observations
      group.push(tuple)
    }
    return { ...run, inputs: [...observations, ...changes] }
  })
}

// Source replay uses Web Crypto. The download flow calls decodeBackup on
// this exact string before marking either export as successful.
export function encodeBackup(data: Journal, legacy = false): string {
  validateJournal(data)
  checkSourceGroups(data)
  const { drafts, entries, ...archive } = data
  if (legacy)
    return JSON.stringify({
      schemaVersion: 14,
      ...archive,
      validationRuns: compatibleRuns(archive),
    })
  return JSON.stringify({
    schemaVersion: nativeVersion,
    format: packageName,
    ...archive,
    drafts,
    entries,
  })
}
