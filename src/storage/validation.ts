import {
  attributeOcrFields,
  workbookInstant,
  hasCalculatorReading,
} from '../domain/calculatorMeasurement'
import { checkId, type ForecastCheck } from '../forecast/forecastCheck'
import { overviewDayTarget } from '../forecast/horizons'
import { dayMs } from '../forecast/rates'
import { operationWindows } from '../forecast/scheduleWindows'
import { floorStat } from '../forecast/schedule'
import {
  planVersion,
  terminalRule,
  timeTolerance,
  type PlanTrial,
} from '../forecast/planTrial'
import {
  workbookExperienceRate,
  validateWorkbookMeasurement,
  type WorkbookScenario,
} from '../domain/workbookScenario'
import type {
  BalanceObservation,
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
import { panelFields } from '../domain/history'
import { ledgerReferences } from '../domain/rebirthLedger'
import { parseLevel } from '../domain/power'

import { readWorkspaceRows, type WorkspaceRow } from './workspace'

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

function knowledgeTime(value: unknown, label: string): asserts value is number {
  integer(value, 0, label)
  if (value > 8640000000000000)
    throw new Error(label + '超出可表示的日期范围。')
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
  'firstKnownAt',
  'editedAt',
  'revisions',
]

function provenance(row: ObjectFields) {
  string(row.id, '记录编号')
  if (row.editedAt !== undefined) knowledgeTime(row.editedAt, '修订时间戳')
  if (row.firstKnownAt !== undefined) {
    knowledgeTime(row.firstKnownAt, '首次获知时刻')
    if (typeof row.editedAt === 'number' && row.editedAt < row.firstKnownAt)
      throw new Error('修订早于首次获知时刻。')
  }
  if (row.revisions !== undefined) {
    if (!Array.isArray(row.revisions) || !row.revisions.length)
      throw new Error('修订来源无效。')
    let last = -1
    for (const v of row.revisions) {
      object(v, '旧版本')
      fields(v, ['until', 'row'])
      knowledgeTime(v.until, '修订时刻')
      object(v.row, '旧记录')
      if (
        v.until < last ||
        v.until < Number(row.firstKnownAt ?? 0) ||
        v.row.revisions !== undefined ||
        v.row.id !== row.id ||
        v.row.firstKnownAt !== row.firstKnownAt ||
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

function validatePanel(panel: unknown) {
  if (panel === undefined) return
  object(panel, '已确认面板')
  fields(panel, [...panelFields])
  for (const raw of Object.values(panel)) power(raw)
}

export function validateObservation(
  value: unknown,
): asserts value is Observation {
  object(value, '观测')
  fields(value, [
    ...common,
    'level',
    'screenshotText',
    'confirmedFinalLevel',
    'observedPanel',
    'observedBalanceRaw',
    'observedRealm',
    'calculator',
    'calculatorReading',
    'attributeOcr',
  ])
  if (value.calculatorReading !== undefined) {
    if (value.calculator !== undefined)
      throw Error('同一条记录含有两份计算器实测。')
    const reading = value.calculatorReading
    object(reading, '计算器实测')
    fields(reading, ['rebirthAt', 'experiencePerMinute', 'experienceUnit'])
    if (reading.rebirthAt !== undefined) {
      string(reading.rebirthAt, '转生时间')
      workbookInstant(reading.rebirthAt)
    }
    if (
      reading.experiencePerMinute !== undefined ||
      reading.experienceUnit !== undefined
    ) {
      string(reading.experiencePerMinute, '每分钟经验收益')
      string(reading.experienceUnit, '经验单位')
      workbookExperienceRate(
        reading.experiencePerMinute,
        reading.experienceUnit as WorkbookScenario['experienceUnit'],
      )
    }
  }
  if (value.confirmedFinalLevel !== undefined) {
    if (value.level !== '1') throw Error('转生前等级须关联 1 级记录。')
    if (value.confirmedFinalLevel !== null) level(value.confirmedFinalLevel)
  }
  validatePanel(value.observedPanel)
  if (value.observedBalanceRaw !== undefined) power(value.observedBalanceRaw)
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
  if (value.attributeOcr !== undefined) {
    const evidence = value.attributeOcr
    object(evidence, '属性截图来源')
    fields(evidence, [...attributeOcrFields])
    const row = value as unknown as Observation
    if (!hasCalculatorReading(row) || !Object.keys(evidence).length)
      throw Error('属性截图来源需要关联计算器实测。')
    for (const key of attributeOcrFields) {
      const item = evidence[key]
      if (item === undefined) continue
      object(item, '属性识别来源')
      fields(item, ['value', 'text'])
      power(item.value)
      string(item.text, '属性识别原文')
      const saved =
        row.observedPanel?.[key] ??
        row.calculator?.current[panelFields.indexOf(key)]
      if (
        item.text.length > 2048 ||
        saved === undefined ||
        BigInt(saved).toString() !== item.value
      )
        throw Error('属性截图来源与原值不符或原文过长。')
    }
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
      if (value.confirmedFinalLevel != null) level(value.confirmedFinalLevel)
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
      fields(value, [
        ...base,
        'upgradeName',
        'costPowerRaw',
        'rebirthId',
        'before',
        'after',
        'beforeMeasurement',
      ])
      if (value.beforeMeasurement !== undefined) {
        object(value.beforeMeasurement, '面板来源')
        fields(value.beforeMeasurement, ['observationId', 'asOf'])
        string(value.beforeMeasurement.observationId, '面板实测编号')
        knowledgeTime(value.beforeMeasurement.asOf, '面板核对时刻')
      }
      if (value.rebirthId !== undefined) string(value.rebirthId, '关联转生')
      validatePanel(value.before)
      validatePanel(value.after)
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
  fields(value, [
    'id',
    'kind',
    'source',
    'sourceFileId',
    'sourceLine',
    'deletedAt',
    'row',
  ])
  if (value.deletedAt !== undefined || value.row !== undefined) {
    knowledgeTime(value.deletedAt, '删除时刻')
    const row = value.row
    object(row, '删除前版本')
    if (value.kind === 'observation') validateObservation(row)
    else validateEvent(row)
    if (
      row.id !== value.id ||
      row.source !== value.source ||
      row.sourceFileId !== value.sourceFileId ||
      row.sourceLine !== value.sourceLine ||
      value.deletedAt < Number(row.editedAt ?? row.firstKnownAt ?? 0)
    )
      throw new Error('删除前版本的来源、原始行或时刻不符。')
  }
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

export interface BackupV6 extends Omit<BackupV5, 'schemaVersion'> {
  schemaVersion: 6
  balances: BalanceObservation[]
}

export interface BackupV7 extends Omit<BackupV6, 'schemaVersion'> {
  schemaVersion: 7
}

export function validateBalance(
  value: unknown,
): asserts value is BalanceObservation {
  object(value, '余额快照')
  fields(value, ['id', 'eventId', 'phase', 'source', 'versions'])
  string(value.id, '余额编号')
  string(value.eventId, '所属事件')
  if (
    value.source !== 'manual' ||
    !['beforeSettlement', 'afterSettlement', 'afterPurchase'].includes(
      String(value.phase),
    ) ||
    !Array.isArray(value.versions) ||
    !value.versions.length
  )
    throw new Error('余额阶段、来源或版本无效。')
  let previous = -1
  for (const v of value.versions) {
    object(v, '余额版本')
    fields(v, ['knownAt', 'time', 'powerRaw'])
    knowledgeTime(v.knownAt, '余额获知时刻')
    time(v.time, false)
    if (v.knownAt < previous || (previous === -1 && v.powerRaw === null))
      throw new Error('余额版本顺序无效。')
    if (v.powerRaw !== null) power(v.powerRaw)
    previous = v.knownAt
  }
}

export interface BackupV8 extends Omit<BackupV7, 'schemaVersion'> {
  schemaVersion: 8
  planTrials: PlanTrial[]
}

export function validateTrial(value: unknown): asserts value is PlanTrial {
  object(value, '冻结单')
  fields(value, [
    'model',
    'terminal',
    'slot',
    'revision',
    'anchor',
    'anchorId',
    'cutoff',
    'level',
    'age',
    'panel',
    'balance',
    'environment',
    'context',
    'horizon',
    'overhead',
    'zone',
    'daily',
    'cost',
    'payout',
    'fallback',
    'priority',
    'goals',
    'candidates',
    'selected',
    'steps',
    'sources',
    'initialSpend',
    'initialAt',
    'id',
    'frozenAt',
  ])
  if (
    value.model !== planVersion ||
    value.terminal !== terminalRule ||
    typeof value.slot !== 'string' ||
    !['1', '2', '3'].includes(value.slot)
  )
    throw Error('冻结单版本、档位或终点约定无效。')
  for (const k of ['anchor', 'cutoff', 'frozenAt']) knowledgeTime(value[k], k)
  for (const k of ['revision', 'horizon', 'overhead', 'selected'])
    integer(value[k], 0, k)
  if (value.age !== undefined) integer(value.age, 0, '轮龄')
  string(value.anchorId, '起点编号')
  string(value.context, '规划环境')
  zone(value.zone)
  if (value.environment !== undefined) string(value.environment, '环境来源')
  if (
    value.daily !== undefined &&
    (!Array.isArray(value.daily) ||
      value.daily.length !== 2 ||
      value.daily[0] === value.daily[1] ||
      value.daily.some(
        (x) => typeof x !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(x),
      ))
  )
    throw Error('规划窗口无效。')
  function panel(v: unknown) {
    object(v, '规划面板')
    fields(v, [...panelFields])
    for (const k of ['attack', 'crit', 'bonus']) power(v[k])
    if (v.other !== undefined) power(v.other)
    if (
      v.exp !== undefined &&
      (typeof v.exp !== 'string' || !/^\d+(\.\d{1,2})?$/.test(v.exp))
    )
      throw Error('经验面板无效。')
  }
  level(value.level)
  panel(value.panel)
  power(value.balance)
  if (value.fallback !== undefined) power(value.fallback)
  if (value.initialSpend !== undefined) {
    power(value.initialSpend)
    knowledgeTime(value.initialAt, '首笔购买时刻')
  }
  object(value.priority, '配点')
  fields(value.priority, ['exp', 'other'])
  for (const x of Object.values(value.priority)) if (x !== undefined) power(x)
  if (value.goals !== undefined) {
    object(value.goals, '目标')
    fields(value.goals, ['attack', 'crit', 'bonus'])
    for (const k of ['attack', 'crit', 'bonus']) power(value.goals[k])
  }
  if (
    !['workbook', 'receipt'].includes(String(value.cost)) ||
    !['cube', 'paired', 'unknown'].includes(String(value.payout))
  )
    throw Error('冻结单情景无效。')
  if (
    !Array.isArray(value.candidates) ||
    value.candidates.length > 768 ||
    !Array.isArray(value.steps) ||
    !value.steps.length ||
    !Array.isArray(value.sources)
  )
    throw Error('冻结单缺少日程、步骤或来源。')
  const t = value as unknown as PlanTrial
  if (
    t.anchor > t.cutoff ||
    t.cutoff > t.frozenAt ||
    !t.horizon ||
    t.horizon > 366 * 86400000 ||
    t.frozenAt >= t.anchor + t.horizon ||
    t.id !== '规划-' + t.slot + '-' + t.anchor
  )
    throw Error('冻结单起点或时序无效。')
  const windows = operationWindows(t.anchor, t.horizon, t.zone, t.daily)
  for (const c of value.candidates) {
    object(c, '候选')
    fields(c, ['offsets', 'floor', 'hit', 'complete', 'direct'])
    power(c.floor)
    if (
      typeof c.complete !== 'boolean' ||
      (c.direct !== undefined && typeof c.direct !== 'boolean') ||
      !Array.isArray(c.offsets) ||
      c.offsets.length > 366
    )
      throw Error('冻结候选无效。')
    let last = -1
    for (const n of c.offsets) {
      integer(n, 0, '转生偏移')
      if (
        n <= last ||
        !windows.some((w) => n >= w.start && n + t.overhead <= w.end)
      )
        throw Error('候选日程越界。')
      last = n + t.overhead
    }
    if (c.hit !== undefined) {
      integer(c.hit, 0, '达标用时')
      if (c.hit > t.horizon || !t.goals) throw Error('达标用时越界。')
    }
  }
  if (!t.candidates[t.selected]?.complete) throw Error('冻结单选定路径无效。')
  const chosen = t.candidates[t.selected]
  const offsets = chosen.offsets.filter(
    (n) => chosen.hit === undefined || n + t.overhead <= chosen.hit,
  )
  if (t.steps.length !== offsets.length)
    throw Error('实行动作数与选定日程不符。')
  for (const [i, r] of value.steps.entries()) {
    object(r, '计划步骤')
    fields(r, [
      'offset',
      'elapsed',
      'start',
      'level',
      'baselineLevel',
      'settled',
      'spent',
      'balance',
      'before',
      'after',
      'basis',
      'ids',
    ])
    integer(r.elapsed, 0, '成长时长')
    if (r.offset !== offsets[i] || r.elapsed > offsets[i])
      throw Error('步骤偏移无效。')
    level(r.start)
    level(r.level)
    if (r.baselineLevel !== undefined) level(r.baselineLevel)
    panel(r.before)
    panel(r.after)
    for (const k of ['settled', 'spent', 'balance']) power(r[k])
    string(r.basis, '成长依据')
    if (!Array.isArray(r.ids)) throw Error('步骤来源无效。')
    r.ids.forEach((x) => string(x, '来源编号'))
    {
      const cash = i
        ? BigInt(t.steps[i - 1].balance)
        : BigInt(t.balance) - BigInt(t.initialSpend ?? '0')
      if (cash < 0n) throw Error('冻结单初始购买超过可用余额。')
      if (
        cash + BigInt(t.steps[i].settled) - BigInt(t.steps[i].spent) !==
        BigInt(t.steps[i].balance)
      )
        throw Error('冻结单预算不守恒。')
    }
  }
  if (
    chosen.floor !== String(floorStat(t.steps.at(-1)!.after)) ||
    (t.initialAt !== undefined &&
      (t.initialAt < t.anchor ||
        t.initialAt > t.anchor + offsets[0] ||
        t.frozenAt > t.initialAt + timeTolerance))
  )
    throw Error('冻结单的终点或首次购买时刻不一致。')
  if (!t.sources.some((s) => s?.id === t.anchorId))
    throw Error('冻结单缺少起点来源。')
  if (t.frozenAt > t.anchor + offsets[0] + timeTolerance)
    throw Error('冻结晚于首次操作窗口。')
  for (const r of value.sources) {
    object(r, '冻结来源')
    fields(r, ['id', 'known'])
    string(r.id, '编号')
    if (r.known !== null) {
      knowledgeTime(r.known, '获知时刻')
      if (r.known > t.cutoff) throw Error('冻结包含截点后的来源。')
    }
  }
}
export interface BackupV9 extends Omit<BackupV8, 'schemaVersion'> {
  schemaVersion: 9
  forecastChecks: ForecastCheck[]
}

export interface BackupV10 extends Omit<BackupV9, 'schemaVersion'> {
  schemaVersion: 10
}

export interface BackupV11 extends Omit<BackupV10, 'schemaVersion'> {
  schemaVersion: 11
}

export function validateForecastCheck(
  row: unknown,
): asserts row is ForecastCheck {
  object(row, '预测对账')
  fields(row, [
    'id',
    'savedAt',
    'basis',
    'originAt',
    'originId',
    'originLevel',
    'issuedAt',
    'targetAt',
    'predictedLevel',
    'model',
  ])
  for (const key of ['id', 'originId', 'model'] as const) string(row[key], key)
  knowledgeTime(row.originAt, '预测起点')
  knowledgeTime(row.issuedAt, '预测显示时刻')
  knowledgeTime(row.savedAt, '保存时刻')
  knowledgeTime(row.targetAt, '预测目标时刻')
  level(row.originLevel)
  level(row.predictedLevel)
  if (
    (row.basis !== 'view' && row.basis !== 'observation') ||
    row.originAt > row.issuedAt ||
    row.issuedAt > row.savedAt ||
    row.savedAt >= row.targetAt ||
    row.targetAt !==
      (row.basis === 'view'
        ? overviewDayTarget(row.issuedAt)
        : row.originAt + dayMs) ||
    row.id !== checkId(row as unknown as ForecastCheck)
  )
    throw Error('预测对账的编号或时刻无效。')
}

export function migrateBackup(value: unknown): BackupV11 {
  object(value, '备份')
  if (
    value.schemaVersion !== 1 &&
    value.schemaVersion !== 2 &&
    value.schemaVersion !== 3 &&
    value.schemaVersion !== 4 &&
    value.schemaVersion !== 5 &&
    value.schemaVersion !== 6 &&
    value.schemaVersion !== 7 &&
    value.schemaVersion !== 8 &&
    value.schemaVersion !== 9 &&
    value.schemaVersion !== 10 &&
    value.schemaVersion !== 11
  )
    throw new Error('不支持此备份版本，请保留原文件。')
  fields(value, [
    'schemaVersion',
    'observations',
    'events',
    'sources',
    'settings',
    ...(value.schemaVersion >= 5 ? ['historyRevision', 'aliases'] : []),
    ...(value.schemaVersion >= 6 ? ['balances'] : []),
    ...(value.schemaVersion >= 9 ? ['forecastChecks'] : []),
    ...(value.schemaVersion >= 8 ? ['planTrials'] : []),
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
  const balances =
    value.schemaVersion >= 6 ? rows(value.balances, validateBalance) : []
  const planTrials =
    value.schemaVersion >= 8 ? rows(value.planTrials, validateTrial) : []
  const forecastChecks =
    value.schemaVersion >= 9
      ? rows(value.forecastChecks, validateForecastCheck)
      : []
  if (new Set(forecastChecks.map((c) => c.id)).size !== forecastChecks.length)
    throw Error('预测对账编号重复。')
  ledgerReferences(events, balances, deletions, observations)
  const workspace =
    value.schemaVersion >= 3 ? readWorkspaceRows(value.workspace) : []
  if (new Set(workspace.map((row) => row.id)).size !== workspace.length)
    throw new Error('页面数据含有重复字段。')
  const ids = new Set<string>()
  for (const row of [
    ...observations,
    ...events,
    ...sources,
    ...deletions,
    ...balances,
    ...planTrials,
  ]) {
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
        ...observations.filter(hasCalculatorReading),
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
    schemaVersion: 11,
    forecastChecks,
    planTrials,
    balances,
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
