import type { Deletion, Fact, Journal, Observation, Source } from './model'
import { parseSourceReadings, previousTxtRules, type TxtDateRules } from './text'

export type LinkTarget = Fact | Deletion
type Reading = Pick<Observation, 'time' | 'level'>

export function linkTargets(data: Journal) {
  const required = new Set<string>()
  for (const source of data.sources)
    for (const item of source.matches ?? []) required.add(item.recordId)
  const found = new Map<string, LinkTarget>()
  if (required.size) {
    for (const table of [data.observations, data.events, data.deletions]) {
      for (const row of table) if (required.has(row.id)) found.set(row.id, row)
    }
    if (found.size !== required.size) throw new Error('原文对应的记录已丢失。')
  }
  return found
}

// A linked row may have been corrected after import. A match requires one
// compatible edition when the earliest version is available. Even with no
// edition, the fixed type of a rebirth always implies a level of one.
export function matchExists(link: LinkTarget, reading: Reading) {
  const target = 'kind' in link ? link.row : link
  if (!target) return 'kind' in link && (link.kind === 'observation' || reading.level === '1')
  if ('type' in target && (target.type !== 'rebirth' || reading.level !== '1')) return false
  const first = target.revisions?.[0]?.row ?? target
  if (first.firstKnownAt === undefined || first.editedAt !== undefined) return true
  const matches = (row: Fact) =>
    row.time.precision !== 'date' &&
    row.time.timestamp === reading.time.timestamp &&
    ('level' in row
      ? row.level === reading.level
      : row.type === 'rebirth' && reading.level === '1')
  return matches(target) || target.revisions?.some((version) => matches(version.row))
}

function mismatch(
  source: Source,
  targets: ReadonlyMap<string, LinkTarget>,
  legacy?: TxtDateRules,
) {
  const rows = parseSourceReadings(source, legacy)
  for (const link of source.matches ?? []) {
    const reading = rows.get(link.line)
    const target = targets.get(link.recordId)
    if (
      !reading ||
      !target ||
      !link.observationId.startsWith('import:' + reading.time.timestamp + ':') ||
      !matchExists(target, reading)
    )
      return link.line
  }
}

// A merged pair may have more evidence than either input. Revisit matches
// using the same parser as async source replay, without running Web Crypto
// inside the synchronous commit. Only files with matches need a second pass.
export function checkMergedLinks(data: Journal) {
  const targets = linkTargets(data)
  if (!targets.size) return
  for (const source of data.sources) {
    if (!source.matches?.length) continue
    const line = mismatch(source, targets)
    if (
      line !== undefined &&
      (source.format !== 'txt' ||
        previousTxtRules.every((rules) => mismatch(source, targets, rules) !== undefined))
    )
      throw new Error('来源原文第 ' + line + ' 行找不到对应的实测版本，无法恢复。')
  }
}
