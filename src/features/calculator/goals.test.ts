import 'fake-indexeddb/auto'
import { expect, it } from 'vitest'
import { readFields } from '../../app/drafts'
import { calculatorGoal, calculatorGoalState, savedGoal } from '../../app/goals'
import { commitFacts } from '../../app/transaction'
import { decodeBackup, encodeBackup } from '../../domain/archive'
import { blank } from '../../domain/model'
import { freeze, receipt } from '../../domain/validation'
import { experienceRate, quote, simpleExample } from '../../domain/workbook'
import { openSlot } from '../../storage/store'
import { goalsFor } from '../planning/form'
import {
  correction,
  fromObservation,
  fromScenario,
  makeObservation,
  readScenario,
  setExperience,
} from './form'
import { compute, experienceTarget } from './worksheet'

const targets = {
  'current.exp': '0',
  'current.attack': '0',
  'current.bonus': '0',
  'current.crit': '0',
  'current.other': '0',
  'target.attack': '1',
  'target.bonus': '1',
  'target.crit': '1',
  'target.other': '1',
}
const reading = { level: '10', observedAt: '2026-12-01T10:00' }

it.each([true, false])(
  '旧版经验目标手动留空 %s，预算、规划和冻结凭据遵从原选择',
  async (clear) => {
    const old = blank()
    old.workspace = Object.entries({ ...targets, ...(clear && { 'target.exp': '' }) }).map(
      ([id, value]) => ({ id, value }),
    )
    const restored = await decodeBackup(encodeBackup(old, true))
    const fields = readFields(restored, 'calculator')
    expect.soft(readScenario(fields).experienceOverride).toBe(clear ? '' : undefined)
    expect.soft(experienceTarget(fields)).toBe(clear ? '' : '1.3')
    expect.soft(compute(fields).budget?.cost).toBe(clear ? undefined : 16933500000n)
    expect.soft(calculatorGoal(restored)).toBe(clear ? undefined : '2568')
    expect.soft(goalsFor({}, fields, {}).targets.exp).toBe(clear ? undefined : '1.3')

    const store = openSlot(clear ? '1' : '2')
    const fact = makeObservation(reading, 'r')
    const now = fact.time.timestamp + 1000
    try {
      const initial = await store.commit(
        await store.read(),
        (data) => Object.assign(data, restored),
        now,
      )
      const { next } = await commitFacts(store, initial, [{ type: 'put', fact }], now)
      const data = await decodeBackup(encodeBackup(next.data))
      const frozen = receipt(data.entries[0])
      expect(frozen.goalStatus).toBe(clear ? '输入无效' : '已记录')
      expect(frozen.targets.filter((row) => row.player).map((row) => row.level)).toEqual(
        clear ? [] : ['2568'],
      )
      expect(data.workspace).toEqual(old.workspace)
    } finally {
      store.close()
    }
  },
)

it('原表样例的经验目标可手填、清空、重新联动，原生草稿优先于旧表', async () => {
  const data = blank()
  data.workspace = [{ id: 'target.exp', value: '23500' }]
  const fields = fromScenario(simpleExample)
  for (const [patch, expected] of [
    [{ 'target.exp': '' }, ''],
    [setExperience('23000'), '23000'],
    [setExperience(''), ''],
    [setExperience(), '23140'],
    [{}, '23140'],
  ] as const) {
    data.drafts.calculator = JSON.stringify({ ...fields, ...patch })
    const restored = await decodeBackup(encodeBackup(data))
    const input = readFields(restored, 'calculator')
    expect(experienceTarget(input)).toBe(expected)
    expect(goalsFor({}, input, {}).values.exp).toBe(expected)
    expect(calculatorGoal(restored)).toBe(compute(input).goal?.toString())
    if (!expected) expect(calculatorGoalState(restored).notice).toMatch(/经验/)
    if (expected === '23140') expect(calculatorGoal(restored)).toBe('18540110')
  }
})

it('手填等级独立于属性，目标未填和无效分开提示', () => {
  const data = blank()
  expect(calculatorGoalState(data).level).toBeUndefined()
  data.drafts.calculator = JSON.stringify({ 'target.attack': '1' })
  expect(calculatorGoalState(data).notice).toBeTruthy()
  data.drafts.calculator = JSON.stringify({ ...targets, levelOverride: '12x' })
  expect(calculatorGoalState(data).notice).toMatch(/等级/)
  data.drafts.calculator = JSON.stringify({ ...targets, 'target.exp': '', levelOverride: '12' })
  expect(calculatorGoalState(data)).toEqual({ level: '12' })
})

it.each([
  [{}, '未设置', '未设置'],
  [{ levelOverride: '0' }, '计算器', '输入无效'],
  [{ 'target.crit': '1' }, '计算器', '输入无效'],
  [{ ...targets, 'target.exp': '' }, '计算器', '输入无效'],
  [{ ...targets, 'target.exp': 'bad' }, '计算器', '输入无效'],
  [{ ...targets, 'target.crit': '9'.repeat(256) }, '计算器', '输入无效'],
] as const)(
  '原生目标 %o 签发时保留来源和无效状态，不冻结玩家等级',
  async (input, source, status) => {
    const data = blank()
    data.drafts.calculator = JSON.stringify(input)
    const row = makeObservation(reading, 'r')
    data.observations.push(row)
    const entry = freeze(data, row.time.timestamp, savedGoal(data))
    expect(entry).toBeDefined()
    data.entries.push(entry!)
    const result = receipt((await decodeBackup(encodeBackup(data))).entries[0])
    expect(result.goalStatus).toBe(status)
    expect(result.goal).toEqual({ source })
    expect(result.targets.some((target) => target.player)).toBe(false)
  },
)

it.each([
  ['.5', 500],
  ['5.', 5000],
] as const)('旧档经验收益 %s K 可修正等级而保留读数原文', async (amount, rate) => {
  const data = blank()
  const row = makeObservation(reading, 'r')
  row.calculatorReading = { experiencePerMinute: amount, experienceUnit: 'K' }
  data.observations.push(row)
  const [old] = (await decodeBackup(encodeBackup(data, true))).observations
  const changed = correction(old, { ...fromObservation(old), level: '11' })
  expect(changed.calculatorReading).toEqual(row.calculatorReading)
  expect(experienceRate(amount, 'K')).toBe(rate)
  expect(() => quote('exp', '0', amount)).toThrow(/小数点/)
})

it('补齐小数点两侧仅适用于合法的经验收益，不接受空白或非法分组', () => {
  for (const raw of ['.', '', '..5', '1.2.', '1,00.', '.,3', '-.4', '5.e1'])
    expect(() => experienceRate(raw, 'K')).toThrow()
})

it('单位未设置默认为 CC，未知单位保留原稿并且禁止据此计算或保存', async () => {
  const fields = {
    ...reading,
    level: '1000000',
    levelOverride: '2000000',
    experiencePerMinute: '1',
  }
  expect(compute(fields).at).toBe('2026-12-01 14:46')
  const data = blank()
  data.drafts.calculator = JSON.stringify({ ...fields, experienceUnit: 'FF' })
  const invalid = readFields(await decodeBackup(encodeBackup(data)), 'calculator')
  expect(invalid.experienceUnit).toBe('FF')
  const result = compute(invalid)
  expect(result.error).toMatch(/经验单位/)
  expect(result.at).toBeUndefined()
  expect(result.goal).toBe(2000000n)
  expect(compute({ ...invalid, observedAt: '' }).relativeDays).toBeUndefined()
  expect(() => makeObservation(invalid, 'r')).toThrow(/经验单位/)
})
