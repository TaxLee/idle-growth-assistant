import { formatInstant } from '../format/instant'
import { useEffect, useRef, useState } from 'react'
import { init } from 'echarts/index.common.js'
import type { makeChart } from '../analysis/overview'
import { formatGamePower } from '../format/scenarioPower'

import { chartCursor } from '../analysis/hourlyChart'
import type { RateEstimate } from '../forecast/types'

const colors = ['#2865ed', '#8753b7', '#157579', '#ae5323']

export default function PowerChart({
  chart,
  zone,
  hourly,
  rate,
}: {
  chart: ReturnType<typeof makeChart>
  zone: string
  hourly: boolean
  rate: RateEstimate
}) {
  const target = useRef<HTMLDivElement>(null)
  const [selection, setSelection] = useState<{
    chart: typeof chart
    hourly: boolean
    time: string
    x: number
    width: number
    height: number
    points: { y: number; text: string }[]
  }>()
  const tip =
    selection?.chart === chart && selection.hourly === hourly
      ? selection
      : undefined
  useEffect(() => {
    const element = target.current
    if (!element) return
    const instance = init(element)
    const cursor = chartCursor(chart, rate, hourly)
    const axis = new Intl.DateTimeFormat('zh-CN', {
      timeZone: zone,
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
    const cycleIds = [...new Set(chart.groups.map((group) => group.cycleId))]
    instance.setOption({
      animation: false,
      textStyle: { color: '#cbd5e1' },
      backgroundColor: 'transparent',
      grid: { left: 10, right: 16, top: 18, bottom: 10, containLabel: true },
      xAxis: {
        type: 'time',
        splitNumber: 3,
        axisLabel: {
          color: '#526078',
          hideOverlap: true,
          formatter: (value: number) => axis.format(value),
        },
        axisLine: { lineStyle: { color: '#b3c1d4' } },
      },
      yAxis: {
        type: 'value',
        splitNumber: 4,
        axisLabel: { color: '#526078' },
        splitLine: { lineStyle: { color: '#d8dfeb', type: 'dashed' } },
      },
      series: [
        ...chart.groups.map((group) => ({
          type: 'line',
          showSymbol: true,
          showAllSymbol: true,
          symbol: 'circle',
          symbolSize: 6,
          color: colors[cycleIds.indexOf(group.cycleId) % colors.length],
          lineStyle: { width: 2 },
          data: group.points.map((point) => [
            point.observation.time.timestamp,
            point.y,
          ]),
        })),
        ...(chart.projected.length === 3
          ? [
              {
                name: '预测',
                type: 'line',
                markLine: {
                  silent: true,
                  symbol: 'none',
                  lineStyle: { color: '#68738b', type: 'dotted' },
                  label: { formatter: '当前', position: 'insideEndBottom' },
                  data: [{ xAxis: chart.projected[1].timestamp }],
                },
                showSymbol: true,
                showAllSymbol: true,
                symbol: 'diamond',
                symbolSize: (_value: unknown, info: { dataIndex: number }) =>
                  info.dataIndex === 0 ? 0 : 8,
                color: '#9254ae',
                lineStyle: { type: 'dashed', width: 2.5 },
                data: chart.projected.map((p) => [p.timestamp, p.y]),
              },
            ]
          : []),
      ],
    })
    let selected: number | undefined
    function select(request: number, direction: -1 | 0 | 1 = 0) {
      const { timestamp, readings } = cursor.pick(request, direction)
      if (timestamp === selected) return
      selected = timestamp
      const x = instance.convertToPixel({ xAxisIndex: 0 }, timestamp)
      const points = readings.map((r) => {
        const value =
          Number(r.raw / chart.scale) +
          Number(r.raw % chart.scale) / Number(chart.scale)
        return {
          y: instance.convertToPixel({ yAxisIndex: 0 }, value),
          text:
            r.label +
            ' · ' +
            BigInt(r.level).toLocaleString('zh-CN') +
            ' 级 · ' +
            formatGamePower(r.raw) +
            ' 神力',
        }
      })
      const time = formatInstant(
        {
          timestamp,
          timeZone: zone,
          precision: timestamp % 60_000 ? 'second' : 'minute',
        },
        zone,
      )
      setSelection({
        chart,
        hourly,
        time,
        x,
        width: instance.getWidth(),
        height: instance.getHeight(),
        points,
      })
    }
    function clear() {
      selected = undefined
      setSelection(undefined)
    }
    function follow(event: PointerEvent) {
      if (!event.isPrimary) return
      const plot = event.currentTarget as HTMLDivElement
      const box = plot.getBoundingClientRect()
      const pixel = [event.clientX - box.left, event.clientY - box.top]
      const touch = event.pointerType === 'touch'
      const captured = touch && plot.hasPointerCapture(event.pointerId)
      if (!captured && !instance.containPixel({ gridIndex: 0 }, pixel))
        return clear()
      if (touch && event.type === 'pointerdown')
        plot.setPointerCapture(event.pointerId)
      if (touch && event.type === 'pointermove' && !captured) return
      // Once captured, only horizontal position matters, including outside the grid.
      // Browsers release capture on pointerup or pointercancel.
      select(Number(instance.convertFromPixel({ xAxisIndex: 0 }, pixel[0])))
    }
    function cancel(event: PointerEvent) {
      if (event.isPrimary) clear()
    }
    function leave(event: PointerEvent) {
      if (event.pointerType === 'mouse') clear()
    }
    function focus() {
      select(selected ?? cursor.first)
    }
    function key(event: KeyboardEvent) {
      const at = selected ?? cursor.first
      switch (event.key) {
        case 'ArrowRight':
          select(at + 1, 1)
          break
        case 'ArrowLeft':
          select(at - 1, -1)
          break
        case 'Home':
          select(cursor.first)
          break
        case 'End':
          select(cursor.last)
          break
        case 'Escape':
          clear()
          break
        default:
          return
      }
      event.preventDefault()
    }
    element.addEventListener('pointerdown', follow)
    element.addEventListener('pointermove', follow)
    element.addEventListener('pointercancel', cancel)
    element.addEventListener('pointerleave', leave)
    element.addEventListener('focus', focus)
    element.addEventListener('blur', clear)
    element.addEventListener('keydown', key)
    const observer = new ResizeObserver(() => {
      instance.resize()
      if (selected !== undefined) {
        const at = selected
        selected = undefined
        select(at)
      }
    })
    observer.observe(element)
    return () => {
      element.removeEventListener('pointerdown', follow)
      element.removeEventListener('pointermove', follow)
      element.removeEventListener('pointercancel', cancel)
      element.removeEventListener('pointerleave', leave)
      element.removeEventListener('focus', focus)
      element.removeEventListener('blur', clear)
      element.removeEventListener('keydown', key)
      observer.disconnect()
      instance.dispose()
      clear()
    }
  }, [chart, zone, hourly, rate])
  return (
    <div className="chart-inspector">
      <div
        ref={target}
        role="group"
        tabIndex={0}
        aria-label="理论神力绘图区，按住左右滑动或用左右方向键选点，Esc 关闭读数"
        className="h-44 w-full min-w-0 sm:h-64"
      />
      {tip && (
        <>
          {tip.points.map((point, i) => (
            <i
              key={i}
              className="chart-cursor-point"
              aria-hidden="true"
              style={{ left: tip.x, top: point.y }}
            />
          ))}
          <output
            className="chart-point-tip"
            style={{
              [tip.x < tip.width / 2 ? 'left' : 'right']: Math.min(
                tip.width / 2,
                (tip.x < tip.width / 2 ? tip.x : tip.width - tip.x) + 10,
              ),
              [tip.points[0].y < tip.height / 2 ? 'top' : 'bottom']: Math.max(
                0,
                Math.min(
                  tip.height / 2,
                  tip.points[0].y < tip.height / 2
                    ? tip.points[0].y
                    : tip.height - tip.points[0].y,
                ),
              ),
            }}
          >
            <time>{tip.time}</time>
            {tip.points.map((point, i) => (
              <span key={i}>{point.text}</span>
            ))}
          </output>
        </>
      )}
    </div>
  )
}
