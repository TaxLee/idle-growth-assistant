import { expect, test } from 'vitest'
import raw from '../../fixtures/level_history_2026.txt?raw'
import reference from '../../fixtures/power_regression.json'
import { estimate } from './forecast'
import { blank, type Journal } from './model'
import { roundConditions, roundPace } from './roundPace'
import { parseText } from './text'
import { HOUR, parseInstant, ZONE } from './time'
import { confirmedRealm, visibleTimeline } from './timeline'

const start = parseInstant('2026-12-12 00:00').timestamp
function rows(...pairs: [number, number][]) {
  const data = blank()
  data.observations = pairs.map(([hour, level], i) => ({
    id: 'r' + i,
    level: String(level),
    sequence: i + 2,
    source: 'manual',
    time: { timestamp: start + hour * HOUR, precision: 'minute', timeZone: ZONE },
  }))
  const base = { source: 'manual' as const, time: data.observations[0].time }
  data.events = [
    { ...base, id: 'realm', sequence: 0, type: 'realm_change', realmName: '混沌次元' },
    { ...base, id: 'talent', sequence: 1, type: 'talent_change', talentTier: 'I' },
  ]
  return data
}
const sample = () => rows([0, 1], [6, 1000], [24, 1], [30, 2000])
function compare(data: Journal, hour = 30) {
  const line = visibleTimeline(data, start + hour * HOUR)
  return roundPace(line, estimate(line))
}

test('两段的神力差都扣除起点的 1，神力增速和升级速度分别计算', () => {
  const result = compare(sample())
  if (!result || 'reason' in result) throw Error('应当给出两段增速')
  expect(result.previous).toEqual({ start, end: start + 6 * HOUR, rate: 3999999996 / 1e18 })
  expect(result.current).toEqual({
    start: start + 24 * HOUR,
    end: start + 30 * HOUR,
    rate: 31999999996 / 1e18,
  })
  expect(result.percent).toBeCloseTo(700.0000007, 7)
})
test('短间隔使用三个相邻区间，最近正增长采用原窗口，不把同级时间延长算入', () => {
  const short = rows(
    [0, 1],
    [0.25, 30],
    [0.5, 45],
    [0.75, 46],
    [24, 1],
    [24.25, 60],
    [24.5, 90],
    [24.75, 92],
  )
  const line = visibleTimeline(short, start + 30 * HOUR)
  const fit = estimate(line)
  expect(fit.fixedModel).toBe('short_interval_median_v1')
  expect(roundPace(line, fit)).toMatchObject({
    previous: { start, end: start + 0.75 * HOUR },
    current: { start: start + 24 * HOUR, end: start + 24.75 * HOUR },
  })
  short.observations[4].observedPanel = { attack: '20' }
  short.observations[6].observedPanel = { attack: '50' }
  expect(compare(short)).toHaveProperty('reason')
  short.observations[6].observedPanel = { attack: '020' }
  expect(compare(short)).toHaveProperty('percent')
  const floor = rows([0, 1], [1, 100], [2, 100], [24, 1], [25, 200], [26, 200])
  expect(estimate(visibleTimeline(floor, start + 30 * HOUR)).fixedModel).toBe(
    'last_positive_power_v1',
  )
  expect(compare(floor)).toMatchObject({
    previous: { start, end: start + HOUR },
    current: { start: start + 24 * HOUR, end: start + 25 * HOUR },
  })
  floor.observations[4].observedPanel = { bonus: '1' }
  floor.observations[5].observedPanel = { bonus: '3' }
  expect(compare(floor)).toHaveProperty('reason')
})
test('上轮神力超出可显示速率、或本轮只剩一个时刻时不产生无穷比例或伪造零速', () => {
  const data = sample()
  data.observations[1].level = '1' + '0'.repeat(220)
  expect(compare(data)).toHaveProperty('reason')
  expect(compare(rows([0, 1], [1, 100], [24, 1], [24, 200]))).toHaveProperty('reason')
})
test('同环境的上轮独立采用与本轮相同的个人校准，只列各自校准使用的窗口', () => {
  const data = rows([0, 1], [1, 1000000], [2, 1500000], [24, 1], [25, 1000000], [26, 2000000])
  const prior = estimate(visibleTimeline(data, start + 2 * HOUR))
  const current = estimate(visibleTimeline(data, start + 26 * HOUR))
  expect(prior.fixedModel).toBe('personal_abc_v1')
  expect(current.fixedModel).toBe('personal_abc_v1')
  expect(compare(data)).toMatchObject({
    previous: { start: start + HOUR, end: start + 2 * HOUR, rate: prior.fixed?.rate },
    current: { start: start + 25 * HOUR, end: start + 26 * HOUR, rate: current.fixed?.rate },
  })
})
test('零间隔、仅有历史先验、任一轮下降或不同玩家都不能用作两轮测速', () => {
  expect(compare(rows([0, 1], [0, 1000], [24, 1], [30, 2000]))).toHaveProperty('reason')
  expect(compare(sample(), 24)).toHaveProperty('reason')
  expect(compare(rows([0, 1], [3, 2000], [6, 1000], [24, 1], [30, 2000]))).toMatchObject({
    reason: expect.stringContaining('下降'),
  })
  expect(
    compare(rows([0, 1], [6, 1000], [24, 1], [25, 25], [27, 10], [30, 2000])),
  ).toMatchObject({ reason: expect.stringContaining('下降') })
  const data = sample()
  data.observations[1].playerId = '01'
  data.observations[3].playerId = '1'
  expect(compare(data)).toMatchObject({ reason: expect.stringContaining('玩家') })
})
test('缺少独立异能、重复标记后的不同条件、属性差异和末次记录后改变的环境均暂停对比', () => {
  const noTalent = sample()
  noTalent.events.pop()
  expect(compare(noTalent)).toMatchObject({ reason: expect.stringContaining('异能') })
  const altered = sample()
  altered.events.push({ ...altered.events[0], id: 'later', time: altered.observations[2].time })
  expect(compare(altered)).toHaveProperty('reason')
  const panel = sample()
  panel.observations[2].observedPanel = { attack: '200' }
  panel.observations[3].observedPanel = { attack: '500' }
  expect(compare(panel)).toHaveProperty('reason')
  const changed = sample()
  changed.events.push({
    id: 'enhancement',
    type: 'upgrade',
    source: 'manual',
    sequence: 0,
    upgradeName: '攻击力',
    time: { ...changed.observations[0].time, timestamp: start + 31 * HOUR },
  })
  expect(compare(changed)).toHaveProperty('percent')
  expect(compare(changed, 32)).toHaveProperty('reason')
  changed.events.at(-1)!.time = {
    ...changed.observations[0].time,
    timestamp: start + 26 * HOUR,
  }
  const line = visibleTimeline(changed, start + 31 * HOUR)
  expect(roundConditions(line, line.points[1])).toContain('本轮有强化记录')
})
test('公开历史仅有遗忘 IV 不能虚构独立异能，显式加入合成异能后核对千万级区间', async () => {
  const data = blank()
  data.observations = (await parseText(raw, 'txt', ZONE)).rows
  data.events = [confirmedRealm()]
  const cutoff = parseInstant('2026-12-08 10:02').timestamp
  const source = visibleTimeline(data, cutoff)
  expect(roundPace(source, estimate(source))).toMatchObject({
    reason: expect.stringContaining('异能'),
  })
  data.events.push({
    id: 'test-talent',
    source: 'manual',
    sequence: 1,
    type: 'talent_change',
    talentTier: 'I',
    time: parseInstant('2026-11-01 00:00'),
  })
  const line = visibleTimeline(data, cutoff)
  const earlierAt = parseInstant('2026-11-03 13:50').timestamp
  const earlier = line.points.find((p) => p.at === earlierAt)
  expect(earlier?.power.toString()).toBe(
    reference.cases.find((r) => r.id === 'current_nov3')?.powerRaw,
  )
  expect(line.latest?.power).toBe(2149136156304649000000n)
  const comparison = roundPace(line, estimate(line))
  expect(comparison).toMatchObject({
    current: {
      start: parseInstant('2026-12-08 00:32').timestamp,
      end: cutoff,
      rate: expect.closeTo(376.54906873135826, 9),
    },
    previous: {
      start: parseInstant('2026-12-02 00:32').timestamp,
      end: parseInstant('2026-12-02 09:15').timestamp,
      rate: expect.closeTo(334.68184140493554, 9),
    },
  })
})
