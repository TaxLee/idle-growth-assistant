import { canCompare, segmentCycles } from '../domain/cycles'
import type { EnvironmentSegment } from '../domain/cycles'
import { historyAt } from '../domain/timeline'
import { compareTimed, versionAt } from '../domain/history'
import type { Observation, HistoryEvent } from '../domain/history'
import { powerFromLevel, powerUnits } from '../domain/power'

const dayMs = 86_400_000

/** Observed endpoint difference divided by actual elapsed time, rounded only for display. */
export function observedDailyRate(
  segment: EnvironmentSegment,
): string | undefined {
  const first = segment.observations[0]
  const last = segment.observations.at(-1)
  if (!first || !last || !canCompare(segment, first, last)) return undefined
  const change =
    powerFromLevel(BigInt(last.level)) - powerFromLevel(BigInt(first.level))
  const denominator =
    BigInt(last.time.timestamp - first.time.timestamp) * 10n ** 18n
  const billionths =
    (change * BigInt(dayMs) * 10n ** 9n + denominator / 2n) / denominator
  if (change > 0n && billionths === 0n) return '< 0.000000001'
  const fraction = (billionths % 10n ** 9n)
    .toString()
    .padStart(9, '0')
    .replace(/0+$/, '')
  return String(billionths / 10n ** 9n) + (fraction ? '.' + fraction : '')
}

export function summarizeHistory(
  observations: readonly Observation[],
  events: readonly HistoryEvent[],
  asOf: number,
  staleHours = 72,
  prepared?: ReturnType<typeof historyAt>,
) {
  const {
    known,
    context,
    grouping: { cycles, trends: segments, suggestions, observations: levels },
  } = historyAt(observations, events, asOf, undefined, prepared)
  const last = levels.at(-1)
  const current = cycles.at(-1)
  const activeSegments = segments.filter((s) => s.cycleId === current?.id)
  const recent = activeSegments.at(-1)
  const changed =
    recent !== undefined &&
    (JSON.stringify(context.eventIds) !== JSON.stringify(recent.eventIds) ||
      JSON.stringify(context.ambiguousEventIds) !==
        JSON.stringify(recent.ambiguousEventIds))
  const visibleVersions = <T extends Observation | HistoryEvent>(
    rows: readonly T[],
  ) => rows.flatMap((row) => versionAt(row, asOf) ?? [])
  const settlements = known
    .filter((e) => e.type === 'rebirth')
    .flatMap((e) =>
      e.actualSettledPowerRaw === undefined
        ? []
        : [BigInt(e.actualSettledPowerRaw)],
    )
  return {
    last,
    recentObservations: levels
      .slice(-3)
      .sort(
        (a, b) => b.time.timestamp - a.time.timestamp || compareTimed(a, b),
      ),
    current,
    cycles,
    segments,
    recent,
    context,
    changed,
    suggestions,
    count: levels.length,
    futureCount: segmentCycles(
      visibleVersions(observations).filter((o) => o.time.timestamp > asOf),
      visibleVersions(events).filter(
        (e) => e.time.precision !== 'date' && e.time.timestamp > asOf,
      ),
    ).observations.length,
    stale:
      last !== undefined && asOf - last.time.timestamp > staleHours * 3_600_000,
    rate: recent && !changed ? observedDailyRate(recent) : undefined,
    settled: settlements.length
      ? settlements.reduce((a, b) => a + b, 0n)
      : undefined,
    settlementCount: settlements.length,
  }
}

export interface ChartPoint {
  observation: Observation
  raw: bigint
  y: number
}

export function makeChart(
  segments: EnvironmentSegment[],
  forecast: ReturnType<
    typeof import('../forecast/horizons').chartForecast
  > = [],
) {
  const groups: { cycleId: string; points: ChartPoint[] }[] = []
  let max = forecast.reduce(
    (largest, p) => (p.raw > largest ? p.raw : largest),
    0n,
  )
  for (const segment of segments) {
    let group: (typeof groups)[number] | undefined
    for (const observation of segment.observations) {
      const previous = group?.points.at(-1)?.observation
      if (
        !group ||
        segment.uncertain ||
        previous?.time.timestamp === observation.time.timestamp
      ) {
        group = { cycleId: segment.cycleId, points: [] }
        groups.push(group)
      }
      const raw = powerFromLevel(BigInt(observation.level))
      if (raw > max) max = raw
      group.points.push({ observation, raw, y: 0 })
    }
  }
  // Keep the PRD's AA axis for late accounts. Use smaller units for early observations.
  let unit = ''
  let scale = 1n
  for (const [name, multiplier] of powerUnits) {
    if (multiplier > max || (unit === 'AA' && max < 10n ** 30n)) break
    unit = name
    scale = multiplier
  }
  const plottedValues = new Map<number, bigint>()
  let plottable = true
  function ordinate(raw: bigint) {
    const value = Number(raw / scale) + Number(raw % scale) / Number(scale)
    const previous = plottedValues.get(value)
    plottedValues.set(value, raw)
    if (
      !Number.isFinite(value) ||
      value > Number.MAX_SAFE_INTEGER ||
      (previous !== undefined && previous !== raw)
    )
      plottable = false
    return value
  }
  for (const group of groups)
    for (const point of group.points) point.y = ordinate(point.raw)
  const projected = forecast.map((p) => ({ ...p, y: ordinate(p.raw) }))
  return { groups, projected, scale, unit: unit || '原始神力', plottable }
}
