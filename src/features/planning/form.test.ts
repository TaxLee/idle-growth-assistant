import { expect, test } from 'vitest'
import { blank } from '../../domain/model'
import { rounds } from '../../domain/planner'
import { timeline } from '../../domain/timeline'
import { budget } from '../../domain/workbook'
import {
  editTarget,
  goalsFor,
  planInput,
  restoreTargets,
  roundInput,
  scheduleInput,
} from './form'

const calculator = {
  'current.exp': '20500',
  'current.attack': '17000',
  'current.bonus': '17000',
  'current.crit': '17000',
  'current.other': '12190',
  'target.attack': '18000',
  'target.bonus': '18000',
  'target.crit': '18000',
  'target.other': '14000',
  experienceOverride: '23000',
}
const zone = 'Asia/Shanghai'

test('旧档从三项同值改成分项时，没改的两项沿用共同目标，空白则保留', () => {
  const restored = { policy: 'stats', individual: '1', common: '19000', attack: '19010' }
  const goals = goalsFor(restored, calculator, {})
  expect(goals.targets).toEqual({ attack: '19010', bonus: '19000', crit: '19000' })
  expect(budget(goals.panel, goals.targets, goals.scope).cost).toBe(2924742426660000000000n)
  expect(goalsFor({ ...restored, crit: '' }, calculator, {}).targets.crit).toBeUndefined()
})

test('旧档回到五维时跟随计算器，重新调整附加项仅保存本档自定值', () => {
  const draft = { policy: 'all', exp: '9', other: '10' }
  const automatic = goalsFor(draft, calculator, {})
  expect(automatic.targets).toMatchObject({ exp: '23000', other: '14000' })
  expect(automatic.manual).toBe(false)
  const change = editTarget(automatic, 'other', '14001')
  expect(change).toEqual({ policy: 'priority', exp: '23000', other: '14001' })
  const custom = goalsFor({ ...draft, ...change }, calculator, {})
  expect(custom.targets).toMatchObject({ exp: '23000', other: '14001' })
})

test('自定不足一天的期限可复用旧档，明确零增量保留，过多小数或非正期限不参与推演', () => {
  const goals = goalsFor({}, calculator, {})
  const draft = { horizonPreset: 'custom', customDays: '0.5', fallback: '0' }
  expect(scheduleInput(goals, draft, zone)).toMatchObject({ days: 0.5, fallbackRaw: '0' })
  expect(scheduleInput(goals, { ...draft, customDays: '1.000001' }, zone).days).toBe(1.000001)
  for (const customDays of ['0', '1.0000001', '0x1', '366.1'])
    expect(() => scheduleInput(goals, { ...draft, customDays }, zone)).toThrow()
})

test('五维和历史三维使用同一份原值，未记录的余额保持未知', () => {
  for (const [policy, cost, level] of [
    [undefined, 3621136008660000000000n, 15356125n],
    ['stats', 1378657503000000000000n, 11129752n],
  ] as const) {
    const goals = goalsFor(policy ? { policy } : {}, calculator, {})
    const input = planInput(goals)
    expect(input.balance).toBeUndefined()
    expect(budget(input.panel, input.targets, input.scope)).toMatchObject({ cost, level })
  }
})

test('部分手改保留其余联动，经验、生命值一起固定，恢复目标不丢日程', () => {
  const draft = { attack: '18100', customDays: '19', 'rounds.wait': '8' }
  const goals = goalsFor(draft, calculator, { attack: '17100' })
  expect(goals.panel.attack).toBe('17100')
  expect(goals.targets).toMatchObject({ attack: '18100', crit: '18000' })
  const edited = { ...draft, ...editTarget(goals, 'exp', '23000.25') }
  expect(edited).toMatchObject({ exp: '23000.25', other: '14000' })
  const next = { ...calculator, 'target.other': '14800', 'target.crit': '19400' }
  const updated = goalsFor(edited, next, {})
  expect(updated.targets).toMatchObject({ other: '14000', crit: '19400' })
  expect(updated.deltas.exp).toBe('2500.25')
  expect(restoreTargets(edited)).toEqual({ customDays: '19', 'rounds.wait': '8' })
  expect(calculator.experienceOverride).toBe('23000')
})

test('只有明确的小数经验目标时不会添加战斗属性，零余额也可核对', () => {
  const goals = goalsFor({ exp: '1.05' }, {}, { exp: '1', attack: '3', bonus: '7', crit: '5' })
  expect(planInput(goals, 0n)).toMatchObject({ balance: '0', targets: { exp: '1.05' } })
  expect(goals.targets).toEqual({ exp: '1.05' })
  expect(goals.deltas).toEqual({ exp: '0.05' })
  expect(goals.mode).toBe('target')
})

test('只由计算器暴击目标联动经验，明确空白保持原值', () => {
  const goals = goalsFor(
    { crit: '3', attack: '' },
    { 'target.crit': '10', 'target.attack': '4' },
    { exp: '13', crit: '7' },
  )
  expect(goals.targets).toEqual({ exp: '13', crit: '3' })
  expect(goals.deltas.crit).toBe('0')
  const common = goalsFor({ common: '2' }, {}, { crit: '7', attack: '6', bonus: '1' })
  expect(common.targets).toEqual({ attack: '2', bonus: '2', crit: '2' })
})

test('无目标时用战斗三项最低值加一作试算，日程仍默认按期限', () => {
  const goals = goalsFor({}, {}, { attack: '3', bonus: '5', crit: '4' })
  expect(goals.preview).toBe(true)
  expect(goals.targets).toEqual({ attack: '4', bonus: '4', crit: '4' })
  expect(goals.mode).toBe('deadline')
})

test('旧档优先项忽略计算器两项附加目标，空白和非法输入不能变成零', () => {
  const custom = goalsFor({ policy: 'priority', other: '13000' }, calculator, {})
  expect(custom.targets.exp).toBeUndefined()
  expect(custom.targets.other).toBe('13000')
  expect(() => planInput(goalsFor({ other: '4.1' }, calculator, {}))).toThrow('生命值目标')
  expect(() => planInput(goalsFor({ exp: '4.011' }, calculator, {}))).toThrow('经验加成目标')
  expect(() => planInput(goalsFor({ exp: '9' }, {}, {}))).toThrow('缺经验加成原值')
  expect(() => planInput(goalsFor({}, {}, {}))).toThrow('目标')
})

test('日程保留自定天数与跨午夜窗口，原始增量保持整数精度', () => {
  const goals = goalsFor({}, calculator, {})
  const draft = {
    horizonPreset: 'custom',
    customDays: '14',
    limited: '1',
    windowStart: '21:15',
    windowEnd: '08:00',
    intervals: '3+5+6',
    overhead: '12',
    fallback: '9007199254740993001',
  }
  expect(scheduleInput(goals, draft, zone)).toMatchObject({
    days: 14,
    mode: 'target',
    zone,
    intervals: '3+5+6',
    window: { start: '21:15', end: '08:00' },
    overheadMinutes: 12,
    fallbackRaw: draft.fallback,
  })
  expect(scheduleInput(goals, { ...draft, horizonPreset: '30' }, zone).days).toBe(30)
  expect(() => scheduleInput(goals, { ...draft, customDays: '367' }, zone)).toThrow('366')
  expect(() => scheduleInput(goals, { ...draft, overhead: '1.5' }, zone)).toThrow('耗时')
  expect(() => scheduleInput(goals, { ...draft, fallback: '1e3' }, zone)).toThrow('日增量')
})

test('仅预算时不强行要求三项原值，按期限提高最低值必须有三项', () => {
  const goals = goalsFor({}, {}, { exp: '1' })
  expect(() => scheduleInput(goals, {}, zone)).toThrow('攻击力原值')
  expect(scheduleInput(goalsFor({ exp: '5' }, {}, { exp: '1' }), {}, zone).targets).toEqual({
    exp: '5',
  })
})

test('多轮只有自动期限可自行延长，手动速度只影响后续轮次', () => {
  expect(roundInput({}, '1000000', 17n)).toMatchObject({
    schedule: 'auto',
    growth: 'auto',
    hours: 72,
    extend: true,
    target: '1000000',
    budgetRaw: '17',
  })
  const input = roundInput({
    'rounds.schedule': 'fixed',
    'rounds.growth': 'manual',
    'rounds.horizon': '64',
    'rounds.wait': '0',
    'rounds.duration': '24',
    'rounds.pause': '2',
    'rounds.rate': '1',
  })
  expect(input).toMatchObject({
    hours: 64,
    extend: false,
    firstHours: 0,
    roundHours: 24,
    overheadHours: 2,
    manualRateAaPerDay: 1,
  })
  expect(input.current).toBeUndefined()
  expect(() => roundInput({ 'rounds.horizon': '' })).toThrow('小时')
  expect(roundInput({ 'rounds.growth': 'manual', 'rounds.rate': '0' }).manualRateAaPerDay).toBe(
    0,
  )
  expect(() => roundInput({ 'rounds.growth': 'manual', 'rounds.rate': '-1' })).toThrow('速率')
})

test('手填 AA 日增量在整数立方边界前后一单位及回读时均不会跨级', () => {
  const data = blank()
  data.observations = [
    {
      id: 'anchor',
      source: 'manual',
      sequence: 1,
      level: '10',
      time: { timestamp: 0, timeZone: zone, precision: 'second' },
    },
  ]
  const line = timeline(data, 0)
  const start = {
    'rounds.schedule': 'fixed',
    'rounds.growth': 'manual',
    'rounds.wait': '0',
    'rounds.duration': '24',
    'rounds.horizon': '24',
  }
  const at = (rate: string) => {
    const draft = Object.freeze({ ...start, 'rounds.rate': rate })
    const input = roundInput(draft)
    const row = rounds(line, input).rows[1]
    expect(JSON.stringify(input)).toContain(rate)
    expect(rounds(line, structuredClone(input)).rows[1]).toEqual(row)
    return row
  }
  expect(at('1.000006000012000007')).toMatchObject({
    level: '1000002',
    power: 1000006000012000008n,
  })
  expect(at('1.000006000012000006').level).toBe('1000001')
  expect(at('1.000006000012000008').level).toBe('1000002')
  expect(at('1.0000060000120000069').level).toBe('1000001')
  expect(at('999.999999999999999998').level).toBe('9999999')
  expect(at('999.999999999999999999').level).toBe('10000000')
  expect(at('0.00').level).toBe('1')
  expect(at('0.000000000000000007').level).toBe('2')
  expect(at('180.780473172831077124').power).toBe(180780473172831077125n)
})

test('实测值互相冲突时不从计算器回填同一项，其他原值仍可试算', () => {
  const goals = goalsFor(
    {},
    calculator,
    { attack: '17000' },
    { exp: '经验加成原值冲突，请核对记录。' },
  )
  expect(goals.panel.exp).toBeUndefined()
  expect(goals.panel.bonus).toBe('17000')
  expect(() => planInput(goals)).toThrow('原值冲突')
})
test('从固定轮长恢复自动日程时，隐藏的非法停顿不参与输入', () => {
  const input = roundInput({ 'rounds.schedule': 'auto', 'rounds.pause': 'bad' })
  expect(input.overheadHours).toBe(0)
})

test('计算器已选择手填经验却留空时，计划保留空白，不自动恢复联动', () => {
  const blankManual = goalsFor(
    {},
    { ...calculator, 'manual.exp': '1', experienceOverride: '', 'target.exp': '' },
    {},
  )
  expect(blankManual.targets.exp).toBeUndefined()
  expect(blankManual.values.exp).toBe('')
})

test('假设增量保留手填文本，给冻结回执传规范十进制', () => {
  const draft = { fallback: '０００９００７１９９２５４７４０９９３' }
  const request = scheduleInput(goalsFor({}, calculator, {}), draft, zone)
  expect(request.fallbackRaw).toBe('9007199254740993')
  expect(draft.fallback.startsWith('０００')).toBe(true)
})
