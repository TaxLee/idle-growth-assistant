import { useLayoutEffect, useRef } from 'react'
import {
  graphic,
  init,
  use as registerCharts,
  type ECharts,
  type ComposeOption,
} from 'echarts/core'
import {
  LineChart,
  ScatterChart,
  type LineSeriesOption,
  type ScatterSeriesOption,
} from 'echarts/charts'
import {
  GridComponent,
  DatasetComponent,
  type DatasetComponentOption,
  type GridComponentOption,
} from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import { DAY, HOUR, formatHistoryTime, formatLocal } from '../../domain/time'
import { grid, type Frame } from './graph'

registerCharts([LineChart, ScatterChart, GridComponent, DatasetComponent, CanvasRenderer])

type Options = ComposeOption<
  DatasetComponentOption | GridComponentOption | LineSeriesOption | ScatterSeriesOption
>
type Mark = { x: number; y?: number }
type Props = { frame: Frame; zone: string; mark?: Mark }

function compact(n: number) {
  if (Math.abs(n) >= 1e8) return Number((n / 1e8).toPrecision(3)) + '亿'
  if (Math.abs(n) >= 1e4) return Number((n / 1e4).toPrecision(3)) + '万'
  return String(Number(n.toPrecision(4)))
}

// In elapsed-time mode many rounds can trace exactly the same path.
// Compare whole neighbouring runs inside a single style. Keep the original
// points for counts, cursor searches and tables, including discontinuities.
function paintPaths(points: Frame['layers'][number]['data']) {
  let first = 0
  let previous = -1
  let kept: typeof points | undefined
  for (let end = 0; end <= points.length; end++) {
    if (end < points.length && !Number.isNaN(points[end][1])) continue
    const length = end - first
    let repeat = previous >= 0 && length > 1 && first - 1 - previous === length
    for (let i = 0; repeat && i < length; i++) {
      const [x, y] = points[first + i]
      const [px, py] = points[previous + i]
      repeat = x === px && y === py
    }
    if (repeat) kept ??= points.slice(0, first - 1)
    else if (kept) {
      for (let i = first - 1; i < end; i++) kept.push(points[i])
    }
    previous = first
    first = end + 1
  }
  return kept ?? points
}

export function chartOptions(frame: Frame, zone: string): Options {
  const { minX, maxX, aligned, dense, step } = frame
  const span = maxX - minX
  const precision = span < HOUR / 6 ? 'second' : 'minute'
  const unit =
    precision === 'second' ? 1000 : span < 3 * DAY ? 60_000 : span < 365 * DAY ? DAY : 31 * DAY
  const interval = step ?? Math.ceil(span / (4 * unit)) * unit
  const sameDay =
    !aligned &&
    span < DAY &&
    formatLocal(minX, zone).slice(0, 10) === formatLocal(maxX, zone).slice(0, 10)
  function calendarLabel(x: number) {
    const date = formatHistoryTime({ timestamp: Math.round(x), timeZone: zone, precision })
    const end = precision === 'second' ? 19 : 16
    const offset = date.slice(end)
    const time = date.slice(11, end)
    if (sameDay) return offset ? time + '\n' + offset : time
    if (span < 3 * DAY) return date.slice(5, 10) + '\n' + time + offset
    return span < 364 * DAY ? date.slice(5, 10) : date.slice(0, 7)
  }
  function label(x: number) {
    if (aligned) return compact(x / HOUR) + 'h'
    const text = calendarLabel(x)
    // ECharts always adds an end tick, even for a partial final day.
    // Preserve both endpoints and suppress redundant interior labels.
    if (
      x > minX &&
      x < maxX &&
      (calendarLabel(Math.max(minX, x - interval)) === text || calendarLabel(maxX) === text)
    )
      return ''
    return text
  }

  const dataset: DatasetComponentOption[] = []
  function coordinates(points: Frame['layers'][number]['data']) {
    if (points.length < 1024) return { data: points }
    // Typed sources avoid a deep copy of an object per point inside
    // ECharts. Millisecond timestamps must retain all 53 integer bits.
    const source = new Float64Array(points.length * 2)
    for (let i = 0; i < points.length; i++) {
      source[2 * i] = points[i][0]
      source[2 * i + 1] = points[i][1]
    }
    const datasetIndex = dataset.length
    dataset.push({ dimensions: ['x', 'y'], source })
    return { datasetIndex, encode: { x: 0, y: 1 } }
  }
  const series: (LineSeriesOption | ScatterSeriesOption)[] = []
  for (const { data, style, isolated, interpolated } of frame.layers) {
    series.push({
      type: 'line',
      ...coordinates(aligned && dense ? paintPaths(data) : data),
      silent: true,
      animation: false,
      showSymbol: !dense,
      lineStyle: { color: style.color, width: 2, type: style.line },
      symbol: interpolated
        ? (_, params) => (interpolated.has(params.dataIndex) ? 'none' : style.symbol)
        : style.symbol,
      symbolSize: 7,
      connectNulls: false,
      clip: false,
      itemStyle: { color: style.color, borderColor: '#ffffff', borderWidth: 1 },
    })
    if (isolated.length)
      series.push({
        type: 'scatter',
        data: isolated,
        silent: true,
        animation: false,
        symbol: style.symbol,
        symbolSize: 6,
        itemStyle: { color: style.color },
        large: true,
        largeThreshold: 500,
      })
  }
  if (frame.forecast.length)
    series.push(
      {
        type: 'line',
        data: frame.forecast,
        silent: true,
        animation: false,
        clip: false,
        showSymbol: false,
        lineStyle: { color: '#976214', width: 2, type: 'dashed' },
      },
      {
        type: 'scatter',
        data: frame.anchors,
        silent: true,
        animation: false,
        symbol: 'circle',
        symbolSize: 7,
        clip: false,
        itemStyle: { color: '#ffffff', borderColor: '#976214', borderWidth: 2, opacity: 1 },
      },
    )
  return {
    animation: false,
    dataset,
    grid: { ...grid, outerBoundsMode: 'none' },
    xAxis: {
      type: 'value',
      min: minX,
      max: maxX,
      interval,
      splitNumber: 4,
      axisTick: { show: false },
      axisLine: { show: true, lineStyle: { color: '#ccd6e5' } },
      axisLabel: {
        fontSize: 11,
        hideOverlap: true,
        color: '#586a81',
        formatter: label,
        alignMaxLabel: 'right',
        showMaxLabel: true,
      },
      splitLine: { show: false },
    },
    yAxis: {
      type: 'value',
      splitNumber: 4,
      min: 0,
      axisLabel: { formatter: compact, fontSize: 11, hideOverlap: true, color: '#586a81' },
      splitLine: { lineStyle: { color: '#e1e8f0', type: 'dashed' } },
    },
    series,
  }
}

// The crosshair has its own zrender canvas. Moving it does not repaint
// the underlying paths or recalculate the scale, even with three charts.
export function highlight(chart: ECharts, mark?: Mark) {
  if (!mark) return
  const pixel = chart.convertToPixel({ xAxisIndex: 0 }, mark.x)
  if (typeof pixel !== 'number' || !Number.isFinite(pixel)) return
  const group = new graphic.Group({ silent: true })
  group.add(
    new graphic.Line({
      shape: { x1: pixel, x2: pixel, y1: grid.top, y2: chart.getHeight() - grid.bottom },
      style: { stroke: '#244468', lineWidth: 1.5, lineDash: [4, 3] },
      zlevel: 1,
      z: 50,
      silent: true,
    }),
  )
  if (mark.y !== undefined) {
    const y = chart.convertToPixel({ yAxisIndex: 0 }, mark.y)
    if (typeof y === 'number' && Number.isFinite(y))
      group.add(
        new graphic.Circle({
          shape: { cx: pixel, cy: y, r: 4.5 },
          style: { fill: '#fff', stroke: '#244468', lineWidth: 2 },
          zlevel: 1,
          z: 51,
          silent: true,
        }),
      )
  }
  chart.getZr().add(group)
  return group
}

export default function Canvas({ frame, zone, mark }: Props) {
  const container = useRef<HTMLDivElement>(null)
  const chartRef = useRef<ECharts | undefined>(undefined)
  const refresh = useRef<(pos?: Mark) => void>(() => {})
  useLayoutEffect(() => {
    const node = container.current!
    const chart = init(node, undefined, {
      renderer: 'canvas',
      devicePixelRatio: Math.min(window.devicePixelRatio || 1, 2),
    })
    chartRef.current = chart
    let layer: ReturnType<typeof highlight>
    let position: Mark | undefined
    refresh.current = (pos) => {
      if (layer) chart.getZr().remove(layer)
      position = pos
      layer = highlight(chart, pos)
    }
    const resize = new ResizeObserver(() => {
      if (chart.isDisposed() || !node.clientWidth || !node.clientHeight) return
      if (node.clientWidth === chart.getWidth() && node.clientHeight === chart.getHeight())
        return
      chart.resize()
      refresh.current(position)
    })
    resize.observe(node)
    return () => {
      resize.disconnect()
      chart.dispose()
      chartRef.current = undefined
    }
  }, [])
  useLayoutEffect(() => {
    chartRef.current?.setOption(chartOptions(frame, zone), { notMerge: true })
  }, [frame, zone])
  useLayoutEffect(() => {
    refresh.current(mark)
  }, [mark, frame, zone])
  return <div className="curves-canvas" ref={container} aria-hidden="true" />
}
