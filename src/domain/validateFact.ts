import { attributes, type Fact, type Deletion, type Panel, type Scenario } from './model'
import { parseLevel } from './power'
import {
  check,
  text,
  sourceId,
  keys,
  object,
  integer,
  tick,
  raw,
  level,
  when,
  list,
  experienceUnits,
  localClock,
  type Fields,
} from './validateFields'

const provenance = ['id', 'source', 'sourceFileId', 'sourceLine']
const shared = [
  ...provenance,
  'time',
  'sequence',
  'note',
  'firstKnownAt',
  'editedAt',
  'revisions',
]
const observationFields = [
  ...shared,
  'level',
  'confirmedFinalLevel',
  'screenshotText',
  'observedBalanceRaw',
  'observedPanel',
  'calculator',
  'calculatorReading',
  'attributeOcr',
  'battleScreenshotText',
  'playerId',
  'playerName',
  'stageFloor',
  'observedRealm',
  'experienceCorrectionPercent',
]
const eventFields = {
  rebirth: ['actualSettledPowerRaw', 'confirmedFinalLevel'],
  realm_change: ['realmName'],
  version_change: ['gameVersion'],
  talent_change: ['talentTier', 'expBonusDisplay'],
  upgrade: ['upgradeName', 'costPowerRaw', 'before', 'after', 'rebirthId', 'beforeMeasurement'],
}

function source(row: Fields, observation: boolean) {
  text(row.id, '记录编号')
  if (row.source === 'csv_import' || row.source === 'txt_import') {
    sourceId(row.sourceFileId)
    integer(row.sourceLine, '原文行号', 1)
    return
  }
  check(
    row.source === 'manual' ||
      row.source === (observation ? 'screenshot' : 'confirmed_history'),
    '记录来源不适用于此类型。',
  )
  check(
    row.sourceFileId === undefined && row.sourceLine === undefined,
    '仅文件导入的记录可带原文行号。',
  )
}

function panel(input: unknown): asserts input is Panel | undefined {
  if (input === undefined) return
  object(input, attributes)
  for (const amount of Object.values(input)) raw(amount)
}

function experience(row: Fields) {
  const { experiencePerMinute, experienceUnit } = row
  text(experiencePerMinute, '每分钟经验')
  text(experienceUnit, '经验单位')
  const index = experienceUnits.indexOf(experienceUnit)
  check(
    index >= 0 &&
      /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(experiencePerMinute) &&
      Number.isFinite(Number(experiencePerMinute) * 1000 ** index),
    '请核对每分钟经验和单位。',
  )
}

const readingFields = ['experienceUnit', 'experiencePerMinute', 'rebirthAt']
function measurement(input: unknown): asserts input is Scenario | undefined {
  if (input === undefined) return
  object(input, [
    ...readingFields,
    'level',
    'observedAt',
    'levelOverride',
    'experienceOverride',
    'current',
    'targets',
  ])
  text(input.level, '快照等级')
  parseLevel(input.level)
  experience(input)
  check(localClock(input.rebirthAt) <= localClock(input.observedAt), '观测时间早于转生时间。')
  for (const name of ['levelOverride', 'experienceOverride']) {
    check(input[name] === undefined || typeof input[name] === 'string', '手填目标须为文本。')
  }
  list(input.current)
  list(input.targets)
  check(input.current.length === attributes.length, '实测快照需要五项面板原值。')
  for (const n of input.current)
    check(typeof n === 'string' && /^\d+$/.test(n), '面板原值需要整数文本。')
  // A saved measurement can predate the completion of the scenario's targets.
  for (const goal of input.targets) check(typeof goal === 'string', '面板目标须为文本。')
}

function calculatorEvidence(row: Fields) {
  const { observedPanel, calculator, calculatorReading, attributeOcr } = row
  panel(observedPanel)
  measurement(calculator)
  if (calculatorReading !== undefined) {
    check(!calculator, '不能在一笔记录中保留两份计算器实测。')
    object(calculatorReading, readingFields)
    if (calculatorReading.rebirthAt !== undefined) localClock(calculatorReading.rebirthAt)
    if (
      calculatorReading.experienceUnit !== undefined ||
      calculatorReading.experiencePerMinute !== undefined
    )
      experience(calculatorReading)
  }
  if (attributeOcr === undefined) return
  object(attributeOcr, attributes)
  check(
    (calculator || calculatorReading) && Object.keys(attributeOcr).length,
    '请核对属性截图对应的计算器实测。',
  )
  for (const [i, key] of attributes.entries()) {
    if (!Object.hasOwn(attributeOcr, key)) continue
    const proof = attributeOcr[key]
    object(proof, ['text', 'value'])
    raw(proof.value)
    text(proof.text, '截图原文')
    const recorded = observedPanel?.[key] ?? calculator?.current[i]
    check(
      proof.text.length <= 2048 &&
        recorded !== undefined &&
        BigInt(recorded).toString() === proof.value,
      '截图凭据与对应属性原值不符或原文过长。',
    )
  }
}

function observation(row: Fields) {
  keys(row, observationFields)
  level(row.level)
  if (row.confirmedFinalLevel !== undefined) {
    check(row.level === '1', '只有 1 级观测可带转生前等级。')
    if (row.confirmedFinalLevel !== null) level(row.confirmedFinalLevel)
  }
  if (row.observedBalanceRaw !== undefined) raw(row.observedBalanceRaw)
  if (row.source === 'screenshot') text(row.screenshotText, '截图原文')
  else
    check(
      row.screenshotText === undefined,
      '手动及导入记录请保留原来源，补录截图请使用战斗信息字段。',
    )
  if (row.battleScreenshotText !== undefined) text(row.battleScreenshotText, '战斗截图原文')
  if (row.observedRealm !== undefined) text(row.observedRealm, '秘境名')
  for (const field of ['playerId', 'stageFloor', 'playerName', 'experienceCorrectionPercent']) {
    const value = row[field]
    if (value === undefined) continue
    text(value, '玩家或战斗记录')
    check(
      value.length <= 256 && value === value.trim() && !/[\r\n\t]/.test(value),
      '战斗记录需为一行文本，最多 256 个字符。',
    )
    if (field === 'playerId' || field === 'stageFloor')
      check(/^\d+$/.test(value), '玩家 ID 和关卡层数只能包含数字。')
    if (field === 'experienceCorrectionPercent')
      check(/^[+-]?\d+(\.\d+)?$/.test(value), '请核对经验修正百分数。')
  }
  if (
    row.calculator !== undefined ||
    row.observedPanel !== undefined ||
    row.calculatorReading !== undefined ||
    row.attributeOcr !== undefined
  )
    calculatorEvidence(row)
}

function event(row: Fields) {
  switch (row.type) {
    case 'rebirth':
      if (row.actualSettledPowerRaw !== undefined) raw(row.actualSettledPowerRaw)
      if (row.confirmedFinalLevel != null) level(row.confirmedFinalLevel)
      break
    case 'realm_change':
      if (row.realmName !== undefined) text(row.realmName, '秘境名')
      break
    case 'version_change':
      text(row.gameVersion, '游戏版本')
      break
    case 'talent_change':
      text(row.talentTier, '异能阶级')
      if (row.expBonusDisplay !== undefined) text(row.expBonusDisplay, '加成显示值')
      break
    case 'upgrade':
      text(row.upgradeName, '强化名称')
      if (row.costPowerRaw !== undefined) raw(row.costPowerRaw)
      if (row.rebirthId !== undefined) text(row.rebirthId, '转生编号')
      panel(row.before)
      panel(row.after)
      if (row.beforeMeasurement !== undefined) {
        object(row.beforeMeasurement, ['asOf', 'observationId'])
        tick(row.beforeMeasurement.asOf)
        text(row.beforeMeasurement.observationId, '面板来源编号')
      }
      break
    default:
      throw new Error('无法识别这个事件类型。')
  }
  keys(row, [...shared, 'type', ...eventFields[row.type]])
}

function sameSource(a: Fields, b: Fields) {
  check(
    provenance.every((key) => a[key] === b[key]),
    '记录编号或来源与原版不一致。',
  )
}

// Process the flat version list iteratively. Reject nested chains before walking them.
function edition(row: Fields) {
  const isLevel = !Object.hasOwn(row, 'type')
  source(row, isLevel)
  integer(row.sequence, '同刻顺序')
  check(row.note === undefined || typeof row.note === 'string', '备注须为文本。')
  when(row.time, !isLevel && row.type !== 'rebirth')
  if (row.firstKnownAt !== undefined) tick(row.firstKnownAt)
  if (row.editedAt !== undefined) {
    tick(row.editedAt)
    check(row.editedAt >= (row.firstKnownAt ?? 0), '修订早于首次获知。')
  }
  if (isLevel) observation(row)
  else event(row)
  return row.editedAt ?? row.firstKnownAt ?? 0
}

export function validateFact(row: unknown): asserts row is Fact {
  object(row)
  edition(row)
  if (row.revisions === undefined) return
  list(row.revisions)
  check(row.revisions.length, '修订列表为空。')
  let previous: number | undefined
  for (const item of row.revisions) {
    object(item, ['until', 'row'])
    const { until, row: past } = item
    tick(until)
    object(past)
    check(past.revisions === undefined, '旧版本不能嵌套修订。')
    const start = edition(past)
    sameSource(row, past)
    check(
      row.type === past.type && row.firstKnownAt === past.firstKnownAt,
      '修订更改了原始记录类型或首次获知时刻。',
    )
    check(
      (previous === undefined || past.editedAt === previous) && until >= start,
      '修订时间或版本顺序错误。',
    )
    previous = until
  }
  check(row.editedAt === previous, '末次修订与当前记录不一致。')
}

export function deletion(row: unknown): asserts row is Deletion {
  object(row, [...provenance, 'kind', 'deletedAt', 'row'])
  check(row.kind === 'observation' || row.kind === 'event', '请核对删除标记的类型。')
  source(row, row.kind === 'observation')
  if (row.deletedAt === undefined && row.row === undefined) return
  tick(row.deletedAt)
  object(row.row)
  sameSource(row, row.row)
  validateFact(row.row)
  const isObservation = 'level' in row.row
  check(
    isObservation === (row.kind === 'observation') &&
      row.deletedAt >= (row.row.editedAt ?? row.row.firstKnownAt ?? 0),
    '删除前版本的类型或时刻不符。',
  )
}
