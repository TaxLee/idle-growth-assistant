import { expect, it } from 'vitest'
import { init, use as registerCharts } from 'echarts/core'
import { SVGRenderer } from 'echarts/renderers'
import { blank, type Observation } from '../../domain/model'
import { timeline } from '../../domain/timeline'
import { HOUR } from '../../domain/time'
import { curveTracks, curveRows } from '../../domain/curves'
import { chartOptions, highlight } from './canvas'
import { frameFor, grid } from './graph'

// Server-side rendering exercises the real modular ECharts registrations and
// path builder. The app imports only CanvasRenderer in its lazy plot chunk.
registerCharts([SVGRenderer])
it('日期轴在三日、夏令时回拨和一秒跨度均可辨认，避免重复的日期或时刻', () => {
  const chart = init(null, undefined, { renderer: 'svg', width: 390, height: 240, ssr: true })
  function labels(start: number, duration: number, zone: string) {
    const data = blank(zone)
    data.observations = [10, 20].map((n, i): Observation => ({
      id: 'point' + i,
      sequence: i,
      level: String(n),
      source: 'manual',
      time: { timestamp: start + i * duration, timeZone: zone, precision: 'second' },
    }))
    const rows = curveRows(curveTracks(timeline(data, start + duration)), false)
    chart.setOption(chartOptions(frameFor(rows, 'level', false), zone), true)
    return chart.renderToSVGString()
  }
  try {
    const utc = Date.UTC(2026, 11, 1)
    const days = labels(utc, 72 * HOUR, 'UTC')
    expect(days.match(/12-01/g)).toHaveLength(1)
    expect(days).toContain('12-04')
    const partialDay = labels(utc, 95 * HOUR, 'UTC')
    expect(partialDay.match(/12-04/g)).toHaveLength(1)
    const fold = labels(Date.parse('2026-11-01T05:30:00Z'), HOUR, 'America/New_York')
    expect(fold).toContain('-04:00')
    expect(fold).toContain('-05:00')
    const second = labels(utc, 1000, 'UTC')
    expect(second.match(/00:00:00/g)).toHaveLength(1)
    expect(second.match(/00:00:01/g)).toHaveLength(1)
  } finally {
    chart.dispose()
  }
})

it('轮龄拟合线穿过 7 级整点，只有两笔原始记录绘制点形', () => {
  const chart = init(null, undefined, { renderer: 'svg', width: 390, height: 249, ssr: true })
  try {
    const data = blank('UTC')
    data.observations = [1, 10, 11].map((n, i): Observation => ({
      id: 'point' + i,
      sequence: i,
      level: String(n),
      source: 'manual',
      time: { timestamp: i * 2 * HOUR, timeZone: 'UTC', precision: 'minute' },
    }))
    const rows = curveRows(curveTracks(timeline(data, 4 * HOUR)), true)
    chart.setOption(chartOptions(frameFor(rows, 'level', true, undefined, true), 'UTC'), true)
    const svg = chart.renderToSVGString()
    const path = svg.split('<path ').find((s) => s.split('>')[0].includes('stroke="#2864cd"'))
    const center = path?.split('"')[1].match(/L([\d.]+) ([\d.]+)/)
    expect(Number(center?.[1])).toBeCloseTo(chart.convertToPixel({ xAxisIndex: 0 }, HOUR), 1)
    expect(Number(center?.[2])).toBeCloseTo(chart.convertToPixel({ yAxisIndex: 0 }, 7), 1)
    expect(svg.match(/fill="#2864cd"/g)).toHaveLength(2)
  } finally {
    chart.dispose()
  }
})
it('ECharts 注册坐标轴和图层，分段保留，光标在三图使用相同像素位置', () => {
  const chart = init(null, undefined, { renderer: 'svg', width: 390, height: 240, ssr: true })
  try {
    const data = blank('UTC')
    data.observations = [1, 3, 2, 4].map((n, i): Observation => ({
      id: 'point' + i,
      level: String(n),
      sequence: i,
      source: 'manual',
      time: { timestamp: i * 2 * HOUR, timeZone: 'UTC', precision: 'minute' },
    }))
    const rows = curveRows(curveTracks(timeline(data, 8 * HOUR)), true)
    for (const metric of ['power', 'level', 'rate'] as const) {
      chart.setOption(chartOptions(frameFor(rows, metric, true), 'UTC'), true)
      const svg = chart.renderToSVGString()
      expect(svg).toContain('0h')
      expect(svg).toContain('6h')
      const stroke = svg
        .split('<path ')
        .find((path) => path.split('>')[0].includes('stroke="#2864cd"'))
      expect(stroke?.split('"')[1].match(/M/g)).toHaveLength(2)
      const x = chart.convertToPixel({ xAxisIndex: 0 }, 3 * HOUR)
      expect(x).toBeCloseTo(grid.left + (390 - grid.left - grid.right) / 2)
      const cursor = highlight(chart, { x: 3 * HOUR, y: 1 })
      expect(chart.renderToSVGString()).toContain('#244468')
      expect(cursor?.children().map((item) => 'zlevel' in item && item.zlevel)).toEqual([1, 1])
      chart.getZr().remove(cursor!)
      expect(chart.renderToSVGString()).not.toContain('#244468')
    }
  } finally {
    chart.dispose()
  }
})

it('密集轮龄图只画一次完全重合且同样式的线，每个轮次均可查，任一内部点不同就保留', () => {
  // Styles repeat every 24 rounds. The last of 49 rounds differs at an
  // interior marker only. Two original shapes must both reach the painter.
  const data = blank('UTC')
  data.observations = Array.from({ length: 49 * 20 }, (_, i): Observation => ({
    id: 'pt' + i,
    level: String(i === 48 * 20 + 8 ? '10' : 1 + (i % 20)),
    sequence: i,
    source: 'manual',
    time: { timestamp: i * HOUR, timeZone: 'UTC', precision: 'minute' },
  }))
  const tracks = curveTracks(timeline(data, 1000 * HOUR))
  const rows = curveRows(tracks, true)
  const aligned = frameFor(rows, 'power', true)
  const series = chartOptions(aligned, 'UTC').series
  if (!Array.isArray(series)) throw Error('没有线条')
  const first = series[0].data
  expect(first).toHaveLength(41)
  expect(first?.[20]).toEqual([0, Number.NaN])
  expect(first?.[8]).toEqual([8 * HOUR, 729])
  expect(first?.[29]).toEqual([8 * HOUR, 1000])
  expect(aligned.layers[0].data).toHaveLength(62)
  expect(rows).toHaveLength(980)
  expect(tracks).toHaveLength(49)
  const calendar = frameFor(curveRows(tracks, false), 'power', false)
  const all = chartOptions(calendar, 'UTC').series
  expect(Array.isArray(all) && all[0].data?.length).toBe(62)
})

it('大曲线按双精度数对交给 ECharts，保留时间、断点和逐项坐标', () => {
  const chart = init(null, undefined, { renderer: 'svg', width: 390, height: 240, ssr: true })
  try {
    const data = blank('UTC')
    const start = Date.UTC(2026, 10, 1)
    data.observations = Array.from({ length: 4097 }, (_, i): Observation => ({
      id: 'v' + i,
      level: String(i === 3000 ? 54 : 1000000 + i),
      sequence: 0,
      source: 'manual',
      time: { timestamp: start + i * 60000, precision: 'minute', timeZone: 'UTC' },
    }))
    const tracks = curveTracks(timeline(data, start + 4100 * 60000))
    const rows = curveRows(tracks, false)
    for (const metric of ['power', 'level', 'rate'] as const) {
      const frame = frameFor(rows, metric, false)
      const options = chartOptions(frame, 'UTC')
      if (!Array.isArray(options.dataset)) throw Error('未提供大曲线的双精度数对')
      const source = options.dataset[0].source
      expect(source).toBeInstanceOf(Float64Array)
      expect(source).toEqual(new Float64Array(frame.layers[0].data.flat()))
      chart.setOption(options, true)
      const svg = chart.renderToSVGString()
      const stroke = svg
        .split('<path ')
        .find((tag) => tag.split('>')[0].includes('stroke="#2864cd"'))
      expect(stroke?.split('"')[1].match(/M/g)).toHaveLength(2)
      expect(stroke).not.toContain('NaN')
    }
  } finally {
    chart.dispose()
  }
})
