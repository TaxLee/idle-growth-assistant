import { measurementMismatch } from '../domain/calculatorMeasurement'
import { historyAt } from '../domain/timeline'
import type { Observation } from '../domain/history'
import { integerCubeRoot, powerFromLevel } from '../domain/power'
import { horizons } from './horizons'
import type { ForecastHistory } from './types'

function powerAt(points: Observation[], timestamp: number) {
  const upper = points.findIndex((row) => row.time.timestamp >= timestamp)
  if (upper === -1) return
  const end = points[upper]
  const high = powerFromLevel(BigInt(end.level))
  if (end.time.timestamp === timestamp) return high
  if (!upper) return
  const start = points[upper - 1]
  const low = powerFromLevel(BigInt(start.level))
  return (
    low +
    ((high - low) * BigInt(timestamp - start.time.timestamp)) /
      BigInt(end.time.timestamp - start.time.timestamp)
  )
}

/** Compare measured power at the same elapsed time in distinct, compatible rounds. */
export function nextCycleForecast(
  history: ForecastHistory,
  current: readonly string[],
  asOf: number,
) {
  const {
    context,
    grouping: { cycles, segments, suggestions },
  } = historyAt(history.observations, history.events, asOf)
  const declines = new Set(suggestions.map((s) => s.afterId))
  const curves: { start: number; points: Observation[] }[] = []
  for (const cycle of cycles) {
    const start = cycle.startTime
    if (
      start === undefined ||
      cycle.observations.some((o) => declines.has(o.id))
    )
      continue
    for (const segment of segments.filter((s) => s.cycleId === cycle.id)) {
      if (
        context.uncertain ||
        segment.uncertain ||
        JSON.stringify(segment.eventIds) !== JSON.stringify(context.eventIds)
      )
        continue
      const measured = segment.observations.filter(
        (o) => o.calculator && !measurementMismatch(o, start),
      )
      let run: Observation[] = []
      const finishRun = () => {
        if (
          new Set(
            run
              .filter((o) => o.time.timestamp > start)
              .map((o) => o.time.timestamp),
          ).size >= 2
        )
          curves.push({ start, points: run })
        run = []
      }
      const first = segment.observations[0]
      if (
        first.level === '1' &&
        first.time.timestamp === start &&
        !first.calculator
      )
        run.push(first)
      for (const row of measured) {
        if (
          row.calculator!.current.every(
            (v, i) =>
              /^\d+$/.test(current[i] ?? '') &&
              BigInt(v) === BigInt(current[i]),
          )
        )
          run.push(row)
        else finishRun()
      }
      finishRun()
    }
  }
  return horizons.map(([hours, label]) => {
    const byRound = new Map<number, bigint>()
    for (const { start, points } of curves) {
      const raw = powerAt(points, start + hours * 3_600_000)
      if (raw !== undefined) byRound.set(start, raw)
    }
    const powers = [...byRound.values()].sort((a, b) =>
      a < b ? -1 : Number(a > b),
    )
    const count = powers.length
    if (count < 2) return { label, count }
    const raw =
      (powers[Math.floor((count - 1) / 2)] + powers[Math.floor(count / 2)]) / 2n
    const level = integerCubeRoot(raw)
    return { label, count, level, power: powerFromLevel(level) }
  })
}
