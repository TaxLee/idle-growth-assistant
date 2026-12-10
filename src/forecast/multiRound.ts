import type { HistoryTimeline } from '../domain/timeline'
import type { Observation } from '../domain/history'
import { integerCubeRoot, powerFromLevel } from '../domain/power'
import { projectForecast } from './predict'
import { estimateRate, validInstant } from './estimate'
import { hourMs } from './rates'
import { tailPowerCurve } from './legacy'
import type { RateEstimate } from './types'

export interface RoundSample {
  id: string
  start: number
  end: number
  points: readonly Observation[]
}

/** Only completed reset-to-reset rounds in one exact recorded environment. */
export function historicalRounds(timeline: HistoryTimeline): RoundSample[] {
  const { grouping, context } = timeline
  if (context.uncertain || !context.eventIds.length) return []
  const byCycle = new Map(grouping.cycles.map((c) => [c.id, c]))
  return grouping.segments.flatMap((segment) => {
    const cycle = byCycle.get(segment.cycleId)!
    if (
      cycle.startTime === undefined ||
      cycle.endTime === undefined ||
      cycle.endTime <= cycle.startTime ||
      segment.uncertain ||
      segment.observations.length !== cycle.observations.length ||
      segment.eventIds.length !== context.eventIds.length ||
      segment.eventIds.some((id, i) => id !== context.eventIds[i])
    )
      return []
    return [
      {
        id: cycle.id,
        start: cycle.startTime,
        end: cycle.endTime,
        points: segment.observations,
      },
    ]
  })
}

export interface RoundEvidence {
  start: number
  left: Observation
  right: Observation
}

/** Exact raw-power interpolation between two observations bracketing the instant. */
export function bracketedPower(
  left: Observation,
  right: Observation,
  at: number,
) {
  const low = powerFromLevel(BigInt(left.level)),
    high = powerFromLevel(BigInt(right.level))
  return right === left
    ? low
    : low +
        ((high - low) * BigInt(at - left.time.timestamp)) /
          BigInt(right.time.timestamp - left.time.timestamp)
}

/** Interpolate in measured power only where at least two completed rounds bracket this age. */
export function replayRound(samples: readonly RoundSample[], ageMs: number) {
  const evidence: RoundEvidence[] = []
  const powers: bigint[] = []
  for (const sample of samples) {
    const at = sample.start + ageMs
    const left = sample.points.findLast((p) => p.time.timestamp <= at)
    if (!left) continue
    const right =
      left.time.timestamp === at
        ? left
        : sample.points.find((p) => p.time.timestamp > at)
    if (!right) continue
    powers.push(bracketedPower(left, right, at))
    evidence.push({ start: sample.start, left, right })
  }
  if (powers.length < 2) return { evidence }
  powers.sort((a, b) => (a < b ? -1 : Number(a > b)))
  const median =
    (powers[Math.floor((powers.length - 1) / 2)] +
      powers[Math.floor(powers.length / 2)]) /
    2n
  return { level: integerCubeRoot(median), evidence }
}

type Schedule =
  | {
      kind: 'fixed'
      firstWaitHours: number
      roundHours: number
      overheadHours: number
    }
  | { kind: 'historical' }
  | { kind: 'auto'; targetLevel?: bigint }
export type FutureGrowth =
  | { kind: 'auto' }
  | { kind: 'historical' }
  | { kind: 'current_rate' }
  | { kind: 'manual'; rateAaPerDay: number }
export interface RoundPlan {
  horizonHours: number
  extendDefaultHorizon?: boolean
  schedule: Schedule
  growth: FutureGrowth
}

interface RoundRow {
  round: number // zero is the observed round
  at: number
  activeMs: number // from anchor for the current round, otherwise after the planned pause
  phase: 'before-reset' | 'horizon' | 'pause' | 'reset'
  level?: bigint
  power?: bigint
  basis: 'current' | 'historical' | 'manual' | 'current_rate' | 'reset'
  evidence?: RoundEvidence[]
  reason?: string
}

function hours(value: number, positive = false) {
  const ms = Math.round(value * hourMs)
  if (
    !Number.isFinite(value) ||
    value < 0 ||
    !Number.isSafeInteger(ms) ||
    (positive && ms === 0)
  )
    throw new RangeError('请核对时长，后续每轮的成长时长须大于零。')
  return ms
}

function medianMs(durations: number[]) {
  durations.sort((a, b) => a - b)
  const left = durations[Math.floor((durations.length - 1) / 2)]
  return (
    left + Math.floor((durations[Math.floor(durations.length / 2)] - left) / 2)
  )
}

export function projectRounds(
  timeline: HistoryTimeline,
  estimate: RateEstimate,
  plan: RoundPlan,
) {
  const rows: RoundRow[] = []
  const samples = historicalRounds(timeline)
  let remainingSamples = 0
  const anchor = estimate.lastObservedAt
  const cycle = timeline.grouping.cycles.at(-1)
  try {
    if (
      !estimate.anchorUsable ||
      anchor === undefined ||
      !cycle ||
      estimate.asOf !== timeline.asOf ||
      estimate.lastObservationId !== cycle.observations.at(-1)?.id
    )
      throw new Error(estimate.warnings.at(-1) ?? '需要当前环境的等级记录。')
    let horizon = hours(plan.horizonHours)
    if (!validInstant(anchor + horizon))
      throw new RangeError('推演终点超出可表示的日期范围。')
    let wait: number,
      duration: number,
      pause = 0
    let scheduleBasis: string
    if (plan.schedule.kind === 'fixed') {
      wait = hours(plan.schedule.firstWaitHours)
      duration = hours(plan.schedule.roundHours, true)
      pause = hours(plan.schedule.overheadHours)
      scheduleBasis = '自填日程'
    } else {
      const declines = new Set(
        timeline.grouping.suggestions.map((s) => s.afterId),
      )
      const age =
        cycle.startTime === undefined ||
        cycle.observations.some((p) => declines.has(p.id))
          ? undefined
          : anchor - cycle.startTime
      const durations = samples.map((s) => s.end - s.start)
      const longer = durations.filter((d) => age !== undefined && d > age)
      remainingSamples = longer.length
      if (
        plan.schedule.kind === 'historical' &&
        (age === undefined || longer.length < 2)
      ) {
        if (!timeline.context.eventIds.length)
          throw Error('尚无已记录的环境，无法核对历史轮长。可改用自动日程。')
        if (age === undefined)
          throw Error('本轮缺少可确认的转生起点，可改用自动日程。')
        throw Error(
          `比本轮已过时长更长的完整历史轮仅 ${longer.length} 轮，至少需要两轮。可改用自动日程。`,
        )
      }
      duration = durations.length >= 2 ? medianMs(durations) : 24 * hourMs
      wait = longer.length >= 2 ? medianMs(longer) - age! : 12 * hourMs
      scheduleBasis = longer.length >= 2 ? '历史轮长估算' : '首等 12 小时情景'
      if (
        plan.schedule.kind === 'auto' &&
        plan.schedule.targetLevel !== undefined
      ) {
        const eta = projectForecast(estimate.timed ?? estimate, {
          kind: 'level',
          level: String(plan.schedule.targetLevel),
        })
        if (eta.estimatedAt !== undefined) {
          wait = eta.estimatedAt - anchor
          scheduleBasis = '按目标等级首转'
        }
      }
    }
    if (plan.extendDefaultHorizon && plan.schedule.kind === 'auto') {
      // Show at least one full later round when the inferred timings fit within one year.
      const span = wait + Math.ceil(1.5 * duration)
      horizon = Math.min(
        366 * 24 * hourMs,
        Math.max(horizon, span),
        wait + 99 * duration,
      )
      if (!validInstant(anchor + horizon))
        throw Error('推演终点超出可表示的日期范围。')
    }
    if (
      plan.growth.kind === 'manual' &&
      (!Number.isFinite(plan.growth.rateAaPerDay) ||
        plan.growth.rateAaPerDay < 0)
    )
      throw new Error('请填写非负的后续各轮假设速率（AA/天）。')
    // Later rounds use the frozen reference rate studied in the same-age replay.
    const carried =
      plan.growth.kind === 'current_rate' || plan.growth.kind === 'auto'
        ? estimate.mode === 'AUTO' || estimate.mode === 'AUTO_BASELINE'
          ? estimate
          : estimateRate(
              { observations: timeline.obs, events: timeline.known },
              timeline.asOf,
              {
                ...estimate.settings,
                mode: 'AUTO_BASELINE',
                through: timeline.through,
              },
              timeline,
            )
        : undefined
    const carriedRate = carried?.sourceCycleIds.includes(cycle.id)
      ? carried.rateAaPerDay
      : undefined
    const futureRate =
      plan.growth.kind === 'manual' ? plan.growth.rateAaPerDay : carriedRate
    const futureCurve =
      futureRate === undefined ? undefined : tailPowerCurve(futureRate, 0)
    const period = duration + pause
    if (!Number.isSafeInteger(period))
      throw new Error('每轮总时长超出数值范围。')
    const resets =
      wait > horizon ? 0 : 1 + Math.floor((horizon - wait) / period)
    if (resets > 100)
      throw new Error('本次日程超过 100 次转生，请缩短推演时长或延长每轮时间。')

    function add(row: RoundRow) {
      if (row.level !== undefined) row.power = powerFromLevel(row.level)
      rows.push(row)
    }
    const byAge = new Map<number, ReturnType<typeof replayRound>>()
    function historical(row: RoundRow) {
      let result = byAge.get(row.activeMs)
      if (!result) {
        result = replayRound(samples, row.activeMs)
        byAge.set(row.activeMs, result)
      }
      if (
        result.level === undefined &&
        plan.growth.kind === 'auto' &&
        futureCurve &&
        row.round > 0
      ) {
        add({
          ...row,
          basis: 'current_rate',
          level: integerCubeRoot(1n + futureCurve.gainRaw(row.activeMs)),
        })
        return
      }
      add({
        ...row,
        basis: 'historical',
        ...result,
        reason:
          result.level === undefined
            ? `此轮龄只有 ${result.evidence.length} 轮实测覆盖，至少需要两轮。`
            : undefined,
      })
    }
    const first = Math.min(wait, horizon)
    const projected = projectForecast(estimate, {
      kind: 'hours',
      hours: first / hourMs,
    })
    const current: RoundRow = {
      round: 0,
      at: anchor + first,
      activeMs: first,
      phase: resets ? 'before-reset' : 'horizon',
      basis: 'current',
    }
    if (projected.estimatedLevel !== undefined)
      add({ ...current, level: BigInt(projected.estimatedLevel) })
    else if (
      (plan.growth.kind === 'historical' || plan.growth.kind === 'auto') &&
      anchor === cycle.startTime &&
      estimate.lastObservedLevel === '1'
    )
      historical(current)
    else
      add({
        ...current,
        reason: projected.warnings.at(-1) ?? '本轮速率样本不足。',
      })

    // Each reset starts level 1 at that instant. The last, unfinished round remains open.
    for (let round = 1; round <= resets; round++) {
      const resetAt = wait + (round - 1) * period
      const elapsed = Math.min(horizon - resetAt, period)
      const activeMs = Math.max(0, elapsed - pause)
      const phase =
        round < resets
          ? 'before-reset'
          : elapsed === 0
            ? 'reset'
            : activeMs === 0
              ? 'pause'
              : 'horizon'
      const row: RoundRow = {
        round,
        at: anchor + (resetAt + elapsed),
        activeMs,
        phase,
        basis: 'reset',
      }
      if (activeMs === 0) add({ ...row, level: 1n })
      else if (plan.growth.kind !== 'historical' && plan.growth.kind !== 'auto')
        add({
          ...row,
          basis: plan.growth.kind,
          level: futureCurve
            ? integerCubeRoot(1n + futureCurve.gainRaw(activeMs))
            : undefined,
          reason: futureCurve
            ? undefined
            : '当前轮缺少可沿用的实测速率，请补记等级或选择自填速率。',
        })
      else historical(row)
    }
    return {
      rows,
      resets,
      samples,
      remainingSamples,
      scheduleBasis,
      horizon,
      wait,
      duration,
      carriedRate,
      carriedModel: carriedRate === undefined ? undefined : carried?.modelId,
    }
  } catch (e) {
    return {
      rows: [] as RoundRow[],
      resets: 0,
      samples,
      remainingSamples,
      error: e instanceof Error ? e.message : '推演输入无效。',
    }
  }
}

/** Compare potential at every reset, including a single terminal reset on each path. */
export function compareRoundPower(rows: RoundRow[], retainedLevel?: string) {
  if (!rows.length || retainedLevel === undefined) return
  let scheduled = 0n
  for (const row of rows) {
    if (row.phase === 'reset' || row.phase === 'pause') continue
    if (row.power === undefined) return
    scheduled += row.power
  }
  const retained = powerFromLevel(BigInt(retainedLevel))
  return { scheduled, retained, difference: scheduled - retained }
}

export function roundFundingProgress(rows: RoundRow[], needed: bigint) {
  if (needed === 0n) return { ready: true as const }
  let total = 0n
  for (const row of rows) {
    if (row.phase === 'reset' || row.phase === 'pause') continue
    if (row.power === undefined) return
    total += row.power
    if (total >= needed) return { row }
  }
  return { shortfall: needed - total }
}
