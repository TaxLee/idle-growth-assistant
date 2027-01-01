import { checkSourceGroups, mergeRecords, reconcileIds, sameValue } from './archiveIdentity'
import { legacyField, remapDrafts, restoredDraft, workspaceValue } from './archiveDrafts'
import { legacyRun, remapLegacyRun } from './legacy'
import { checkMergedLinks } from './archiveLinks'
import type { Entry, Journal, Source } from './model'
import { remapCheck } from './checks'
import { remapPlan } from './planEvidence'
import { json } from './validateFields'
import { ZONE } from './time'
import { playerIds, validateJournal, workspaceGroup } from './validate'
import { remapValidation } from './validation/receipt'

type RestoreResult = { data: Journal; added: number; skipped: number; warnings: string[] }

function emptyDestination(data: Journal) {
  return (
    data.settings.timeZone === ZONE &&
    [
      data.observations,
      data.events,
      data.sources,
      data.aliases,
      data.deletions,
      data.workspace,
      data.balances,
      data.entries,
      data.planTrials,
      data.forecastChecks,
      data.validationRuns,
    ].every((table) => table.length === 0)
  )
}

function mergeSources(left: Source[], right: Source[], warnings: Set<string>) {
  const known = new Map(left.map((s) => [s.id, s]))
  for (const source of right) {
    const stored = known.get(source.id)
    if (!stored) {
      left.push(source)
      continue
    }
    if (
      source.format !== stored.format ||
      source.timeZone !== stored.timeZone ||
      source.rawText !== stored.rawText
    )
      throw new Error('同编号来源的原文、格式或时区冲突。')
    if (!stored.fileName && source.fileName) stored.fileName = source.fileName
    if (source.fileName && source.fileName !== stored.fileName)
      warnings.add('相同原文的文件名不同，保留本机名称。')
    if (!source.matches?.length) continue
    const seen = new Map(stored.matches?.map((link) => [link.observationId, link]))
    for (const link of source.matches) {
      const prior = seen.get(link.observationId)
      if (prior) {
        if (!sameValue(prior, link))
          throw new Error('来源原文第 ' + link.line + ' 行对应不同的记录。')
      } else (stored.matches ??= []).push(link)
    }
  }
}

const reviewWarning = '恢复的编辑、转生补记和交易草稿需先核对当前记录。'

function groupFor(workspace: Journal['workspace']) {
  const event = workspace.find((row) => row.id === 'overview.settlementEvent')?.value
  return (id: string) => {
    if (event && id.startsWith('overview.settlement')) return 'settlement.' + event
    return legacyField(id)[0]
  }
}

function mergeWorkspace(
  local: Journal,
  other: Journal,
  ids: ReadonlyMap<string, string>,
  warnings: Set<string>,
) {
  if (other.settings.timeZone !== local.settings.timeZone)
    warnings.add('显示时区不同，沿用本档时区。')
  // Only local forms can block an import. A file may contain both an old
  // workspace and the native draft that intentionally superseded it.
  const legacyGroups = new Set(local.workspace.map((row) => workspaceGroup(row.id)))
  const ownGroup = groupFor(local.workspace)
  const groups = new Set(local.workspace.map((row) => ownGroup(row.id)))
  const current = new Map(local.workspace.map((row) => [row.id, row.value]))
  const workspace = other.workspace.map(({ id, value }) => ({
    id,
    value: workspaceValue(id, value, ids),
  }))
  const incomingGroup = groupFor(workspace)
  for (const row of workspace) {
    const group = incomingGroup(row.id)
    if (
      legacyGroups.has(workspaceGroup(row.id)) ||
      groups.has(group) ||
      Object.hasOwn(local.drafts, group)
    ) {
      if (current.get(row.id) !== row.value)
        warnings.add('同组页面输入不同，保留本档已有的一整组。')
      continue
    }
    local.workspace.push(row)
  }
  for (const [key, value] of Object.entries(remapDrafts(other.drafts, ids))) {
    if (groups.has(key) || Object.hasOwn(local.drafts, key)) {
      if (local.drafts[key] !== value) warnings.add('同组草稿不同，保留本档内容。')
      continue
    }
    if (restoredDraft(key, value) !== value) warnings.add(reviewWarning)
    local.drafts[key] = value
  }
}

function identifier(value: unknown) {
  if (
    !value ||
    typeof value !== 'object' ||
    !('id' in value) ||
    typeof value.id !== 'string' ||
    !value.id
  )
    throw new Error('备份中的冻结记录缺少编号。')
  return value.id
}

// Frozen records are never regenerated. When two devices have given a
// calculator row different IDs, compare runs in one identity space but keep
// the original local row byte-for-byte if it is already present.
function mergeTable<T>(
  left: T[],
  right: T[],
  name: string,
  equivalent: (a: T, b: T) => boolean = sameValue,
) {
  const index = new Map(left.map((row) => [identifier(row), row]))
  for (const row of right) {
    const id = identifier(row)
    const present = index.get(id)
    if (present !== undefined) {
      if (!equivalent(present, row))
        throw new Error(name + '编号相同，内容冲突，请在空档恢复。')
    } else {
      left.push(row)
      index.set(id, row)
    }
  }
}

function sameEntry(a: Entry, b: Entry) {
  return (
    a.kind === b.kind &&
    a.createdAt === b.createdAt &&
    (a.payload === b.payload || sameValue(json(a.payload), json(b.payload)))
  )
}

function remapEntry(entry: Entry, ids: ReadonlyMap<string, string>) {
  if (entry.kind === 'validation') return remapValidation(entry, ids)
  if (entry.kind === 'check') return remapCheck(entry, ids)
  return remapPlan(entry, ids)
}

function mergeRuns(local: Journal, other: Journal, ids: ReadonlyMap<string, string>) {
  if (!other.validationRuns.length) return
  const known = new Map(local.validationRuns.map((row) => [identifier(row), row]))
  const noRename = new Map<string, string>()
  // Different devices can enumerate equivalent inputs in different orders.
  // Normalize only the detached copies used for the conflict check.
  function comparable(value: unknown) {
    const run = remapLegacyRun(value, noRename)
    run.inputs.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    return run
  }
  for (const row of other.validationRuns) {
    const originalId = identifier(row)
    if (sameValue(known.get(originalId), row)) continue
    const needsRemap = ids.size > 0 && legacyRun(row).inputs.some(([id]) => ids.has(id))
    const incoming = needsRemap ? remapLegacyRun(row, ids) : row
    const id = identifier(incoming)
    const present = known.get(id)
    if (present) {
      if (!sameValue(comparable(present), comparable(incoming)))
        throw new Error('同一预测验证的输入或结果冲突，请在空档恢复。')
    } else {
      local.validationRuns.push(incoming)
      known.set(id, incoming)
    }
  }
}

// Pure preview and commit share the same conflict rules. Only the returned
// copy is writable. A conflict in the last table discards the whole plan.
function examine(local: Journal, incoming: Journal) {
  validateJournal(local)
  if (incoming !== local) validateJournal(incoming)
  checkSourceGroups(local, incoming)
  const warnings = new Set<string>()
  const from = playerIds(incoming)
  const count = incoming.observations.length + incoming.events.length
  return { count, from, warnings }
}

// The dialog owns a detached file from the decoder. It needs validation
// and counts, without an extra full copy just for rendering the preview.
export function inspectEmpty(local: Journal, incoming: Journal): Omit<RestoreResult, 'data'> {
  const { count, from, warnings } = examine(local, incoming)
  if (!emptyDestination(local)) throw new Error('当前档已有记录或设置，请选择空档或合并。')
  checkMergedLinks(incoming)
  if (Object.keys(local.drafts).length) warnings.add('恢复将替换本档已有的草稿。')
  if (Object.entries(incoming.drafts).some(([key, raw]) => restoredDraft(key, raw) !== raw))
    warnings.add(reviewWarning)
  if (from.length > 1) warnings.add('存档有多个玩家 ID，请先核对身份再使用预测。')
  return {
    added: count,
    skipped: 0,
    warnings: [...warnings],
  }
}

export function combine(
  local: Journal,
  incoming: Journal,
  mode: 'empty' | 'merge',
): RestoreResult {
  if (mode === 'empty') {
    const summary = inspectEmpty(local, incoming)
    return { ...summary, data: structuredClone(incoming) }
  }
  const { count, from, warnings } = examine(local, incoming)
  if (mode !== 'merge') throw new Error('请重新选择恢复方式。')
  // Repeating a whole-file import needs only one detached copy. Avoid two
  // additional large arrays of records and the alias and ordering indexes.
  if (sameValue(local, incoming)) {
    checkMergedLinks(local)
    if (from.length > 1) warnings.add('存档有多个玩家 ID，请先核对身份。')
    return { data: structuredClone(local), added: 0, skipped: count, warnings: [...warnings] }
  }
  const existing = playerIds(local)
  if (new Set([...existing, ...from]).size > 1) {
    throw new Error(
      '玩家 ID 冲突（' + [...existing, ...from].join('、') + '），请在不同空档恢复。',
    )
  }

  const data = structuredClone(local)
  const other = structuredClone(incoming)
  const ids = reconcileIds(data, other)
  const { added, skipped, keptKnownAt } = mergeRecords(data, other)
  if (keptKnownAt) warnings.add('相同记录的首次获知时间不同，保留本档版本。')
  mergeSources(data.sources, other.sources, warnings)
  mergeTable(data.balances, other.balances, '余额')
  mergeTable(data.planTrials, other.planTrials, '冻结方案')
  mergeTable(data.forecastChecks, other.forecastChecks, '预测对账')
  // Only a proven alias can change a frozen input reference. Renumber
  // before matching the composite key and comparing the signed result.
  const entries = ids.size
    ? other.entries.map((entry) => remapEntry(entry, ids))
    : other.entries
  mergeTable(data.entries, entries, '冻结记录', sameEntry)
  mergeRuns(data, other, ids)
  mergeWorkspace(data, other, ids, warnings)
  validateJournal(data)
  checkMergedLinks(data)
  return { data, added, skipped, warnings: [...warnings] }
}
