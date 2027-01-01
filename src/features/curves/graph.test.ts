import { expect, it } from 'vitest'
import history from '../../../fixtures/level_history_2026.txt?raw'
import { parseText } from '../../domain/text'
import { confirmedRealm } from '../../domain/timeline'
import { comparison, curveRows, curveTracks } from '../../domain/curves'
import { blank, type Observation } from '../../domain/model'
import { HOUR } from '../../domain/time'
import { timeline } from '../../domain/timeline'
import { stamp, frameFor, ageStep, rateText, projected, selection, legacyFields } from './graph'

function model(values: (number | string)[], hours: number[] = [], now = values.length) {
  const data = blank('UTC')
  data.observations = values.map((level, i): Observation => ({
    id: 'sample' + i,
    level: String(level),
    source: 'manual',
    sequence: i,
    time: { timeZone: 'UTC', precision: 'minute', timestamp: (hours[i] ?? i) * HOUR },
  }))
  const line = timeline(data, now * HOUR)
  const tracks = curveTracks(line)
  return { line, tracks, rows: curveRows(tracks, false) }
}

it('同刻、等级下降与转生断线，区间均速在原始端点之间画阶梯', () => {
  const { rows } = model([1, 2, 3, 4, 2, 3, 1, 5], [0, 1, 1, 2, 3, 4, 4, 5])
  const level = frameFor(rows, 'level', false)
  expect(level.layers).toHaveLength(2)
  expect(level.layers[0].data.filter((p) => Number.isNaN(p[1]))).toHaveLength(2)
  const rate = frameFor(rows, 'rate', false)
  expect(rate.layers[0].data.slice(0, 2)).toEqual([
    [0, 7],
    [HOUR, 7],
  ])
  expect(rate.layers[0].data.filter((p) => Number.isFinite(p[1]))).toHaveLength(6)
  expect(rate.unit).toBe('原始神力/小时')
  expect(rateText(rows[1].span!)).toBe('7 原始神力/小时')
  expect(rateText(model([1, 3], [0, 6], 6).rows[1].span!)).toBe('4.33333 原始神力/小时')
})

it('百万级适配单位，浮点无法区分的整等级仍保留原始表', () => {
  const scaled = model([1000000, 2000000])
  expect(frameFor(scaled.rows, 'power', false).unit).toBe('AA')
  expect(frameFor(scaled.rows, 'rate', false).layers[0].data).toEqual([
    [0, 7],
    [HOUR, 7],
  ])
  const large = model(['100000000000000000000', '100000000000000000001'])
  expect(frameFor(large.rows, 'level', false).safe).toBe(false)
  expect(frameFor(large.rows, 'power', false).safe).toBe(false)
  const overflow = model([1, '9'.repeat(200)])
  expect(frameFor(overflow.rows, 'rate', false).safe).toBe(false)
  expect(rateText(overflow.rows[1].span!)).not.toMatch(/NaN|Infinity/)
})

it('轮龄三图共用零点、末点与刻度，单点段也可见', () => {
  const { tracks } = model([1, 2, 1, 3, 1], [0, 2, 4, 33.5, 41], 45)
  const rows = curveRows(tracks, true)
  for (const metric of ['power', 'level', 'rate'] as const) {
    const frame = frameFor(rows, metric, true)
    expect([frame.minX, frame.maxX, frame.step]).toEqual([0, 33.5 * HOUR - 4 * HOUR, 6 * HOUR])
  }
  expect(ageStep(24)).toBe(6)
  expect(ageStep(0.25)).toBeCloseTo(0.05)
  expect(ageStep(8760)).toBeGreaterThan(168)
})

it('密集曲线保留全部数据、独立段与原始顺序，合并相同样式以限制图层', () => {
  const sample = model(Array.from({ length: 10001 }, (_, i) => (i % 10) + 1))
  const graph = frameFor(sample.rows, 'power', false)
  expect(graph.dense).toBe(true)
  expect(graph.layers.length).toBeLessThanOrEqual(24)
  expect(
    graph.layers.flatMap((l) => l.data).filter((pair) => Number.isFinite(pair[1])),
  ).toHaveLength(10001)
  expect(graph.layers.flatMap((l) => l.isolated)).toEqual([[10000 * HOUR, 1]])
})

it('日期轴使用当前预测和时段末预测，查询时不写实测，越界不外推', () => {
  const { line } = model([1, 10, 18], [0, 1, 2], 3)
  const overlay = projected(line, 24)!
  expect(overlay.marks.map((p) => p.x)).toEqual([3 * HOUR, 27 * HOUR])
  expect(overlay.at(4 * HOUR)?.source).toBe('模型预测')
  expect(overlay.at(2 * HOUR)).toBeUndefined()
  expect(overlay.at(27 * HOUR + 1)).toBeUndefined()
  expect(line.points).toHaveLength(3)
})

it('按稳定 ID 选择轮次，读取旧偏好而不导入不相关字段', () => {
  const { tracks } = model([1, 10, 1, 4])
  const prefs = legacyFields([
    { id: 'overview.scope', value: 'all' },
    { id: 'overview.aligned', value: '1' },
    { id: 'overview.compareRounds', value: '["cycle:sample2"]' },
    { id: 'overview.settlementAmount', value: '555' },
  ])
  expect(prefs).toEqual({ scope: 'all', aligned: '1', compareRounds: '["cycle:sample2"]' })
  expect(selection(tracks, prefs.compareRounds)).toEqual([tracks[1]])
  expect(selection(tracks, '[]')).toEqual([])
  expect(selection(tracks, 'invalid')).toEqual(tracks)
  expect(selection(tracks, '["cycle:deleted"]')).toEqual([])
})

it('同一区内夏令时回拨的两个时间能区分，普通时间不附加偏移', () => {
  expect(stamp(Date.parse('2026-11-01T05:30:00Z'), 'America/New_York')).toBe(
    '2026-11-01 01:30-04:00',
  )
  expect(stamp(Date.parse('2026-11-01T06:30:00Z'), 'America/New_York')).toBe(
    '2026-11-01 01:30-05:00',
  )
  expect(stamp(Date.parse('2026-11-01T06:30:01Z'), 'Asia/Shanghai')).toBe('2026-11-01 14:30:01')
})

it('原来仅有转生的轮次补上同刻一级后，已有选轮仍然指向该轮', () => {
  const h = blank('UTC')
  const time = { timestamp: 0, timeZone: 'UTC', precision: 'minute' } as const
  h.events.push({ id: 'reset', source: 'manual', sequence: 0, type: 'rebirth', time })
  const previous = curveTracks(timeline(h, HOUR))[0]
  h.observations.push({ id: 'observed', source: 'manual', sequence: 1, level: '1', time })
  const current = curveTracks(timeline(h, HOUR))
  expect(selection(current, JSON.stringify([previous.id]))).toEqual(current)
  expect(selection(current, JSON.stringify(['cycle:observed']))).toEqual(current)
})

it('日期轴预测线的整点位置与逐小时模型读数一致，超长间隔限制绘图点数', () => {
  const { line, rows } = model([1, 10, 18], [0, 1, 2], 3)
  const overlay = projected(line, 24)!
  const graph = frameFor(rows, 'power', false, overlay)
  expect(graph.forecast.find(([x]) => x === 4 * HOUR)?.[1]).toBe(
    Number(overlay.at(4 * HOUR)!.power) / graph.scale,
  )
  const long = model([1, 10, 18], [0, 1, 2], 500000)
  const distant = projected(long.line, 24)!
  expect(distant).toBeTruthy()
  expect(frameFor(long.rows, 'power', false, distant).forecast.length).toBeLessThan(500)
})

it('轮龄拟合与对比表取相同的整数等级，三图排除降速末段，实测不变', () => {
  const { tracks } = model([1, 10, 11], [0, 2, 4], 4)
  const rows = curveRows(tracks, true)
  const read = (h: number) => comparison(tracks[0], tracks[0], h).reading
  expect(read(1)).toMatchObject({ level: 7n, power: 500n })
  expect([read(3).source, read(4).source]).toEqual(['末段降速已排除', '末段降速已排除'])
  const fitted = (metric: 'level' | 'power' | 'rate') =>
    frameFor(rows, metric, true, undefined, true)
  expect(fitted('level').layers[0].data).toEqual([
    [0, 1],
    [HOUR, 7],
    [2 * HOUR, 10],
  ])
  expect(fitted('power').layers[0].data).toEqual([
    [0, 1],
    [2 * HOUR, 1000],
  ])
  expect(fitted('rate').layers[0].data).toEqual([
    [0, 499.5],
    [2 * HOUR, 499.5],
  ])
  for (const metric of ['level', 'power', 'rate'] as const) {
    expect(fitted(metric).maxX).toBe(4 * HOUR)
    expect(frameFor(rows, metric, true).layers[0].data.at(-1)?.[0]).toBe(4 * HOUR)
  }
  expect(rows.map((r) => r.point.level)).toEqual(['1', '10', '11'])
  expect(rows[2].span?.delta).toBe(331n)
})

it('轮龄拟合只在连续段内按开轮整点补值，跨越多年仍保留实测并限制补点', () => {
  const { tracks } = model([1, 2, 10, 3, 13], [0, 0.5, 2.25, 4, 6.5], 7)
  const graph = frameFor(curveRows(tracks, true), 'level', true, undefined, true)
  const points = graph.layers[0].data
  expect(points.map(([x]) => x / HOUR)).toEqual([0, 0.5, 1, 2, 2.25, 4, 4, 5, 6, 6.5])
  expect(points[5][1]).toBeNaN()
  for (const h of [1, 2, 5, 6])
    expect(points.find(([x]) => x === h * HOUR)?.[1]).toBe(
      Number(comparison(tracks[0], tracks[0], h).reading.level),
    )
  const long = model([1, 10_000_000], [0, 500_000], 500_000)
  const dense = frameFor(curveRows(long.tracks, true), 'level', true, undefined, true)
  expect(dense.layers[0].data.length).toBeLessThanOrEqual(514)
  expect(dense.layers[0].data.length).toBeGreaterThan(2)
  expect(dense.layers[0].data.at(-1)).toEqual([500_000 * HOUR, 10_000_000])
})

it('同时对齐大量长周期时增加的拟合顶点总数受限，各轮实测不抽样', () => {
  const levels = Array.from({ length: 400 }, (_, i) => (i % 2 ? 1000 : 1))
  const { tracks } = model(
    levels,
    levels.map((_, i) => i * 512),
    400 * 512,
  )
  const rows = curveRows(tracks, true)
  const frame = frameFor(rows, 'level', true, undefined, true)
  const points = frame.layers.flatMap((layer) => layer.data)
  expect(points.length).toBeLessThan(34_000)
  expect(points.filter(([, y]) => y === 1000)).toHaveLength(200)
  expect(points.filter(([, y]) => y === 1)).toHaveLength(200)
})

it('密集图中每轮只排除末段，样式复用时断线，不丢失原始点', () => {
  const levels = Array.from({ length: 300 }, () => [1, 10, 11]).flat()
  const { tracks } = model(
    levels,
    levels.map((_, i) => i * 2),
    levels.length * 2,
  )
  const rows = curveRows(tracks, true)
  const fitted = frameFor(rows, 'level', true, undefined, true)
  expect(fitted.dense).toBe(true)
  const points = fitted.layers.flatMap((layer) => layer.data)
  expect(points.filter(([, y]) => Number.isNaN(y))).toHaveLength(300 - fitted.layers.length)
  expect(points.filter(([x, y]) => x === HOUR && y === 7)).toHaveLength(300)
  expect(points.some(([x]) => x > 2 * HOUR)).toBe(false)
  expect(rows.filter((r) => r.span?.issue === 'slowdown')).toHaveLength(300)
})

it('不同的精确增速落在同一绘图值时回退明细，等比的增速不受影响', () => {
  const { rows } = model([1, 10_000_000, 1, 2, 10_000_000])
  expect(frameFor(rows, 'rate', false).safe).toBe(false)
  expect(frameFor(model([1, 2, 1, 2]).rows, 'rate', false).safe).toBe(true)
  expect(frameFor(model([1, '1' + '0'.repeat(40)]).rows, 'rate', false).safe).toBe(false)
})

it('预测以传入的查看时刻为锚点，末次实测后不足一分钟也可读到当前预测', () => {
  const { line } = model([1, 10, 18], [0, 1, 2])
  line.asOf = 2 * HOUR + 15_000
  expect(projected(line, 24)?.marks.map(({ x, source }) => [x, source])).toEqual([
    [line.asOf, '当前预测'],
    [line.asOf + 24 * HOUR, '时段末预测'],
  ])
})

it('三图共用最后实测至预测末点，等级用级，增速用连续模型神力的区间均速', () => {
  const { line, rows } = model([1, 10, 18])
  const overlay = projected(line, 24)!
  const level = frameFor(rows, 'level', false, overlay)
  const rate = frameFor(rows, 'rate', false, overlay)
  const power = frameFor(rows, 'power', false, overlay)
  expect(level.forecast.map(([x]) => x)).toEqual(power.forecast.map(([x]) => x))
  expect(level.forecast.slice(0, 2)).toEqual([
    [2 * HOUR, 18],
    [3 * HOUR, 22],
  ])
  expect(level.anchors).toEqual([
    [3 * HOUR, 22],
    [27 * HOUR, Number(overlay.at(27 * HOUR)?.level)],
  ])
  expect(level.unit).toBe('级')
  expect(rate.unit).toBe('原始神力/小时')
  expect(rate.maxX).toBe(27 * HOUR)
  expect(rate.forecast.slice(0, 4)).toEqual([
    [2 * HOUR, 4832],
    [3 * HOUR, 4832],
    [3 * HOUR, 4832],
    [4 * HOUR, 4832],
  ])
  expect(rate.anchors.map(([x]) => x)).toEqual([3 * HOUR, 27 * HOUR])
  expect(rate.layers[0].data).toHaveLength(4)
  expect(frameFor(rows, 'level', true, overlay).forecast).toEqual([])
  expect(frameFor(rows, 'rate', true, overlay).anchors).toEqual([])
})
it('预测增速不越过转生起点，保留无实测区间的初估及亚分钟锚点', () => {
  const { line, rows } = model([1, 5000000, 1])
  line.asOf = 2 * HOUR + 15000
  const projection = projected(line, 24)!
  const frame = frameFor(rows.slice(-1), 'rate', false, projection)
  expect(frame.safe).toBe(true)
  expect(frame.forecast[0]?.[0]).toBe(2 * HOUR)
  expect(frame.anchors.map(([x]) => x)).toEqual([line.asOf, line.asOf + 24 * HOUR])
  expect(frame.layers).toEqual([])
  expect(frame.forecast.every(([, y]) => Number.isFinite(y) && y > 0)).toBe(true)
  expect(frameFor(rows.slice(0, -1), 'rate', false, projection).forecast).toEqual([])
})

it('没有正预测时段时不产生同刻的零长度增速段', () => {
  const { line } = model([1, 10, 18])
  expect(projected(line, 0)).toBeUndefined()
  expect(projected(line, Number.NaN)).toBeUndefined()
})

it('第 17 轮早期三图用同一条跨轮曲线，末段固定为查看时刻后的完整小时', async () => {
  const data = blank()
  data.observations = (await parseText(history, 'txt', 'Asia/Shanghai')).rows
  data.events.push(confirmedRealm())
  const now = Date.parse('2026-12-03T00:32:00+08:00')
  const line = timeline(data, now)
  const rows = curveRows(curveTracks(line), false)
  const overlay = projected(line, 24)!
  const samples = overlay.samples
  const rate = (i: number) => ((Number(samples[i].delta) / 1e18) * HOUR) / samples[i].elapsed
  expect(rate(0)).toBeCloseTo(13.31558737, 7)
  expect(rate(23)).toBeCloseTo(14.41880788, 7)
  expect(samples).toHaveLength(24)
  expect(samples.every((x) => x.elapsed === HOUR)).toBe(true)
  expect(samples.map((x) => x.x)).toEqual(
    projected(line, 24, line.current!.start)!.samples.map((x) => x.x),
  )
  for (const point of samples) expect(point.power).toBe(BigInt(point.level) ** 3n)
  expect(samples.reduce((n, p) => n + p.delta, 0n)).toBe(
    samples.at(-1)!.continuous - line.latest!.power,
  )
  const power = frameFor(rows, 'power', false, overlay)
  const level = frameFor(rows, 'level', false, overlay)
  const speed = frameFor(rows, 'rate', false, overlay)
  expect(level.forecast.map(([x]) => x)).toEqual(power.forecast.map(([x]) => x))
  expect(level.forecast.at(-1)).toEqual([now + 24 * HOUR, Number(samples.at(-1)!.level)])
  expect(power.forecast.at(-1)).toEqual([
    now + 24 * HOUR,
    Number(samples.at(-1)!.power) / power.scale,
  ])
  expect(speed.forecast.at(-1)![1]).toBeCloseTo(14.41880788, 7)
})
it('数年未更新也为未来十天保留每个完整小时，过去的绘图采样仍有上限', () => {
  const { line } = model([1, 10, 18], [0, 1, 2], 500000)
  line.asOf += 15000
  const overlay = projected(line, 240)!
  expect(overlay.samples.length).toBeLessThanOrEqual(322)
  const future = overlay.samples.filter((p) => p.x > line.asOf)
  expect(future.length).toBe(240)
  expect(future.every((p) => p.elapsed === HOUR)).toBe(true)
})
