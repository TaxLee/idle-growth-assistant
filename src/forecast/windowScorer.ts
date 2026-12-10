// Research only. Production forecasting does not import the selector.
import {
  versionAt,
  recordsBeforeDeletion,
  type HistoryEvent,
  type Observation,
} from '../domain/history'
import { timelineAt, historyAt, type HistoryTimeline } from '../domain/timeline'
import {
  evaluateModels,
  evaluationPolicy,
  type EvaluationRow,
} from './backtest'
import { latestAdjacentFit } from './legacy'
import { currentRoundRate } from './predict'
import { hourMs, recentFit } from './rates'
import {
  defaultForecastSettings,
  type ForecastHistory,
  type RateEstimate,
} from './types'

export const windowPolicy = {
  version: 'candidate_windows_v1',
  windows: [12, 24, 48, 'segment'],
  horizons: evaluationPolicy.horizonsHours,
  distanceLimits: [250000, 750000, 1000000],
  minimumRounds: 3,
  minimumAdvantage: 0.05,
} as const
export type WindowTask = { hours: number } | { distanceLevels: bigint }
type Origin = Pick<Observation, 'id' | 'sequence'>
type WindowId =
  'AUTO' | `${'adjacent' | 'recent'}-${(typeof windowPolicy.windows)[number]}`
type Row = EvaluationRow<WindowId>
type Fit = { mode: WindowId; estimate: RateEstimate }

export function windowGroup(task: WindowTask) {
  if ('hours' in task)
    return windowPolicy.horizons.some((h) => h === task.hours)
      ? `time-${task.hours}h`
      : undefined
  const limit = windowPolicy.distanceLimits.find(
    (v) => task.distanceLevels > 0n && task.distanceLevels <= BigInt(v),
  )
  return limit ? `eta-to-${limit}` : undefined
}
export function taskOf(row: Row): WindowTask {
  return row.horizon === 'ETA'
    ? { distanceLevels: BigInt(row.targetLevel!) - BigInt(row.originLevel) }
    : { hours: row.horizon }
}

function fits(timeline: HistoryTimeline): Fit[] {
  const auto = currentRoundRate(timeline)
  const candidates: Fit[] = [{ mode: 'AUTO', estimate: auto }]
  const trend = timeline.grouping.trends.at(-1)
  for (const window of windowPolicy.windows) {
    const start =
      window === 'segment'
        ? -Infinity
        : (auto.lastObservedAt ?? 0) - window * hourMs
    const segment = trend && {
      ...trend,
      observations: trend.observations.filter((o) => o.time.timestamp >= start),
    }
    for (const method of ['adjacent', 'recent'] as const) {
      const sample =
        auto.anchorUsable &&
        segment &&
        (method === 'adjacent'
          ? latestAdjacentFit(segment)
          : recentFit(segment, {
              ...defaultForecastSettings,
              windowHours:
                window === 'segment' ? Number.MAX_SAFE_INTEGER : window,
            }))
      const chosen =
        sample && sample.rateAaPerDay !== undefined ? sample : undefined
      candidates.push({
        mode: `${method}-${window}`,
        estimate: {
          ...auto,
          timed: undefined,
          intervalRate: undefined,
          modelId: chosen?.modelId,
          status: chosen ? (auto.stale ? 'stale' : 'ok') : 'insufficient_data',
          rateAaPerDay: chosen?.rateAaPerDay,
          observationIds: chosen?.observationIds ?? [],
          candidates: sample ? [sample] : [],
          sourceCycleIds: chosen?.cycleIds ?? [],
        },
      })
    }
  }
  return candidates
}

// Keep earlier versions attached when the visible version is itself an old revision.
// This lets each inner replay reconstruct what its own origin knew.
function visibleRows<T extends Observation | HistoryEvent>(
  visible: T[],
  originals: readonly T[],
  cutoff: number,
) {
  const byId = new Map(originals.map((r) => [r.id, r]))
  return visible.map((row) => {
    const source = byId.get(row.id)!
    if (source === row) return row
    return {
      ...row,
      revisions: source.revisions?.filter((r) => r.until <= cutoff),
    }
  })
}

export function roundMean(
  rows: readonly EvaluationRow<string>[],
  metric: 'errorLevel' | 'errorEtaHours' | 'errorPowerAa',
) {
  const rounds = new Map<string, { sum: number; count: number }>()
  for (const row of rows) {
    const value = row[metric]
    if (value === undefined || !row.cycleId) continue
    const r = rounds.get(row.cycleId) ?? { sum: 0, count: 0 }
    r.sum += value
    r.count++
    rounds.set(row.cycleId, r)
  }
  return rounds.size
    ? [...rounds.values()].reduce((s, r) => s + r.sum / r.count, 0) /
        rounds.size
    : null
}
function grades(
  history: ForecastHistory,
  visit?: (origin: Observation, candidates: Fit[]) => void,
) {
  return evaluateModels(
    history,
    (prefix, origin) => {
      const timeline = historyAt(
        prefix.observations,
        prefix.events,
        origin.time.timestamp,
        origin,
      )
      const candidates = fits(timeline)
      visit?.(origin, candidates)
      return candidates
    },
    'level-cube',
  )
}

function completedGrades(
  timeline: HistoryTimeline,
  deletions?: ForecastHistory['deletions'],
) {
  const declines = new Set(timeline.grouping.suggestions.map((s) => s.afterId))
  const completed = new Set(
    timeline.grouping.cycles
      .filter(
        (c) =>
          c.status === 'completed' &&
          c.startTime !== undefined &&
          !c.observations.some((r) => declines.has(r.id)),
      )
      .map((c) => c.id),
  )
  if (!completed.size) return []
  const history = {
    deletions: deletions?.filter(
      (d) => d.deletedAt !== undefined && d.deletedAt <= timeline.asOf,
    ),
    observations: visibleRows(
      timeline.obs,
      timeline.sourceObservations,
      timeline.asOf,
    ),
    events: visibleRows(timeline.known, timeline.sourceEvents, timeline.asOf),
  }
  return grades(history).filter(
    (row) => row.cycleId && completed.has(row.cycleId),
  )
}

function choose(
  training: Row[],
  candidates: Fit[],
  task: WindowTask,
  missingVersion: boolean,
) {
  const group = windowGroup(task)
  const timed = 'hours' in task
  const error = timed ? 'errorLevel' : 'errorEtaHours'
  const environmentKey = JSON.stringify(candidates[0].estimate.eventIds)
  const rows = training.filter(
    (r) =>
      !!group &&
      windowGroup(taskOf(r)) === group &&
      r.environmentKey === environmentKey,
  )
  const summaries = candidates.map(({ mode, estimate }) => {
    const all = rows.filter((r) => r.mode === mode)
    const scored = all.filter((r) => r[error] !== undefined)
    const fit = timed ? (estimate.timed ?? estimate) : estimate
    return {
      id: mode,
      origins: all.length,
      scored: scored.length,
      rounds: new Set(scored.map((r) => r.cycleId)).size,
      coverage: all.length ? scored.length / all.length : null,
      ownMae: roundMean(scored, error),
      available: !!fit.modelId,
      sampleIds: fit.observationIds,
      sample: fit.candidates.find((c) => c.modelId === fit.modelId),
      pairedOrigins: 0,
      pairedRounds: 0,
      pairedMae: null as number | null,
    }
  })
  const baseline = summaries[0]
  const eligible = summaries.filter(
    (s) =>
      s.id === 'AUTO' ||
      (s.available &&
        s.scored >= baseline.scored &&
        s.rounds >= windowPolicy.minimumRounds),
  )
  const counts = new Map<string, number>()
  const allowed = new Set(eligible.map((s) => s.id))
  for (const r of rows)
    if (allowed.has(r.mode) && r[error] !== undefined)
      counts.set(r.originId, (counts.get(r.originId) ?? 0) + 1)
  for (const s of eligible) {
    const common = rows.filter(
      (r) => r.mode === s.id && counts.get(r.originId) === eligible.length,
    )
    s.pairedOrigins = common.length
    s.pairedRounds = new Set(common.map((r) => r.cycleId)).size
    s.pairedMae = roundMean(common, error)
  }
  const ranked = eligible
    .filter((s) => s.pairedMae !== null)
    .sort((a, b) => a.pairedMae! - b.pairedMae!)
  let selected: WindowId = 'AUTO'
  let reason: string
  if (missingVersion) reason = '缺少可回放的旧版本'
  else if (!group) reason = '该跨度或目标距离尚未评估'
  else if (!baseline.scored) reason = '没有同组已完成的可评分随访'
  else if (baseline.pairedRounds < windowPolicy.minimumRounds)
    reason = '共同切点覆盖的完整轮不足'
  else if (eligible.length === 1) reason = '候选取样不足或覆盖低于自动策略'
  else if (ranked[0].id === 'AUTO') reason = '自动策略的共同切点误差最低或并列'
  else if (
    ranked[0].pairedMae! >=
    ranked[1].pairedMae! * (1 - windowPolicy.minimumAdvantage)
  )
    reason = '领先幅度未超过冻结门槛'
  else {
    selected = ranked[0].id
    reason = '覆盖达标且共同切点的轮等权误差最低'
  }
  return {
    group,
    unit: timed ? '级' : '小时',
    selected,
    reason,
    candidates: summaries,
  }
}

/** Replay a single decision including its evidence, with an optional source-order cutoff. */
export function scoreCandidateWindows(
  history: ForecastHistory,
  asOf: number,
  task: WindowTask,
  through?: Origin,
) {
  history = recordsBeforeDeletion(history, asOf)
  const timeline = historyAt(
    history.observations,
    history.events,
    asOf,
    through,
  )
  const missingVersion = [...history.observations, ...history.events].some(
    (r) => (r.firstKnownAt ?? 0) <= asOf && !versionAt(r, asOf),
  )
  return choose(
    missingVersion ? [] : completedGrades(timeline, history.deletions),
    fits(timeline),
    task,
    missingVersion,
  )
}

/** Grade each frozen decision against later same-segment follow-up visible at the study cutoff. */
export function replayWindowStudy(history: ForecastHistory, cutoff: number) {
  history = recordsBeforeDeletion(history, cutoff)
  const end = historyAt(history.observations, history.events, cutoff)
  const visible = {
    deletions: history.deletions,
    observations: visibleRows(end.obs, history.observations, cutoff),
    events: visibleRows(end.known, history.events, cutoff),
  }
  const incomplete = [...history.observations, ...history.events].some(
    (r) => (r.firstKnownAt ?? 0) <= cutoff && !versionAt(r, cutoff),
  )
  const edited =
    !!visible.deletions?.length ||
    [...visible.observations, ...visible.events].some(
      (row) => row.editedAt !== undefined || row.firstKnownAt !== undefined,
    )
  const decisions = new Map<string, { selected: WindowId; reason: string }>()
  let previousRound: string | undefined
  let training: Row[] = []
  const replay = grades(visible, (origin, candidates) => {
    const round = candidates[0].estimate.currentCycleId
    // Without revisions, completed rounds cannot gain further follow-up inside the active round.
    if (!incomplete && (edited || previousRound !== round)) {
      const original = timelineAt(visible, origin.time.timestamp, origin)
      training = completedGrades(original, visible.deletions)
      previousRound = round
    }
    const missing =
      incomplete ||
      (edited &&
        [...visible.observations, ...visible.events].some(
          (r) =>
            (r.firstKnownAt ?? 0) <= origin.time.timestamp &&
            !versionAt(r, origin.time.timestamp),
        ))
    const level = BigInt(
      candidates[0].estimate.lastObservedLevel ?? origin.level,
    )
    const step = BigInt(evaluationPolicy.etaLevelStep)
    const tasks: WindowTask[] = [
      ...windowPolicy.horizons.map((hours) => ({ hours })),
      { distanceLevels: step - (level % step) },
    ]
    for (const task of tasks) {
      const { selected, reason } = choose(training, candidates, task, missing)
      decisions.set(
        JSON.stringify([origin.id, 'hours' in task ? task.hours : 'ETA']),
        {
          selected,
          reason,
        },
      )
    }
  })
  // When even the outer snapshot lacks an old image, fits and labels from the remaining
  // rows cannot be verified. Count the visible origins, withholding numerical grades.
  const all = incomplete
    ? replay.map((row): Row => ({
        ...row,
        status: 'unreplayable_history',
        modelId: undefined,
        leftId: undefined,
        rightId: undefined,
        bracketHours: undefined,
        errorLevel: undefined,
        errorPowerAa: undefined,
        errorEtaHours: undefined,
      }))
    : replay
  const adaptive = all.flatMap((row) => {
    const decision = decisions.get(JSON.stringify([row.originId, row.horizon]))
    return decision?.selected === row.mode
      ? [{ ...row, reason: decision.reason }]
      : []
  })
  return { all, adaptive }
}
