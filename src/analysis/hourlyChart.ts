import type { makeChart } from './overview'
import { integerCubeRoot } from '../domain/power'
import { projectForecast, type RateEstimate } from '../forecast/predict'

type Chart = ReturnType<typeof makeChart>
export const hourMs = 3_600_000

// The grid begins at the first visible observation. Evaluate only the selected
// hour so the cost does not increase with the number of years on the axis.
export function hourlyReading(
  chart: Chart,
  rate: RateEstimate,
  timestamp: number,
) {
  const readings: { label: string; level: string; raw: bigint }[] = []
  for (const { points } of chart.groups) {
    if (
      timestamp < points[0].observation.time.timestamp ||
      timestamp > points[points.length - 1].observation.time.timestamp
    )
      continue
    let lo = 0
    let hi = points.length - 1
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2)
      if (points[mid].observation.time.timestamp < timestamp) lo = mid + 1
      else hi = mid
    }
    const right = points[lo]
    const end = right.observation.time.timestamp
    if (end === timestamp) {
      readings.push({
        label: '实测',
        level: right.observation.level,
        raw: right.raw,
      })
    } else {
      const left = points[lo - 1]
      const start = left.observation.time.timestamp
      const raw =
        left.raw +
        ((right.raw - left.raw) * BigInt(timestamp - start)) /
          BigInt(end - start)
      readings.push({
        label: '段内拟合',
        level: String(integerCubeRoot(raw)),
        raw,
      })
    }
  }
  if (
    !readings.length &&
    chart.projected.length === 3 &&
    timestamp > chart.projected[0].timestamp &&
    timestamp <= chart.projected[2].timestamp
  ) {
    const result = projectForecast(rate, { kind: 'time', timestamp })
    if (result.estimatedPowerRaw && result.estimatedLevel)
      readings.push({
        label: '模型预测',
        level: result.estimatedLevel,
        raw: BigInt(result.estimatedPowerRaw),
      })
  }
  return readings
}

// Index only recorded and forecast anchors. An hourly candidate is evaluated
// on demand, even when a history spans years.
export function chartCursor(chart: Chart, rate: RateEstimate, hourly: boolean) {
  type Reading = { label: string; level: string; raw: bigint }
  const anchors = new Map<number, Reading[]>()
  function add(time: number, reading: Reading) {
    const group = anchors.get(time)
    if (group) group.push(reading)
    else anchors.set(time, [reading])
  }
  for (const group of chart.groups)
    for (const { observation, raw } of group.points)
      add(observation.time.timestamp, {
        label: '实测',
        level: observation.level,
        raw,
      })
  if (chart.projected.length === 3)
    for (const p of chart.projected.slice(1)) add(p.timestamp, p)
  const times = [...anchors.keys()].sort((a, b) => a - b)
  const first = times[0]
  const last = times.at(-1)!
  function pick(request: number, direction: -1 | 0 | 1 = 0) {
    const at = Math.max(first, Math.min(last, request))
    let lo = 0
    let hi = times.length - 1
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2)
      if (times[mid] < at) lo = mid + 1
      else hi = mid
    }
    const next = times[lo]
    const prev = next === at ? next : times[Math.max(0, lo - 1)]
    const anchor =
      direction === 1
        ? next
        : direction === -1
          ? prev
          : at - prev <= next - at
            ? prev
            : next
    if (hourly) {
      const round =
        direction === 1 ? Math.ceil : direction === -1 ? Math.floor : Math.round
      const tick = first + round((at - first) / hourMs) * hourMs
      if (Math.abs(tick - at) < Math.abs(anchor - at)) {
        const readings = hourlyReading(chart, rate, tick)
        if (readings.length) return { timestamp: tick, readings }
      }
    }
    return { timestamp: anchor, readings: anchors.get(anchor)! }
  }
  return { first, last, pick }
}
