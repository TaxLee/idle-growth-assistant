import type { Archive, Entry, History, Journal } from './model'
import { check, integer, list, object, text, tick, unique, zone } from './validateFields'
import { deletion, validateFact } from './validateFact'
import {
  validateBalance,
  validateLedger,
  validateOrigins,
  validateSource,
} from './validateReferences'
import { validateLegacy } from './legacy'
import { validateCheck } from './checks'
import { validatePlanSource } from './planEvidence'
import { validateReceipts } from './validation/freeze'
import { validateWorkspace } from './validateWorkspace'
export { validateFact, validateSource }
export { normalizeLegacyWorkspace, workspaceGroup } from './validateWorkspace'

const archiveKeys = [
  'settings',
  'observations',
  'events',
  'deletions',
  'sources',
  'aliases',
  'balances',
  'historyRevision',
  'workspace',
  'forecastChecks',
  'planTrials',
  'validationRuns',
]

export function playerIds(history: History): string[] {
  const players = new Set<string>()
  for (const row of history.observations) {
    if (row.playerId === undefined) continue
    check(
      typeof row.playerId === 'string' && /^\d+$/.test(row.playerId),
      '玩家 ID 必须以数字文本保存。',
    )
    players.add(row.playerId)
  }
  return [...players]
}

function rows(input: unknown, validate: (value: unknown) => void, ids: Set<string>) {
  list(input)
  for (const value of input) {
    object(value)
    text(value.id, '编号')
    unique(ids, value.id)
    validate(value)
  }
}

function recordTables(
  data: Record<string, unknown>,
  ids: Set<string>,
): asserts data is Record<string, unknown> & Archive {
  object(data.settings, ['timeZone'])
  zone(data.settings.timeZone)
  if (data.historyRevision !== undefined) integer(data.historyRevision, '历史版本')
  rows(
    data.observations,
    (value) => {
      validateFact(value)
      check('level' in value, '观测列表混入了事件。')
    },
    ids,
  )
  rows(
    data.events,
    (value) => {
      validateFact(value)
      check('type' in value, '事件列表混入了等级观测。')
    },
    ids,
  )
  rows(data.deletions, deletion, ids)
  rows(data.balances, validateBalance, ids)
  rows(data.sources, validateSource, ids)
  rows(
    data.aliases,
    (item) => {
      object(item, ['id', 'recordId'])
      text(item.recordId, '对应记录编号')
    },
    ids,
  )
  rows(data.planTrials, object, ids)
  list(data.forecastChecks)
  list(data.validationRuns)
  list(data.workspace)
  for (const entry of data.workspace) {
    object(entry, ['id', 'value'])
    text(entry.id, '页面字段')
    check(typeof entry.value === 'string', '页面草稿需要文本。')
  }
}

// Daily edits only re-check records and cross-table references. Full frozen
// receipt verification is reserved for backup and recovery.
export function validateRecords(data: unknown): asserts data is Archive {
  object(data)
  const ids = new Set<string>()
  recordTables(data, ids)
  validateOrigins(data, ids)
  validateLedger(data)
}

function archive(value: unknown, native: boolean): asserts value is Archive {
  object(value, native ? [...archiveKeys, 'drafts', 'entries'] : archiveKeys)
  validateRecords(value)
  validateWorkspace(value.workspace)
}

export function validateArchive(value: unknown): asserts value is Archive {
  archive(value, false)
  validateLegacy(value)
}

function receipt(value: unknown): asserts value is Entry {
  object(value, ['id', 'kind', 'createdAt', 'payload'])
  text(value.id, '冻结记录编号')
  tick(value.createdAt)
  check(
    value.kind === 'plan' || value.kind === 'validation' || value.kind === 'check',
    '冻结记录类型无法识别。',
  )
  text(value.payload, '冻结记录')
}

function journalShape(value: unknown): asserts value is Journal {
  archive(value, true)
  check('drafts' in value && 'entries' in value, '缺少本档草稿或冻结记录。')
  object(value.drafts)
  for (const [name, content] of Object.entries(value.drafts)) {
    text(name, '草稿字段')
    check(
      !['__proto__', 'constructor', 'prototype'].includes(name) && typeof content === 'string',
      '请核对本档草稿的名称和值。',
    )
  }
  rows(value.entries, receipt, new Set())
}

export function validateJournal(value: unknown): asserts value is Journal {
  journalShape(value)
  const checkedOrigins = validateLegacy(value)
  if (!value.entries.length) return
  for (const item of value.entries) {
    if (item.kind === 'check') validateCheck(item)
    if (item.kind === 'plan') validatePlanSource(item, value)
  }
  validateReceipts(value, value.entries, checkedOrigins)
}
