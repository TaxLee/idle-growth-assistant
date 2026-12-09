import type { Cycle, EnvironmentSegment } from '../domain/cycles'
import type { Observation } from '../domain/history'
import { powerFromLevel } from '../domain/power'
import type { ForecastSettings, ModelId, RateCandidate } from './types'

export const hourMs = 3_600_000
export const dayMs = hourMs * 24
export const aaRaw = 10n ** 18n

export function candidate(modelId: ModelId, reason: string): RateCandidate {
  return {
    modelId,
    reason,
    observationIds: [],
    cycleIds: [],
    eventIds: [],
    pairCount: 0,
    excludedPairCount: 0,
  }
}

function addEvidence(
  result: RateCandidate,
  segment: EnvironmentSegment,
  rows: Observation[],
) {
  result.observationIds = rows.map((row) => row.id)
  result.cycleIds = [segment.cycleId]
  result.eventIds = [...segment.eventIds]
  result.startAt = rows[0].time.timestamp
  result.endAt = rows.at(-1)!.time.timestamp
}

function rate(deltaRaw: bigint, elapsedMs: number) {
  return (Number(deltaRaw) / Number(aaRaw)) * (dayMs / elapsedMs)
}

function positive(value: number) {
  return Number.isFinite(value) && value > 0
}

export function segmentAverage(
  segment: EnvironmentSegment,
  minSpanHours: number,
  rows = segment.observations,
) {
  const fit = candidate(
    'segment_average_v1',
    '同一环境段至少需要两个不同时刻的观测。',
  )
  const first = rows[0],
    last = rows.at(-1)
  if (segment.uncertain || !first || !last || rows.length < 2) return fit
  if (BigInt(last.level) > BigInt(Number.MAX_SAFE_INTEGER)) {
    fit.reason = '样本等级超出模型能稳定分辨整数等级的数值范围。'
    return fit
  }
  const dt = last.time.timestamp - first.time.timestamp
  if (dt <= 0 || dt < minSpanHours * hourMs) {
    fit.reason = `首末观测跨度需要达到 ${minSpanHours} 小时且大于零。`
    fit.excludedPairCount = 1
    return fit
  }
  const slope = rate(
    powerFromLevel(BigInt(last.level)) - powerFromLevel(BigInt(first.level)),
    dt,
  )
  if (!positive(slope)) {
    fit.excludedPairCount = 1
    fit.reason =
      slope === 0
        ? '首末速率为零，无法计算变化百分比。'
        : '首末观测未形成可计算的正增长速率。'
    return fit
  }
  fit.rateAaPerDay = slope
  fit.pairCount = 1
  fit.reason = '取同一连续观测段首末两点的理论神力差，除以实际经过天数。'
  addEvidence(fit, segment, [first, last])
  return fit
}

export function recentFit(
  segment: EnvironmentSegment,
  settings: ForecastSettings,
) {
  const fit = candidate(
    'recent_theil_sen_v1',
    `最近 ${settings.windowHours} 小时需要至少三个观测时刻，跨度达到 ${settings.minSpanHours} 小时。`,
  )
  const end = segment.observations.at(-1)?.time.timestamp
  if (segment.uncertain || end === undefined) return fit
  const rows = segment.observations.filter(
    (row) => row.time.timestamp >= end - settings.windowHours * hourMs,
  )
  if (
    rows.length < 3 ||
    end - rows[0].time.timestamp < settings.minSpanHours * hourMs
  )
    return fit
  if (rows.length > 1000) {
    fit.reason = '参考时段内超过 1000 条记录，请缩短时段后再试。'
    return fit
  }
  const powers = rows.map((row) => powerFromLevel(BigInt(row.level)))
  const slopes: number[] = []
  const used = new Set<Observation>()
  for (let j = 1; j < rows.length; j++) {
    for (let i = 0; i < j; i++) {
      const dt = rows[j].time.timestamp - rows[i].time.timestamp
      if (dt <= settings.minPairMinutes * 60000) {
        fit.excludedPairCount++
        continue
      }
      const slope = rate(powers[j] - powers[i], dt)
      if (!Number.isFinite(slope) || slope < 0) {
        fit.reason = '窗口含有异常或超出模型数值范围的斜率。'
        return fit
      }
      // Flat pairs belong in the median. Dropping them would bias a stalled series upward.
      slopes.push(slope)
      used.add(rows[i])
      used.add(rows[j])
    }
  }
  fit.pairCount = slopes.length
  if (new Set(Array.from(used, (row) => row.time.timestamp)).size < 3) {
    fit.reason = `排除同刻或相隔不超过 ${settings.minPairMinutes} 分钟的点对后，参与拟合的观测时刻不足三个。`
    return fit
  }
  slopes.sort((a, b) => a - b)
  const mid = Math.floor(slopes.length / 2)
  const median =
    slopes.length % 2
      ? slopes[mid]
      : slopes[mid - 1] + (slopes[mid] - slopes[mid - 1]) / 2
  if (!positive(median)) {
    fit.reason =
      median === 0
        ? '近期速率为零，无法计算变化百分比。'
        : '近期点对的斜率中位数未形成正增长。'
    return fit
  }
  fit.rateAaPerDay = median
  fit.reason = '取近期有效点对的理论神力增长斜率中位数（Theil–Sen）。'
  addEvidence(
    fit,
    segment,
    rows.filter((row) => used.has(row)),
  )
  return fit
}

export function compatible(a: EnvironmentSegment, b: EnvironmentSegment) {
  return (
    !a.uncertain &&
    !b.uncertain &&
    !!a.state.realmName &&
    !!a.state.talentTier &&
    a.eventIds.length === b.eventIds.length &&
    a.eventIds.every((id, i) => b.eventIds[i] === id)
  )
}

export function historicalFit(
  active: EnvironmentSegment,
  segments: EnvironmentSegment[],
  cycles: Cycle[],
  minSpanHours: number,
  declines: Set<string>,
) {
  const unavailable = candidate(
    'historical_same_context_v1',
    '需要已确认结束的历史周期，以及一致的秘境、异能和强化等变更记录。',
  )
  const level = BigInt(active.observations.at(-1)!.level)
  const completed = new Map(
    cycles.filter((c) => c.status === 'completed').map((c) => [c.id, c]),
  )
  for (const segment of [...segments].reverse()) {
    const cycle = completed.get(segment.cycleId)
    if (
      !cycle ||
      !compatible(active, segment) ||
      cycle.observations.some((row) => declines.has(row.id))
    )
      continue
    // Prefer the nearest observed bracket around the anchor level if it spans enough time.
    const rows = segment.observations
    const upper = rows.findIndex(
      (row, i) =>
        i > 0 &&
        BigInt(rows[i - 1].level) <= level &&
        level <= BigInt(row.level),
    )
    let fit =
      upper > 0
        ? segmentAverage(
            segment,
            minSpanHours,
            rows.slice(upper - 1, upper + 1),
          )
        : undefined
    const local = fit?.rateAaPerDay !== undefined
    if (!local) fit = segmentAverage(segment, minSpanHours)
    if (fit?.rateAaPerDay !== undefined)
      return {
        ...fit,
        modelId: 'historical_same_context_v1' as const,
        eventIds: cycle.endEventId
          ? [...fit.eventIds, cycle.endEventId]
          : fit.eventIds,
        reason: local
          ? '参考了最近一轮相同条件下、等级分别位于预测起点前后的两条记录。'
          : '上一轮没有两条记录刚好覆盖起点等级，改用那一段的平均速度。',
      }
  }
  return unavailable
}
