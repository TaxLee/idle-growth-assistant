import { expect, test } from 'vitest'
import { blank, type Panel, type Observation } from '../model'
import { timeline } from '../timeline'
import { DAY, ZONE } from '../time'
import { historyCurves, interpolate, historicalRounds } from './history'
import { rounds } from './rounds'

const panel: Panel = { attack: '1', bonus: '1', crit: '1', exp: '0', other: '0' }
const row = (day: number, level: number, realm = '遗忘 IV', p = panel): Observation => ({
  id: String(day),
  sequence: 1,
  level: String(level),
  source: 'manual',
  observedRealm: realm,
  observedPanel: p,
  time: { timestamp: day * DAY, timeZone: ZONE, precision: 'second' },
})
const observations = [
  row(0, 1, '别处'),
  row(2, 90, '别处'),
  row(3, 1),
  row(5, 10),
  row(6, 1),
  row(8, 20),
  row(9, 1),
  row(10, 8),
]
test('本轮等级下降尚未处理时，后续恢复增长也不能按未经确认的轮龄推首转', () => {
  const list = [1, 210, 1, 250, 1, 300, 200, 250].map((level, index) =>
    row([0, 12, 24, 36, 48, 49, 50, 51][index] / 24, level),
  )
  const line = timeline({ ...blank(), observations: list }, (51 * DAY) / 24)
  expect(line.current?.declined).toBe(true)
  expect(historicalRounds(line)).toHaveLength(2)
  expect(() => rounds(line, { schedule: 'historical', growth: 'auto', hours: 24 })).toThrow(
    '下降',
  )
  const fallback = rounds(line, { schedule: 'auto', growth: 'auto', hours: 24 })
  expect(fallback.rows[0].activeMs).toBe(DAY / 2)
  expect(fallback.warnings.join()).toContain('下降')
})
test('每个独立轮最多一票，按理论神力插值，仅限同境同面板有共同覆盖', () => {
  const snapshot = timeline({ ...blank(), observations }, 10 * DAY)
  const matched = historicalRounds(snapshot)
  expect(matched.map((r) => r.start)).toEqual([3 * DAY, 6 * DAY])
  expect(interpolate(matched[0], DAY)?.raw).toBe(500n)
  const curve = historyCurves(snapshot)
  expect(curve.at(panel, DAY)).toMatchObject({ raw: 2250n })
  expect(curve.at(panel, DAY * 2)).toMatchObject({ raw: 4500n })
  expect(curve.at(panel, DAY * 3)).toBeUndefined()
  expect(curve.at({ ...panel, exp: '1' }, DAY)).toBeUndefined()
  expect(curve.at({ ...panel, crit: undefined }, DAY)).toBeUndefined()
  const old = timeline({ ...blank(), observations }, 8 * DAY)
  expect(historyCurves(old).at(panel, DAY)).toBeUndefined()
})
test('潜在增长缺口需保持未知，跨购买不得拼接两套面板', () => {
  const newPanel = { ...panel, other: '2' }
  const data = [0, 5, 10].flatMap((t) => [
    row(t, 1),
    row(t + 1, 2),
    row(t + 2, 3, '遗忘 IV', newPanel),
    row(t + 3, 5, '遗忘 IV', newPanel),
  ])
  const snapshot = timeline({ ...blank(), observations: data }, 13 * DAY)
  const curves = historyCurves(snapshot)
  expect(curves.at(newPanel, 3 * DAY)).toBeUndefined()
  expect(curves.at(newPanel, 3 * DAY, 2 * DAY)?.raw).toBe(98n)
  expect(curves.at(panel, 2 * DAY)).toBeUndefined()
})

test('同一时刻先转生、后加点，使用购买后面板匹配；稍后再次购买则另起一段', () => {
  const observations = [0, 5, 10].flatMap((t) => [row(t, 1), row(t + 1, 3), row(t + 2, 4)])
  const initial = { ...panel, other: '9' }
  const data = blank()
  data.observations = observations.map((o) => ({ ...o, observedPanel: undefined }))
  data.events = [0, 5, 10].map((t) => ({
    id: 'buy' + t,
    sequence: 2,
    source: 'manual',
    time: row(t, 1).time,
    type: 'upgrade',
    upgradeName: '确认面板',
    after: initial,
  }))
  const snapshot = timeline(data, 12 * DAY)
  const mapped = Object.fromEntries(
    observations.map((o) => [o.id, o.level === '1' ? {} : initial]),
  )
  const opening = Object.fromEntries(
    [0, 5, 10].map((t) => [String(t), { panel: initial, ids: ['buy' + t] }]),
  )
  expect(historyCurves(snapshot, mapped).at(initial, 2 * DAY)).toBeUndefined()
  const hit = historyCurves(snapshot, mapped, opening).at(initial, 2 * DAY)
  expect(hit?.raw).toBe(64n)
  expect(hit?.evidence).toContain('buy5')
})
test('普通历史轮长承认有记录的强化环境，排除缺起点、下降和中途强化的轮', () => {
  const data = blank()
  const hours = [0, 1, 3, 4, 5, 8, 9, 10, 12, 13, 16, 17, 19, 25]
  const levels = [20, 1, 10, 9, 1, 15, 1, 20, 1, 21, 1, 22, 1, 18]
  data.observations = hours.map((h, i) => ({ ...row(h, levels[i]), observedRealm: undefined }))
  expect(historicalRounds(timeline(data, 25 * DAY))).toEqual([])
  data.events = [
    {
      id: 'start',
      sequence: 0,
      source: 'manual',
      type: 'upgrade',
      upgradeName: '已确认改变',
      time: row(8, 1).time,
    },
  ]
  expect(historicalRounds(timeline(data, 25 * DAY)).map((r) => r.start / DAY)).toEqual([
    9, 12, 16,
  ])
})

test('强化后已有连续实测只能用于该段，证据包含购买编号', () => {
  const data = blank()
  const boosted = { ...panel, attack: '3' }
  data.observations = [0, 5, 10].flatMap((d) => [
    row(d, 1),
    row(d + 1, 10),
    row(d + 2, 15, '遗忘 IV', boosted),
    row(d + 3, 20, '遗忘 IV', boosted),
  ])
  data.events = [0, 5, 10].map((d) => ({
    id: 'up' + d,
    sequence: 1,
    source: 'manual',
    time: row(d + 1.5, 1).time,
    type: 'upgrade',
    upgradeName: '加攻击',
    after: boosted,
  }))
  const curves = historyCurves(timeline(data, 13 * DAY))
  expect(curves.at(boosted, 3 * DAY, 2 * DAY)?.raw).toBe(4625n)
  expect(curves.at(boosted, 3 * DAY, 2 * DAY)?.evidence).toContain('up5')
  expect(curves.at(boosted, 3 * DAY)).toBeUndefined()
})

test('继承上轮强化时，购入记录不能越过本轮中途变境的断点', () => {
  const data = blank()
  data.observations = [0, 5, 10].flatMap((d) => [row(d, 1), row(d + 3, 20)])
  data.events = [
    {
      id: 'inherited',
      sequence: 0,
      type: 'upgrade',
      upgradeName: '旧升级',
      time: row(-1, 1).time,
      source: 'manual',
      after: panel,
    },
  ]
  for (const day of [1, 6])
    data.events.push({
      id: 'break' + day,
      source: 'manual',
      sequence: 0,
      type: 'realm_change',
      realmName: '遗忘 IV',
      time: row(day, 1).time,
    })
  const opening = Object.fromEntries(
    [0, 5, 10].map((d) => [String(d), { panel, ids: ['inherited'] }]),
  )
  const curves = historyCurves(timeline(data, 13 * DAY), undefined, opening)
  expect(curves.at(panel, 3 * DAY)).toBeUndefined()
})
