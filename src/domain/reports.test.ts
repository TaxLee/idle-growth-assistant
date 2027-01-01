import { describe, expect, test } from 'vitest'
import raw from '../../fixtures/level_history_2026.txt?raw'
import reference from '../../fixtures/power_regression.json'
import { blank, type Observation, type Journal } from './model'
import { HOUR, ZONE, parseInstant } from './time'
import { timeline, confirmedRealm } from './timeline'
import { parseText } from './text'
import {
  recentGrowth,
  sameAge,
  archive,
  score,
  milestones,
  footprints,
  compareHits,
  segmentPace,
  settlements,
} from './reports'

function rows(...readings: [number, number | bigint][]) {
  const data = blank()
  data.observations = readings.map(([h, level], i): Observation => ({
    id: 'obs' + i,
    sequence: 2 * i + 1,
    time: { timestamp: Math.round(h * HOUR), timeZone: ZONE, precision: 'second' },
    source: 'manual',
    level: String(level),
  }))
  return data
}
function reset(data: Journal, h: number, sequence: number, amount?: string) {
  data.events.push({
    id: 'reset' + sequence,
    type: 'rebirth',
    sequence,
    source: 'manual',
    time: { timestamp: h * HOUR, timeZone: ZONE, precision: 'second' },
    actualSettledPowerRaw: amount,
  })
}
const view = (data: Journal, at = 120) => timeline(data, at * HOUR)

describe('同轮实测', () => {
  test('每份战报定位本轮截至该笔最后一次下降，同刻按顺序且不跨轮', () => {
    const line = view(rows([0, 1], [1, 10], [2, 8], [2, 7], [3, 1], [4, 6], [5, 5]))
    const report = (index: number) => recentGrowth(line, undefined, 'obs' + index)
    expect(report(1)?.decline).toBeUndefined()
    expect(report(2)?.decline).toBe(line.mistakes[0])
    expect(report(3)?.decline).toBe(line.mistakes[1])
    expect(report(5)?.decline).toBeUndefined()
    expect(recentGrowth(line)?.decline).toBe(line.mistakes[2])
  })

  test('半小时两笔、修订与补记中间一笔按指定终点复算', () => {
    const data = rows([2, 10], [2.5, 12], [3, 18])
    expect(recentGrowth(view(data), 15n, 'obs1')).toMatchObject({
      kind: 'interval',
      gain: 2n,
      powerGain: 728n,
      powerHourly: 1456n,
      remaining: 3n,
    })
    data.observations[1].level = '11'
    expect(recentGrowth(view(data), undefined, 'obs1')).toMatchObject({
      gain: 1n,
      powerGain: 331n,
      powerHourly: 662n,
    })
    expect(recentGrowth(view(data), 15n)).toMatchObject({
      gain: 7n,
      total: 8n,
      span: HOUR,
      remaining: 0n,
      crossed: 15n,
    })
    expect(recentGrowth(view(data, 2), 15n, 'obs1')).toBeUndefined()
  })
  test('十分钟边界、同刻同级、同刻升降与恢复后的下降待核对', () => {
    const sample = (seconds: number, end = 12) =>
      recentGrowth(view(rows([0, 10], [seconds / 3600, end])))
    expect(sample(599)?.hourly).toBeUndefined()
    expect(sample(600)?.hourly).toBe(12n)
    expect(sample(600, 10)).toMatchObject({ kind: 'interval', gain: 0n, powerGain: 0n })
    expect(sample(0)?.kind).toBe('same')
    expect(sample(0, 8)?.kind).toBe('decline')
    expect(recentGrowth(view(rows([0, 10], [1, 7], [2, 12])))?.kind).toBe('decline')
  })
  test('转生不是第一笔实测；配对 1 级单计；只有实际到账参与合计', () => {
    const data = rows([1, 50], [2, 70], [3, 1], [5, 2])
    reset(data, 0, 0, '0')
    reset(data, 3, 4, '123456789123456789123456789')
    reset(data, 7, 10)
    expect(recentGrowth(view(data, 0))?.kind).toBe('start')
    expect(recentGrowth(view(data, 1))?.kind).toBe('first')
    expect(recentGrowth(view(data, 2))).toMatchObject({
      kind: 'interval',
      gain: 20n,
      total: 69n,
      span: 2 * HOUR,
    })
    expect(recentGrowth(view(data, 5))).toMatchObject({ kind: 'interval', gain: 1n })
    expect(settlements(view(data, 1))).toEqual({ count: 1, sum: 0n })
    expect(settlements(view(data))).toEqual({ count: 2, sum: 123456789123456789123456789n })
    expect(archive(view(data), ZONE)).toMatchObject({ starts: 3, entries: 4 })
  })
  test('超过安全整数的增量先求差；未知环境和多玩家不测速', () => {
    const base = 10n ** 50n
    const data = rows([0, base], [2, base + 1n])
    const delta = 3n * base ** 2n + 3n * base + 1n
    expect(recentGrowth(view(data), base + 2n)).toMatchObject({
      powerGain: delta,
      gain: 1n,
      remaining: 1n,
    })
    data.events.push({
      type: 'upgrade',
      id: 'upgrade',
      sequence: 2,
      source: 'manual',
      upgradeName: '攻',
      time: { ...data.observations[0].time, timestamp: HOUR },
    })
    expect(recentGrowth(view(data))?.hourly).toBeUndefined()
    expect(segmentPace(view(data))).toBeUndefined()
    data.observations[0].playerId = '01'
    data.observations[1].playerId = '1'
    expect(recentGrowth(view(data))?.kind).toBe('mixed')
  })
})

describe('成绩单与档案', () => {
  test('待核对的轮次仍计入历史峰值，只有用时比较排除该轮', () => {
    const line = view(
      rows([0, 1], [1, 1000], [2, 1], [3, 10000], [4, 5], [5, 1], [6, 5000], [7, 1]),
    )
    expect(score(line, 3)).toMatchObject({ peak: 5000n, previousPeak: 10000n, record: false })
    expect(archive(line, ZONE)).toMatchObject({ peak: 10000n, peakRound: 2 })
  })

  test('先按档位时区换日，区分跨过的天数、出现的天数与实测数量', () => {
    const line = view(rows([15.5, 2], [16, 3], [20, 4], [88, 5], [99, 6]), 90)
    expect(archive(line, ZONE)).toMatchObject({
      days: 5,
      recordedDays: 3,
      entries: 4,
      starts: 0,
      peak: 5n,
    })
    expect(archive(line, 'UTC')).toMatchObject({ days: 4, recordedDays: 2 })
    const data = rows([0, 2], [23, 3])
    for (const [i, o] of data.observations.entries())
      o.time.timestamp = Date.parse(i ? '2026-03-09T00:00-04:00' : '2026-03-08T00:00-05:00')
    expect(
      archive(timeline(data, data.observations[1].time.timestamp), 'America/New_York'),
    ).toMatchObject({ days: 2, recordedDays: 2 })
  })
  test('只有转生时刻的轮次无实测峰值、半轮只看峰值与同刻记录', () => {
    const data = rows([0, 8123], [1, 9801], [3, 1], [3, 1000000], [5, 1])
    reset(data, 2, 4)
    const line = view(data)
    expect(score(line, 1)).toMatchObject({ peak: 9801n, marks: [] })
    expect(score(line, 1)?.elapsed).toBeUndefined()
    expect(score(line, 2)?.peak).toBeUndefined()
    expect(score(line, 2)?.elapsed).toBe(HOUR)
    expect(score(line, 3)?.marks.at(-1)).toMatchObject({ elapsed: 0, record: false })
    expect(score(line, 4)).toBeUndefined()
    expect(archive(line, ZONE)?.million).toBeUndefined()
  })
  test('最快跳过下降与零时长，同速取最早，过去的成绩只使用更早达标记录', () => {
    const line = view(
      rows(
        [0, 1],
        [5, 1000001],
        [6, 1],
        [7, 1500000],
        [7.5, 8],
        [8, 1],
        [10, 1200000],
        [11, 1],
        [13, 1100000],
        [14, 1],
        [15, 1100000],
      ),
    )
    const hits = milestones(line, 1000000n)
    expect(compareHits(hits.slice(0, 2)).previous).toBeUndefined()
    expect(score(line, 2)?.marks.at(-1)?.delta).toBeUndefined()
    expect(score(line, 3)?.marks.at(-1)).toMatchObject({
      delta: 3 * HOUR,
      previous: 1,
      record: true,
    })
    expect(score(line, 4)?.marks.at(-1)).toMatchObject({ delta: 0, record: false })
    expect(compareHits(hits.slice(0, -1)).best?.round).toBe(3)
    expect(archive(line, ZONE)?.million?.round).toBe(5)
    expect(compareHits(hits).recent.map((h) => h.round)).toEqual([3, 4, 5])
  })
  test('第一次同时跨过多个门槛按观测编号分组，同刻不同记录分开', () => {
    const line = view(rows([0, 1], [1, 20000], [1, 9000000], [2, 1]))
    expect(score(line, 1)?.groups.map((g) => g.map((m) => m.target))).toEqual([
      [1000n, 10000n],
      [100000n, 1000000n, 5000000n],
    ])
  })
})
describe('相同轮龄', () => {
  test('精确命中取同刻最后记录，插值先计算立方，百分比从一级起算', () => {
    const data = rows([0, 1], [1, 2], [3, 4], [3, 5], [6, 1], [8, 5], [9, 6])
    expect(sameAge(view(data, 8))).toMatchObject({
      source: '插值',
      previous: 3n,
      difference: 2n,
      changeBps: 10000n,
    })
    expect(sameAge(view(data, 9))).toMatchObject({
      source: '实测',
      previous: 5n,
      difference: 1n,
      changeBps: 2500n,
    })
    expect(sameAge(view(data, 6)).changeBps).toBeUndefined()
    const large = 10n ** 29n
    expect(sameAge(view(rows([0, 1], [2, large], [4, 1], [6, large - 1n]))).difference).toBe(
      -1n,
    )
  })
  test('跨环境、上轮没覆盖、面板变化、两轮下降和不同身份均暂停', () => {
    const data = rows([0, 1], [1, 2], [3, 6], [5, 1], [7, 10], [10, 9])
    expect(sameAge(view(data, 10)).reason).toContain('待核对')
    data.observations[5].level = '18'
    expect(sameAge(view(data)).reason).toContain('覆盖')
    data.observations[1].observedPanel = { attack: '20' }
    data.observations[2].observedPanel = { attack: '50' }
    expect(sameAge(view(data, 7)).reason).toContain('属性')
    data.observations[1].observedPanel = undefined
    data.events.push({
      type: 'realm_change',
      id: 'place',
      time: { date: '1970-01-01', timeZone: 'UTC', precision: 'date' },
      source: 'manual',
      sequence: 20,
    })
    expect(sameAge(view(data, 7)).difference).toBeUndefined()
    data.observations[1].playerId = '09'
    data.observations[4].playerId = '9'
    expect(sameAge(view(data, 7)).reason).toContain('玩家')
  })
})
test('公开历史截点核对精确立方、实测段日均、首次记到千万级与上轮插值', async () => {
  const history = blank()
  history.observations = (await parseText(raw, 'txt', ZONE)).rows
  history.events = [confirmedRealm()]
  const at = (t: string) => timeline(history, parseInstant(t).timestamp)
  const nov = at('2026-11-03 13:50')
  expect(nov.latest?.power.toString()).toBe(
    reference.cases.find((c) => c.id === 'current_nov3')?.powerRaw,
  )
  expect(Number(segmentPace(nov)?.daily) / 1e18).toBeCloseTo(108.423107609, 9)
  const author = at('2026-12-08 10:02')
  expect(footprints(author, 10_000_000n).map((h) => h.elapsed)).toEqual([
    580064646, 329047894, 255585269,
  ])
  expect(footprints(author, 1_000_000n).at(-1)?.elapsed).toBe(288551)
  expect(archive(author, ZONE)).toMatchObject({ entries: 335, starts: 17 })
  expect(
    milestones(author, 10000000n).map((hit) => [hit.round, (hit.elapsed / HOUR).toFixed(1)]),
  ).toEqual([
    [15, '164.0'],
    [16, '111.9'],
    [17, '78.7'],
  ])
  expect(sameAge(at('2026-12-09 15:45'))).toMatchObject({
    previous: 12741209n,
    difference: 1056051n,
    changeBps: 829n,
  })
})

test('单独的转生只提供起点。日均需要同段两笔实测，补记战报不借用后续下降', () => {
  const data = rows([1, 10], [2, 11], [3, 9])
  reset(data, 0, 0)
  expect(segmentPace(view(data, 1))).toBeUndefined()
  expect(segmentPace(view(data, 2))).toMatchObject({ daily: 7944n, count: 2 })
  expect(recentGrowth(view(data, 3), undefined, 'obs1')).toMatchObject({
    kind: 'interval',
    gain: 1n,
  })
  expect(recentGrowth(view(data, 3))?.kind).toBe('decline')
})

test('同段日均遇到缺项仍识别面板变化，从确认变化的实测重新起算', () => {
  const data = rows([0, 1], [6, 1000000], [12, 1200000], [18, 4000000], [24, 4000100])
  data.observations[1].observedPanel = { exp: '100' }
  data.observations[2].observedPanel = { attack: '50' }
  data.observations[3].observedPanel = { exp: '200' }
  expect(segmentPace(view(data, 18))).toBeUndefined()
  expect(segmentPace(view(data))).toMatchObject({
    start: { id: 'obs3' },
    count: 2,
    daily: (4000100n ** 3n - 4000000n ** 3n) * 4n,
  })
  data.observations[3].observedPanel = { exp: '100' }
  expect(segmentPace(view(data))).toMatchObject({ start: { id: 'obs0' }, count: 5 })
})

test('足迹在相邻实测间以神力反解首个过线毫秒，精确命中和原始档案保持实测', () => {
  const line = view(rows([0, 1], [1, 500000], [2, 1500000], [3, 1], [4, 1000000]))
  const [a, b] = footprints(line, 1000000n)
  expect(a.fit).toMatchObject({ recordedElapsed: 2 * HOUR, from: { level: '500000' } })
  expect(a.elapsed).toBe(HOUR + Math.ceil((HOUR * 7) / 26))
  expect(b.elapsed).toBe(HOUR)
  expect(b.fit).toBeUndefined()
  expect(milestones(line, 1000000n)[0].elapsed).toBe(2 * HOUR)
  expect(footprints(line, 5000000n)).toEqual([])
})
test('足迹不从缺口、同刻、末段降速或异常轮次推算最佳成绩', () => {
  const unsupported = view(rows([0, 1], [1, 990], [1, 1200], [2, 1], [3, 999], [4, 1001]))
  const hits = footprints(unsupported, 1000n)
  expect(hits.map((h) => h.fit)).toEqual(['unavailable', 'unavailable'])
  expect(compareHits(hits).best).toBeUndefined()
  const mixed = rows([1, 1], [2, 2000])
  mixed.observations[0].playerId = 'a'
  mixed.observations[1].playerId = 'b'
  expect(compareHits(footprints(view(mixed), 1000n)).best).toBeUndefined()
  const changed = rows([0, 1], [1, 2000])
  changed.events.push({
    id: 'change',
    source: 'manual',
    sequence: 1,
    type: 'realm_change',
    realmName: '遗忘 IV',
    time: { timestamp: HOUR / 2, timeZone: ZONE, precision: 'second' },
  })
  expect(footprints(view(changed), 1000n)[0].fit).toBe('unavailable')
})
test('允许从显式转生起点及短间隔拟合快速过线，仅取首条达到门槛的实测', () => {
  const data = rows([1 / 60, 2000], [1 / 60, 3000])
  reset(data, 0, 0)
  expect(footprints(view(data), 1000n)[0]).toMatchObject({
    elapsed: 7500,
    point: { level: '2000' },
    fit: { recordedElapsed: 60000, from: { synthetic: true } },
  })
})
