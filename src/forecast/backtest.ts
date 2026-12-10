import { recordsBeforeDeletion, versionAt } from '../domain/history'
import { segmentCycles, type EnvironmentSegment } from '../domain/cycles'
import {
  compareTimed,
  type Observation,
  type HistoryEvent,
} from '../domain/history'
import { dateBounds, localDate } from '../domain/historyTime'
import { integerCubeRoot, powerFromLevel } from '../domain/power'
import { estimateRate, projectForecast } from './predict'
import type { ForecastHistory, ForecastMode, RateEstimate } from './types'

const hour = 3_600_000
export const evaluationPolicy = {
  horizonsHours: [12, 24, 48],
  maxBracketHours: 24,
  etaLevelStep: '1000000',
  modes: [
    'AUTO',
    'AUTO_BASELINE',
    'LATEST_ADJACENT',
    'UNIMODAL_TAIL',
    'RECENT',
    'SEGMENT_AVG',
    'HISTORICAL',
  ] as const,
}

type Mode = Exclude<ForecastMode, 'MANUAL_SCENARIO'>
type Reason =
  | 'conditions_changed'
  | 'no_followup'
  | 'wide_bracket'
  | 'unreplayable_origin'
  | 'unreplayable_history'
  | 'numeric_range'
  | 'no_prediction'
interface Label {
  kind: 'exact' | 'interpolated'
  raw: bigint
  timestamp: number
  left: Observation
  right: Observation
}
type Outcome = Reason | Label

function raw(point: Observation) {
  return powerFromLevel(BigInt(point.level))
}

function exact(point: Observation): Label {
  return {
    kind: 'exact',
    raw: raw(point),
    timestamp: point.time.timestamp,
    left: point,
    right: point,
  }
}

/** Future records are used only to grade a frozen origin. */
function timeLabel(points: Observation[], at: number): Outcome {
  const left = points.findLast((p) => p.time.timestamp <= at)
  if (left?.time.timestamp === at) return exact(left)
  const right = points.find((p) => p.time.timestamp > at)
  if (!left || !right) return 'no_followup'
  const span = right.time.timestamp - left.time.timestamp
  if (span > evaluationPolicy.maxBracketHours * hour) return 'wide_bracket'
  const interpolated =
    raw(left) +
    ((raw(right) - raw(left)) * BigInt(at - left.time.timestamp)) / BigInt(span)
  return { kind: 'interpolated', raw: interpolated, timestamp: at, left, right }
}

function crossingLabel(
  origin: Observation,
  segment: EnvironmentSegment,
  target: bigint,
  hasLaterBoundary: boolean,
): Outcome {
  if (segment.uncertain) return 'conditions_changed'
  const points = segment.observations.filter(
    (p) => compareTimed(p, origin) >= 0,
  )
  const index = points.findIndex((p) => raw(p) >= target)
  if (index < 1) return hasLaterBoundary ? 'conditions_changed' : 'no_followup'
  const right = points[index]
  const left = points[index - 1]
  const span = right.time.timestamp - left.time.timestamp
  if (span <= 0 || span > evaluationPolicy.maxBracketHours * hour)
    return 'wide_bracket'
  const timestamp =
    left.time.timestamp +
    Number((BigInt(span) * (target - raw(left))) / (raw(right) - raw(left)))
  return { kind: 'interpolated', raw: target, timestamp, left, right }
}

function intervenes(event: HistoryEvent, origin: Observation, target: number) {
  if (event.time.precision === 'date') {
    const bounds = dateBounds(event.time.date, event.time.timeZone)
    return bounds.end > origin.time.timestamp && bounds.start <= target
  }
  return (
    event.time.timestamp <= target &&
    compareTimed({ ...event, time: event.time }, origin) > 0
  )
}

export interface EvaluationRow<M extends string = Mode> {
  cycleId?: string
  environmentKey: string
  originId: string
  originAt: number
  originLevel: string
  levelBand: string
  mode: M
  modelId?: string
  horizon: number | 'ETA'
  status: Reason | Label['kind']
  targetLevel?: string
  bracketHours?: number
  leftId?: string
  rightId?: string
  errorLevel?: number
  errorPowerAa?: number
  errorEtaHours?: number
}

// A correction can move an old observation to a different minute or co-timed slot.
// Retain its historical cutoff if that version is available.
function recordedPosition<T extends HistoryEvent | Observation>(row: T): T {
  for (const version of row.revisions ?? []) {
    const old = version.row
    if (old.time.precision === 'date') continue
    if (versionAt(row, old.time.timestamp) === old) return old as T
  }
  return row
}

export function runBacktest(
  history: ForecastHistory,
  modes: readonly Mode[] = evaluationPolicy.modes,
) {
  return evaluateModels(history, (prefix, origin) =>
    modes.map((mode) => ({
      mode,
      estimate: estimateRate(prefix, origin.time.timestamp, {
        mode,
        through: origin,
      }),
    })),
  )
}

/** All models at an origin receive the same historical prefix. Labels are used only after fitting. */
export function evaluateModels<M extends string>(
  history: ForecastHistory,
  fit: (
    prefix: ForecastHistory,
    origin: Observation,
  ) => readonly { mode: M; estimate: RateEstimate }[],
  powerMetric: 'continuous' | 'level-cube' = 'continuous',
) {
  const { observations, trends: segments } = segmentCycles(
    history.observations,
    history.events,
  )
  const environmentChanges = history.events.filter(
    (event) => event.type !== 'rebirth',
  )
  // Full-history segments are for scoring. Each estimate gets only original records visible at its origin.
  const segmentOf = new Map(
    segments.flatMap((s) => s.observations.map((p) => [p.id, s] as const)),
  )
  const revised = [...history.observations, ...history.events].some(
    (row) => row.revisions?.length,
  )
  const origins = revised
    ? segmentCycles(
        history.observations.map(recordedPosition),
        history.events.map(recordedPosition),
      ).observations
    : observations
  const rows: EvaluationRow<M>[] = []
  for (const origin of origins) {
    const start = origin.time.timestamp
    const segment = segmentOf.get(origin.id)
    // Reconstruct each row before applying the historical time/sequence cutoff.
    // Legacy edits without a prior image must never fabricate a usable prefix.
    const atOrigin = (row: Observation) => compareTimed(row, origin) <= 0
    const atEvent = (row: HistoryEvent) =>
      row.time.precision === 'date'
        ? row.time.date <= localDate(start, row.time.timeZone)
        : compareTimed({ ...row, time: row.time }, origin) <= 0
    let revisedPrefix = false
    function replay<T extends Observation | HistoryEvent>(
      rows: readonly T[],
      visible: (r: T) => boolean,
    ) {
      return rows.flatMap((row) => {
        const prior = versionAt(row, start)
        if (!prior) {
          // A legacy edit can move a former prefix row beyond this cutoff.
          // Without its prior timestamp even membership in the prefix is unknown.
          if (row.firstKnownAt === undefined || row.firstKnownAt <= start)
            revisedPrefix = true
          return []
        }
        return visible(prior) ? [prior] : []
      })
    }
    const available = recordsBeforeDeletion(history, start)
    const prefix = {
      observations: replay(available.observations, atOrigin),
      events: replay(available.events, atEvent),
    }
    const historicalOrigin = prefix.observations.find((o) => o.id === origin.id)
    const level = BigInt(historicalOrigin?.level ?? origin.level)
    const step = BigInt(evaluationPolicy.etaLevelStep)
    const targetLevel = (level / step + 1n) * step
    const hasLaterBoundary =
      segment !== segments.at(-1) ||
      environmentChanges.some((e) => intervenes(e, origin, Infinity))
    const crossing = segment
      ? crossingLabel(
          origin,
          segment,
          powerFromLevel(targetLevel),
          hasLaterBoundary,
        )
      : 'conditions_changed'
    const labels = evaluationPolicy.horizonsHours.map((horizon) => {
      const end = start + horizon * hour
      const last = observations.findLast((p) => p.time.timestamp <= end)
      const changed =
        !segment ||
        !last ||
        segment.uncertain ||
        segmentOf.get(last.id) !== segment ||
        environmentChanges.some((e) => intervenes(e, origin, end))
      return {
        horizon,
        label: changed
          ? ('conditions_changed' as const)
          : timeLabel(segment.observations, end),
      }
    })
    for (const { mode, estimate } of fit(prefix, origin)) {
      const base = {
        cycleId: estimate.currentCycleId,
        environmentKey: JSON.stringify(estimate.eventIds),
        originId: origin.id,
        originAt: start,
        originLevel: String(level),
        mode,
        modelId: estimate.modelId,
        levelBand:
          level < step
            ? '<1M'
            : level < 5n * step
              ? '1–5M'
              : level < 10n * step
                ? '5–10M'
                : '≥10M',
      }
      if (
        estimate.lastObservationId !== origin.id ||
        estimate.lastObservedAt !== start ||
        revisedPrefix
      ) {
        for (const horizon of [
          ...evaluationPolicy.horizonsHours,
          'ETA' as const,
        ])
          rows.push({
            ...base,
            horizon,
            modelId: undefined,
            status:
              estimate.lastObservationId !== origin.id ||
              estimate.lastObservedAt !== start
                ? 'unreplayable_origin'
                : 'unreplayable_history',
            targetLevel: horizon === 'ETA' ? String(targetLevel) : undefined,
          })
        continue
      }
      for (const { horizon, label } of labels) {
        const projected = projectForecast(estimate, {
          kind: 'hours',
          hours: horizon,
        })
        const row: EvaluationRow<M> = {
          ...base,
          modelId: projected.modelId,
          horizon,
          status: typeof label === 'string' ? label : 'no_prediction',
        }
        if (
          typeof label !== 'string' &&
          projected.estimatedLevel !== undefined &&
          projected.estimatedPowerRaw !== undefined
        ) {
          const errorLevel = Math.abs(
            Number(
              BigInt(projected.estimatedLevel) - integerCubeRoot(label.raw),
            ),
          )
          const delta =
            powerMetric === 'level-cube'
              ? BigInt(projected.levelPowerRaw!) -
                powerFromLevel(integerCubeRoot(label.raw))
              : BigInt(projected.estimatedPowerRaw) - label.raw
          const scale = 10n ** 18n
          const errorPowerAa = Math.abs(
            Number(delta / scale) + Number(delta % scale) / 1e18,
          )
          if (Number.isFinite(errorLevel) && Number.isFinite(errorPowerAa)) {
            Object.assign(row, { status: label.kind, errorLevel, errorPowerAa })
            addBracket(row, label)
          } else row.status = 'numeric_range'
        }
        rows.push(row)
      }
      const eta = projectForecast(estimate, {
        kind: 'level',
        level: targetLevel.toString(),
      })
      const row: EvaluationRow<M> = {
        ...base,
        horizon: 'ETA',
        targetLevel: targetLevel.toString(),
        status: typeof crossing === 'string' ? crossing : 'no_prediction',
      }
      if (typeof crossing !== 'string' && eta.etaHours !== undefined) {
        row.status = crossing.kind
        row.errorEtaHours = Math.abs(
          eta.etaHours - (crossing.timestamp - start) / hour,
        )
        addBracket(row, crossing)
      }
      rows.push(row)
    }
  }
  return rows
}

function addBracket(row: EvaluationRow<string>, label: Label) {
  row.leftId = label.left.id
  row.rightId = label.right.id
  row.bracketHours =
    (label.right.time.timestamp - label.left.time.timestamp) / hour
}

export function summarizeEvaluations(rows: EvaluationRow<string>[]) {
  const reasons: Record<string, number> = {}
  for (const row of rows) reasons[row.status] = (reasons[row.status] ?? 0) + 1
  const scored = (reasons.exact ?? 0) + (reasons.interpolated ?? 0)
  function average(key: 'errorLevel' | 'errorPowerAa' | 'errorEtaHours') {
    const values = rows.flatMap((r) => (r[key] === undefined ? [] : [r[key]]))
    return values.length
      ? values.reduce((mean, value, i) => mean + (value - mean) / (i + 1), 0)
      : null
  }
  return {
    candidates: rows.length,
    scored,
    coverage: rows.length ? scored / rows.length : null,
    reasons,
    maeLevel: average('errorLevel'),
    maePowerAa: average('errorPowerAa'),
    maeEtaHours: average('errorEtaHours'),
  }
}
