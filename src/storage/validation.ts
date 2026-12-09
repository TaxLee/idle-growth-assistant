import {
  validateWorkbookMeasurement,
  type WorkbookScenario,
} from '../domain/workbookScenario'
import type {
  Deletion,
  RecordAlias,
  HistoryEvent,
  Observation,
  Settings,
  SourceFile,
} from '../domain/history'
import {
  isMinuteAligned,
  normalizeDate,
  validateTimeZone,
} from '../domain/historyTime'
import { parseLevel } from '../domain/power'

import { validateWorkspaceRow, type WorkspaceRow } from './workspace'

type ObjectFields = Record<string, unknown>

function object(value: unknown, label: string): asserts value is ObjectFields {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    throw new Error(label + '必须为对象。')
}

function fields(value: ObjectFields, allowed: string[]) {
  for (const key of Object.keys(value))
    if (!allowed.includes(key)) throw new Error('无法识别字段 ' + key + '。')
}

function string(value: unknown, label: string): asserts value is string {
  if (typeof value !== 'string' || !value.trim())
    throw new Error(label + '必须为非空文本。')
}

function integer(
  value: unknown,
  min: number,
  label: string,
): asserts value is number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min)
    throw new Error(label + '必须为有效整数。')
}

function level(value: unknown) {
  string(value, '等级')
  if (parseLevel(value).toString() !== value)
    throw new Error('等级必须为规范的正整数十进制字符串。')
}

function power(value: unknown) {
  if (typeof value !== 'string' || !/^(?:0|[1-9]\d*)$/.test(value))
    throw new Error('神力必须为非负整数十进制字符串。')
}

function zone(value: unknown) {
  string(value, '时区')
  validateTimeZone(value)
}

function time(value: unknown, allowDate: boolean) {
  object(value, '时间')
  zone(value.timeZone)
  if (value.precision === 'date' && allowDate) {
    fields(value, ['precision', 'timeZone', 'date'])
    string(value.date, '日期')
    if (normalizeDate(value.date) !== value.date)
      throw new Error('日期必须为 YYYY-MM-DD。')
    return
  }
  fields(value, ['precision', 'timeZone', 'timestamp'])
  if (value.precision !== 'minute' && value.precision !== 'second')
    throw new Error('时间精度无效。')
  integer(value.timestamp, -8640000000000000, '时间戳')
  if (
    value.timestamp > 8640000000000000 ||
    value.timestamp % 1000 !== 0 ||
    (value.precision === 'minute' &&
      !isMinuteAligned(value.timestamp, value.timeZone as string))
  )
    throw new Error('时间戳超出有效范围或精度。')
}

const common = [
  'id',
  'source',
  'sourceFileId',
  'sourceLine',
  'sequence',
  'time',
  'note',
  'editedAt',
  'revisions',
]

function provenance(row: ObjectFields) {
  string(row.id, '记录编号')
  if (row.editedAt !== undefined) integer(row.editedAt, 0, '修订时间戳')
  if (row.revisions !== undefined) {
    if (!Array.isArray(row.revisions) || !row.revisions.length)
      throw new Error('修订来源无效。')
    let last = -1
    for (const v of row.revisions) {
      object(v, '旧版本')
      fields(v, ['until', 'row'])
      integer(v.until, 0, '修订时刻')
      object(v.row, '旧记录')
      if (
        v.until < last ||
        v.row.revisions !== undefined ||
        v.row.id !== row.id ||
        v.row.type !== row.type ||
        v.row.source !== row.source ||
        v.row.sourceFileId !== row.sourceFileId ||
        v.row.sourceLine !== row.sourceLine
      )
        throw new Error('修订来源或顺序无效。')
      if ('level' in row) validateObservation(v.row)
      else validateEvent(v.row)
      if (
        ((v.row.editedAt as number | undefined) ?? 0) > v.until ||
        (last >= 0 && v.row.editedAt !== last)
      )
        throw new Error('旧版本时刻无效。')
      last = v.until
    }
    if (row.editedAt !== last) throw new Error('修订时刻与末版不一致。')
  }
  integer(row.sequence, 0, '同刻顺序')
  if (row.note !== undefined && typeof row.note !== 'string')
    throw new Error('备注必须为文本。')
  if (row.source === 'txt_import' || row.source === 'csv_import') {
    string(row.sourceFileId, '来源编号')
    integer(row.sourceLine, 1, '原始行号')
  } else if (
    (row.source !== 'manual' &&
      row.source !== 'screenshot' &&
      row.source !== 'confirmed_history') ||
    row.sourceFileId !== undefined ||
    row.sourceLine !== undefined
  ) {
    throw new Error('记录来源无效。')
  }
}

export function validateObservation(
  value: unknown,
): asserts value is Observation {
  object(value, '观测')
  fields(value, [
    ...common,
    'level',
    'screenshotText',
    'observedRealm',
    'calculator',
  ])
  if (value.calculator !== undefined) {
    const input = value.calculator
    object(input, '计算器实测')
    const required = [
      'level',
      'experiencePerMinute',
      'experienceUnit',
      'rebirthAt',
      'observedAt',
    ]
    fields(input, [
      ...required,
      'levelOverride',
      'experienceOverride',
      'current',
      'targets',
    ])
    for (const key of required) string(input[key], key)
    for (const key of ['levelOverride', 'experienceOverride'])
      if (input[key] !== undefined && typeof input[key] !== 'string')
        throw new Error('计算器目标须为文本。')
    for (const key of ['current', 'targets'])
      if (
        !Array.isArray(input[key]) ||
        !input[key].every((n) => typeof n === 'string')
      )
        throw new Error('计算器属性无效。')
    validateWorkbookMeasurement(input as unknown as WorkbookScenario)
  }
  if (value.observedRealm !== undefined) string(value.observedRealm, '观测秘境')
  if (value.source === 'screenshot')
    string(value.screenshotText, '截图来源与识别原文')
  else if (value.screenshotText !== undefined)
    throw new Error('截图原文仅适用于截图记录。')
  provenance(value)
  time(value.time, false)
  level(value.level)
  if (value.source === 'confirmed_history')
    throw new Error('历史说明仅适用于事件。')
}

export function validateEvent(value: unknown): asserts value is HistoryEvent {
  object(value, '事件')
  provenance(value)
  if (value.source === 'screenshot')
    throw new Error('截图来源仅适用于等级观测。')
  const base = [...common, 'type']
  time(value.time, value.type !== 'rebirth')
  switch (value.type) {
    case 'rebirth':
      fields(value, [...base, 'actualSettledPowerRaw', 'confirmedFinalLevel'])
      if (value.actualSettledPowerRaw !== undefined)
        power(value.actualSettledPowerRaw)
      if (value.confirmedFinalLevel !== undefined)
        level(value.confirmedFinalLevel)
      break
    case 'realm_change':
      fields(value, [...base, 'realmName'])
      if (value.realmName !== undefined) string(value.realmName, '秘境名')
      break
    case 'talent_change':
      fields(value, [...base, 'talentTier', 'expBonusDisplay'])
      string(value.talentTier, '异能阶级')
      if (value.expBonusDisplay !== undefined)
        string(value.expBonusDisplay, '经验显示值')
      break
    case 'version_change':
      fields(value, [...base, 'gameVersion'])
      string(value.gameVersion, '游戏版本')
      break
    case 'upgrade':
      fields(value, [...base, 'upgradeName', 'costPowerRaw'])
      string(value.upgradeName, '强化名')
      if (value.costPowerRaw !== undefined) power(value.costPowerRaw)
      break
    default:
      throw new Error('无法识别事件类型。')
  }
}

export function validateSource(value: unknown): asserts value is SourceFile {
  object(value, '来源')
  fields(value, ['id', 'rawText', 'format', 'timeZone', 'fileName', 'matches'])
  if (
    typeof value.id !== 'string' ||
    !/^[a-f0-9]{64}$/.test(value.id) ||
    typeof value.rawText !== 'string'
  )
    throw new Error('来源摘要或原始文本无效。')
  if (value.format !== 'txt' && value.format !== 'csv')
    throw new Error('来源格式无效。')
  if (value.fileName !== undefined) string(value.fileName, '文件名')
  if (value.matches !== undefined) {
    if (!Array.isArray(value.matches)) throw new Error('导入匹配无效。')
    const ids = new Set<string>()
    const targets = new Set<string>()
    for (const match of value.matches) {
      object(match, '匹配行')
      fields(match, ['observationId', 'recordId', 'line'])
      string(match.observationId, '原始观察编号')
      string(match.recordId, '对应记录编号')
      integer(match.line, 1, '原文行号')
      if (ids.has(match.observationId) || targets.has(match.recordId))
        throw new Error('导入对应关系重复。')
      ids.add(match.observationId)
      targets.add(match.recordId)
    }
  }
  zone(value.timeZone)
}

export function validateSettings(value: unknown): asserts value is Settings {
  object(value, '设置')
  fields(value, ['timeZone'])
  zone(value.timeZone)
}

export interface BackupV1 {
  schemaVersion: 1
  observations: Observation[]
  events: HistoryEvent[]
  sources: SourceFile[]
  settings: Settings
}

export interface BackupV2 extends Omit<BackupV1, 'schemaVersion'> {
  schemaVersion: 2
  deletions: Deletion[]
}

export interface BackupV3 extends Omit<BackupV2, 'schemaVersion'> {
  schemaVersion: 3
  workspace: WorkspaceRow[]
}

function validateDeletion(value: unknown): asserts value is Deletion {
  object(value, '删除记录')
  fields(value, ['id', 'kind', 'source', 'sourceFileId', 'sourceLine'])
  provenance({ ...value, sequence: 0 })
  if (value.kind === 'observation' && value.source === 'confirmed_history')
    throw new Error('历史说明仅适用于事件。')
  if (value.kind !== 'observation' && value.kind !== 'event')
    throw new Error('删除记录的类型无效。')
}

/** V1 had no recorded deletions. Preserve all of its rows and original sources. */
export interface BackupV4 extends Omit<BackupV3, 'schemaVersion'> {
  schemaVersion: 4
}

export interface BackupV5 extends Omit<BackupV4, 'schemaVersion'> {
  schemaVersion: 5
  aliases?: RecordAlias[]
  historyRevision?: number
}

export function migrateBackup(value: unknown): BackupV5 {
  object(value, '备份')
  if (
    value.schemaVersion !== 1 &&
    value.schemaVersion !== 2 &&
    value.schemaVersion !== 3 &&
    value.schemaVersion !== 4 &&
    value.schemaVersion !== 5
  )
    throw new Error('不支持此备份版本，请保留原文件。')
  fields(value, [
    'schemaVersion',
    'observations',
    'events',
    'sources',
    'settings',
    ...(value.schemaVersion === 5 ? ['historyRevision', 'aliases'] : []),
    ...(value.schemaVersion !== 1 ? ['deletions'] : []),
    ...(value.schemaVersion >= 3 ? ['workspace'] : []),
  ])
  if (value.historyRevision !== undefined)
    integer(value.historyRevision, 0, '原库版本')
  validateSettings(value.settings)
  function rows<T>(
    input: unknown,
    check: (row: unknown) => asserts row is T,
  ): T[] {
    if (!Array.isArray(input)) throw new Error('备份缺少有效的数据列表。')
    return input.map((row: unknown) => {
      check(row)
      return row
    })
  }
  const observations = rows<Observation>(
    value.observations,
    validateObservation,
  )
  const events = rows<HistoryEvent>(value.events, validateEvent)
  const sources = rows<SourceFile>(value.sources, validateSource)
  const deletions =
    value.schemaVersion === 1
      ? []
      : rows<Deletion>(value.deletions, validateDeletion)
  const workspace =
    value.schemaVersion >= 3
      ? rows<WorkspaceRow>(value.workspace, validateWorkspaceRow)
      : []
  if (new Set(workspace.map((row) => row.id)).size !== workspace.length)
    throw new Error('页面数据含有重复字段。')
  const ids = new Set<string>()
  for (const row of [...observations, ...events, ...sources, ...deletions]) {
    if (ids.has(row.id)) throw new Error('备份中存在重复编号。')
    ids.add(row.id)
  }
  const origins = new Map(
    sources.map((s) => [
      s.id,
      { format: s.format, lines: s.rawText.split(/\r\n?|\n/).length },
    ]),
  )
  for (const row of [...observations, ...events, ...deletions]) {
    if (row.sourceFileId !== undefined) {
      const origin = origins.get(row.sourceFileId)
      if (
        !origin ||
        origin.format + '_import' !== row.source ||
        row.sourceLine! > origin.lines
      )
        throw new Error('记录缺少有效来源或行号越界。')
    }
  }
  const aliases: RecordAlias[] = []
  if (value.aliases !== undefined) {
    if (!Array.isArray(value.aliases)) throw new Error('实测对应编号列表无效。')
    const records = new Set(
      [
        ...observations.filter((o) => o.calculator),
        ...events.filter((e) => e.type === 'rebirth'),
        ...deletions,
      ].map((r) => r.id),
    )
    for (const alias of value.aliases) {
      object(alias, '对应编号')
      fields(alias, ['id', 'recordId'])
      string(alias.id, '另一设备编号')
      string(alias.recordId, '实测编号')
      if (ids.has(alias.id) || !records.has(alias.recordId))
        throw new Error('实测对应编号冲突。')
      ids.add(alias.id)
      aliases.push({ id: alias.id, recordId: alias.recordId })
    }
  }
  return {
    schemaVersion: 5,
    ...(aliases.length > 0 && { aliases }),
    ...(value.historyRevision !== undefined && {
      historyRevision: value.historyRevision,
    }),
    workspace,
    deletions,
    observations,
    events,
    sources,
    settings: value.settings,
  }
}
