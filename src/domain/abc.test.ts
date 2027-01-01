import { createHash } from 'node:crypto'
import { expect, test } from 'vitest'
import fixture from '../../fixtures/level_history_2026.txt?raw'
import exact from '../../fixtures/power_regression.json'
import reference from '../model-data/abc-baselines.json'
import {
  abc,
  elapsed,
  flatCurve,
  growthFloor,
  measuredCurve,
  powerAfter,
  type Block,
  type Curve,
} from './abc'
import { blank, type Point } from './model'
import { integerCubeRoot } from './power'
import { parseText } from './text'
import { DAY, HOUR, ZONE } from './time'
import { confirmedRealm, timeline } from './timeline'

function point(level: number, at: number, changes: Partial<Point> = {}): Point {
  return {
    id: level + '-' + at,
    level: String(level),
    power: BigInt(level) ** 3n,
    at,
    sequence: 0,
    round: 1,
    segment: 1,
    synthetic: false,
    ...changes,
  }
}

function firstMillisecond(curve: Curve, target: bigint): number {
  const duration = elapsed(curve, target)
  expect(powerAfter(curve, duration)).toBeGreaterThanOrEqual(target)
  expect(powerAfter(curve, duration - 1)).toBeLessThan(target)
  return duration
}

async function publicHistory() {
  const { rows } = await parseText(fixture, 'txt', ZONE)
  return { ...blank(), observations: rows, events: [confirmedRealm()] }
}

test('作者公开留出轮，截到上海时间 12 月 3 日 09:15，仅用该轮两条测量校准', async () => {
  const line = timeline(await publicHistory(), Date.parse('2026-12-03T09:15:00+08:00'))
  const result = abc(line.points)!
  expect(result.ids).toEqual(line.current!.points.slice(1).map((p) => p.id))
  expect(result.ids).toHaveLength(2)
  expect(result.abc).toMatchObject({ name: 'C', updates: 1, version: '2026-12-12.1' })
  // The frozen fitted slope is 320.58770586263864 AA/day, just above the exact measured floor.
  expect(powerAfter(result, HOUR)).toBe(317975265451734943333n)
  expect(firstMillisecond(result, 7000000n ** 3n)).toBe(10344292)
})

test('基准和历史指纹一致，留出轮 17 个起点中 8 个启用 ABC，每个起点的正逆查询相符', async () => {
  expect(createHash('sha256').update(fixture).digest('hex')).toBe(reference.sourceSha256)
  const line = timeline(await publicHistory(), Date.parse('2026-12-10T09:44:00+08:00'))
  const points = line.current!.points
  expect(points[0].at).toBeGreaterThanOrEqual(reference.cutoff)
  expect(points.slice(1, -1)).toHaveLength(17)
  const levels: string[] = []
  for (let index = 1; index < points.length - 1; index++) {
    const curve = abc(points.slice(0, index + 1))
    if (!curve) continue
    levels.push(points[index].level)
    firstMillisecond(curve, points[index + 1].power)
    firstMillisecond(curve, BigInt(curve.abc!.limit))
    firstMillisecond(curve, BigInt(curve.abc!.limit) + 1n)
    for (const ms of [HOUR, DAY, 3 * DAY]) {
      const power = powerAfter(curve, ms)
      expect(firstMillisecond(curve, power)).toBe(ms)
    }
  }
  expect(levels).toEqual([
    '6728500',
    '8023381',
    '8655700',
    '9363367',
    '9559710',
    '11360577',
    '13797260',
    '14046888',
  ])
})

test('手填速度按十进制算原始增量，实测速度不丢最末位，任意大起点可直接投影', () => {
  const values = new Map(exact.cases.map((c) => [c.id, BigInt(c.powerRaw)]))
  const start = values.get('jul16_first_observation')!
  const target = values.get('eight_million')!
  const exactRate = measuredCurve(start, target - start, DAY)
  expect(powerAfter(exactRate, DAY)).toBe(target)
  expect(firstMillisecond(exactRate, target)).toBe(DAY)
  expect(elapsed(exactRate, start)).toBe(0)
  const large = 10n ** 80n
  const tiny = flatCurve(large, 1e-18)
  expect(powerAfter(tiny, DAY)).toBe(large + 1n)
  expect(firstMillisecond(tiny, large + 1n)).toBe(DAY)
  expect(powerAfter(flatCurve(large, 0.123), DAY)).toBe(large + 123000000000000000n)
  expect(() => elapsed(tiny, large + 10n ** 40n)).toThrow(/范围/)
  expect(() => powerAfter(tiny, -1)).toThrow()
  expect(() => flatCurve(start, Number.NaN)).toThrow()
})

test('自填十进制速度按原文累积，保留不足一天一单位的分数', () => {
  const curve = flatCurve(1n, '0.0000000000000000005')
  expect(powerAfter(curve, DAY)).toBe(1n)
  expect(firstMillisecond(curve, 2n)).toBe(2 * DAY)
  const floor = measuredCurve(1n, 1000006000012000006n, DAY)
  const faster = flatCurve(1n, '1.000006000012000007', floor)
  expect(faster.rate).toBe(floor.rate)
  expect(powerAfter(faster, DAY)).toBe(1000006000012000008n)
  const below = flatCurve(1n, '999.999999999999999998')
  expect(firstMillisecond(below, 10000000n ** 3n)).toBe(DAY + 1)
  for (const bad of ['-1', '1e2', '0x10', '0', '', '1.1.2']) {
    expect(() => flatCurve(1n, bad)).toThrow(/速度/)
  }
})

test('同刻以后写入的值计算极小的正差，同级读数从新时刻重算', () => {
  const a = point(20000000, 0)
  const b = point(20000001, 2 * HOUR, { sequence: 1 })
  const late = point(20000001, 3 * HOUR)
  const floor = growthFloor([a, point(20000000, b.at), b, late])!
  expect(floor.ids).toEqual([a.id, b.id])
  expect(powerAfter(floor, 2 * HOUR)).toBe(2n * b.power - a.power)
  expect(powerAfter(flatCurve(b.power, floor.rate, floor), 2 * HOUR)).toBe(
    2n * b.power - a.power,
  )
  const rows = [point(1600000, 0), point(1700000, HOUR * 2), point(1700000, HOUR * 4)]
  const curve = abc(rows)!
  expect(curve.abc?.updates).toBe(1)
  expect(powerAfter(curve, HOUR * 2)).toBe(5730000000000000000n)
  expect(integerCubeRoot(powerAfter(curve, HOUR * 2))).toBe(1789444n)
})

test('切断不确定环境、下降、转生和同刻单点，不从前一段取增长下限', () => {
  const a = point(1600000, 0),
    b = point(1700000, HOUR)
  for (const end of [
    point(1800000, DAY, { segment: 2 }),
    point(1800000, DAY, { uncertain: true }),
    point(1, DAY, { round: 2, synthetic: true }),
    point(1620000, DAY),
  ]) {
    expect(growthFloor([a, b, end])).toBeUndefined()
    expect(abc([a, b, end])).toBeUndefined()
  }
  expect(growthFloor([a, { ...b, at: 0 }])).toBeUndefined()
  expect(abc([a, { ...b, at: 0 }])).toBeUndefined()
  expect(growthFloor([a, { ...a, at: HOUR }])).toBeUndefined()
  expect(abc([a, { ...b, at: DAY + 1 }])).toBeUndefined()
  expect(growthFloor([a, { ...b, at: DAY + 1 }])).toBeDefined()
  expect(abc([a, { ...b, at: DAY }])).toBeDefined()
})

test('按绝对对数误差选基准，保留既有拟合，先算偏差再平滑修正', () => {
  const first = [point(1600000, 0), point(1700000, (817 * HOUR) / 1000)]
  const fast = abc(first)!
  expect(fast.abc?.name).toBe('B')
  expect(abc([first[0], point(1700000, 4 * HOUR)])?.abc?.name).toBe('A')
  const second = point(1800000, first[1].at + (4 * 919 * HOUR) / 1000)
  const revised = abc([...first, second])!
  expect(revised.abc).toMatchObject({ name: 'B', updates: 2 })
  expect(revised.rate).toBeCloseTo(12, 10)
  expect(revised.abc?.bias).toBeCloseTo(-2.757, 10)
  expect(revised.abc!.scale / fast.abc!.scale).toBeCloseTo(Math.SQRT2, 10)
  expect(fast.abc?.updates).toBe(1)
  expect(fast.rate).toBeCloseTo(24, 10)
})

test('秘境并列取已知匹配，再按名称，不跨覆盖空档、冲突秘境或未注入的基准', () => {
  const pieces = [{ minLevel: 1000000, maxLevel: 3000000, hoursPerAa: 1 }]
  const blocks = [
    { name: 'B', realm: null, pieces },
    { name: 'C', realm: '秘境甲', pieces },
    { name: 'A', realm: null, pieces },
  ]
  const rows = [point(1000000, 0), point(2000000, HOUR * 7)]
  expect(abc(rows, undefined, { blocks })?.abc?.name).toBe('A')
  const match = rows.map((p) => ({ ...p, realm: '秘境甲' }))
  expect(abc(match, undefined, { blocks })?.abc?.name).toBe('C')
  expect(abc(rows, undefined, { blocks: [] })).toBeUndefined()
  expect(abc([point(9600000, 0), point(10800000, HOUR)])).toBeUndefined()
  expect(abc([point(8000000, 0), point(8100000, HOUR, { realm: '次元 II' })])).toBeUndefined()
})

test('达到连续块末端即交回自动估速，块内折点从下一段继续', () => {
  const start = point(6500000, 0)
  const knot = point(7369460, 9 * HOUR)
  const end = point(9665852, DAY)
  expect(abc([start, knot], 24)?.pieces[0].end).toBe(String(end.power))
  expect(abc([start, knot, end], 24)).toBeUndefined()
  const next = [point(11000000, DAY + HOUR), point(11200000, DAY + 2 * HOUR)]
  expect(abc([start, knot, end, ...next])?.ids).toEqual(next.map((p) => p.id))
})

test('同刻后写入值替换旧值，持平时刻保留为下次校准起点', () => {
  const origin = point(1600000, 0),
    repeated = point(1700000, 3 * HOUR)
  const first = point(1700000, HOUR, { sequence: 1 }),
    last = point(1800000, 4 * HOUR)
  const result = abc([origin, point(1650000, HOUR), first, repeated, last])!
  expect(result.ids).toEqual([origin.id, first.id, repeated.id, last.id])
  expect(result.abc?.updates).toBe(2)
  expect(result.abc?.bias).toBeCloseTo(0.919 / 0.817 - 1, 12)
})

const tinyBlock: Block = {
  name: 'A',
  realm: null,
  pieces: [
    { minLevel: 1, maxLevel: 3, hoursPerAa: 1 },
    { minLevel: 3, maxLevel: 4, hoursPerAa: 0.5 },
  ],
}

test('跨段时不提前取整，末端以指定速率接续，缺少外推依据时显式失败', () => {
  const rows = [point(1, 0), point(2, 1)]
  // 每毫秒增长 7、14、21，分界分别在 19/7 与 75/14 毫秒。
  const result = abc(rows, 1.8144e-9, { blocks: [tinyBlock] })!
  expect(result.abc?.limit).toBe('64')
  expect(firstMillisecond(result, 42n)).toBe(4)
  expect(powerAfter(result, 3)).toBe(31n)
  expect(powerAfter(result, 4)).toBe(45n)
  expect(powerAfter(result, 6)).toBe(77n)
  expect(firstMillisecond(result, 78n)).toBe(7)
  expect(JSON.parse(JSON.stringify(result))).toEqual(result)
  const finite = abc(rows, undefined, { blocks: [tinyBlock], floor: false })!
  expect(firstMillisecond(finite, 64n)).toBe(6)
  expect(powerAfter(finite, 6)).toBe(64n)
  expect(() => elapsed(finite, 65n)).toThrow(/覆盖/)
  expect(() => powerAfter(finite, 7)).toThrow(/覆盖/)
})

test('首次测速跨斜率时按分段理论耗时校准，折点后保留精确倍率', () => {
  const block: Block = {
    ...tinyBlock,
    pieces: [tinyBlock.pieces[0], { ...tinyBlock.pieces[1], maxLevel: 6 }],
  }
  // (27−8)×1 + (64−27)×0.5 = 37.5。75 毫秒测速，第二段精确为每毫秒 1。
  const result = abc([point(2, 0), point(4, 75)], undefined, { blocks: [block] })!
  expect(powerAfter(result, 17)).toBe(81n)
  expect(firstMillisecond(result, 125n)).toBe(61)
})

test('加速时拟合和低速外推均不能低于最近实测速率，覆盖外也可精确反求', () => {
  const rows = [point(1500000, 0), point(1600000, HOUR * 8), point(1700000, HOUR * 9)]
  for (const tail of [undefined, 0.01]) {
    const curve = abc(rows, tail)!
    expect(curve.abc?.name).toBe('A')
    for (const h of [1, 24, 100, 300]) {
      const predicted = powerAfter(curve, h * HOUR)
      expect(predicted).toBeGreaterThanOrEqual(rows[2].power + 817000000000000000n * BigInt(h))
      expect(firstMillisecond(curve, integerCubeRoot(predicted) ** 3n)).toBeLessThanOrEqual(
        h * HOUR,
      )
    }
  }
})

test('校准第三个区间时，用当时可见的上段正增长约束预测，避免加速后误判减速', () => {
  const rows = [
    point(1500000, 0),
    point(1600000, 8 * HOUR),
    point(1700000, 9 * HOUR),
    point(1800000, 12 * HOUR),
  ]
  const last = abc(rows)!
  // 170 万级时最近一小时增长 0.817 AA，下一段实增 0.919 AA，用了 3 小时。
  expect(last.abc?.bias).toBeCloseTo(0.919 / 0.817 - 3, 12)
  expect(abc(rows, undefined, { floor: false })!.abc?.bias).toBeGreaterThan(0)
  const slower = abc([...rows, point(1900000, 21 * HOUR)])!
  expect(slower.abc?.scale).toBeCloseTo(2.4087431585646772, 12)
  expect(slower.rate).toBeCloseTo((1.027 / 9) * 24, 12)
})

test('保留冻结曲线对倍率的运算顺序，校准后的连续神力与原始值逐位一致', () => {
  const rows = [point(6771079, 0), point(6984605, 23261241), point(7156894, 49869562)]
  const curve = abc(rows)!
  expect(curve.rate).toBe(97.1873652696014)
  expect(powerAfter(curve, HOUR)).toBe(370633683884765023317n)
})

test('A 块到达 4,035,730 级时以末对实测切换 B，后续沿用新校准', () => {
  const rows = [510000, 523400, 1210000, 3200000, 4035730, 4041130, 4100000].map((level, i) =>
    point(level, 4 * i * HOUR),
  )
  const before = rows.slice(0, 4)
  expect(abc([...before, point(4035729, 16 * HOUR)])?.abc?.name).toBe('A')
  const expected = [205.6230056332575, 18.054338292870867, 17.804612957313022]
  for (const [i, rate] of expected.entries()) {
    const sample = rows.slice(0, i + 5)
    const curve = abc(sample)
    expect(curve?.abc).toMatchObject({ name: 'B', updates: i + 1 })
    expect(curve?.rate).toBe(rate)
    expect(curve?.ids).toEqual(sample.slice(3).map((p) => p.id))
  }
  expect(abc([...before, point(4035731, 16 * HOUR)])?.abc?.name).toBe('B')
})

test('首次标记秘境可以保留走势，但个人校准和增长下限从标记后重新测速', () => {
  const rows = [
    point(2000000, 0, { evidenceSegment: 1 }),
    point(2100000, 4 * HOUR, { evidenceSegment: 1 }),
    point(2500000, 8 * HOUR, { evidenceSegment: 2, realm: '平原' }),
  ]
  expect(abc(rows)).toBeUndefined()
  expect(growthFloor(rows)).toBeUndefined()
  rows.push(point(2600000, 12 * HOUR, { evidenceSegment: 2, realm: '平原' }))
  expect(abc(rows)?.ids).toEqual(rows.slice(2).map((p) => p.id))
  expect(growthFloor(rows)?.ids).toEqual(rows.slice(2).map((p) => p.id))
})
