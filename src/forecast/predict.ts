import {
  integerCubeRoot,
  maxLevelDigits,
  parseLevel,
  powerFromLevel,
} from '../domain/power'
import { estimateRate, validInstant } from './estimate'
import type { HistoryTimeline } from '../domain/timeline'
import { fraction } from './decimal'
import { tailPowerCurve } from './legacy'
import { aaRaw, dayMs, hourMs } from './rates'
import type {
  ForecastHistory,
  ForecastOptions,
  ForecastQuery,
  ForecastResult,
  RateEstimate,
} from './types'

/** Ordinary current-round forecasts always use the production policy and its defaults. */
export function currentRoundRate(timeline: HistoryTimeline) {
  return estimateRate(
    {
      observations: timeline.sourceObservations,
      events: timeline.sourceEvents,
    },
    timeline.asOf,
    { through: timeline.through },
    timeline,
  )
}

export { estimateRate }
export * from './types'

function powerAa(raw: bigint) {
  const decimals = (raw % aaRaw).toString().padStart(18, '0').replace(/0+$/, '')
  return (raw / aaRaw).toString() + (decimals ? '.' + decimals : '')
}

function target(query: Extract<ForecastQuery, { kind: 'level' | 'power' }>) {
  if (query.kind === 'level') {
    const level = parseLevel(query.level)
    return { level, raw: powerFromLevel(level) }
  }
  if (
    !/^\d+$/.test(query.powerRaw) ||
    query.powerRaw.length > maxLevelDigits * 3
  )
    throw new Error('目标原始神力须为非负整数。')
  const raw = BigInt(query.powerRaw)
  if (raw === 0n) return { level: 1n, raw }
  const floor = integerCubeRoot(raw)
  return { level: floor ** 3n < raw ? floor + 1n : floor, raw }
}

function setRisk(result: ForecastResult, level: bigint, hours: number) {
  const beyond =
    level > BigInt(result.maxObservedLevel ?? result.lastObservedLevel!)
  const factor = fraction(result.settings.highRiskLevelFactor)
  const farLevel =
    level * factor.denominator >
    BigInt(result.maxObservedLevel ?? result.lastObservedLevel!) *
      factor.numerator
  const farTime = hours > result.settings.highRiskHours
  if (beyond) result.warnings.push('目标等级超出当前可比环境的实测范围。')
  if (farLevel)
    result.warnings.push(
      `等级超过可比环境实测最高等级的 ${result.settings.highRiskLevelFactor} 倍。`,
    )
  if (farTime)
    result.warnings.push(`预测跨度超过 ${result.settings.highRiskHours} 小时。`)
  result.risk =
    farLevel ||
    farTime ||
    result.stale ||
    result.priorEvidence?.authorWeight === 1 ||
    result.priorEvidence?.band.basis === 'reset_span_average' ||
    result.modelId === 'historical_same_context_v1'
      ? 'high'
      : beyond ||
          result.modelId === 'manual_scenario_v1' ||
          result.observationIds.length < 3 ||
          result.warnings.length > 0
        ? 'medium'
        : 'low'
}

export function projectForecast(
  estimate: RateEstimate,
  query: ForecastQuery,
): ForecastResult {
  if (query.kind === 'hours' || query.kind === 'time')
    estimate = estimate.timed ?? estimate
  const result: ForecastResult = {
    ...estimate,
    warnings: [...estimate.warnings],
    risk: 'unknown',
  }
  // A verified observation can answer an exact target even outside the fit range.
  if (estimate.status === 'invalid_input' && !estimate.anchorUsable)
    return result
  try {
    if (!['level', 'power', 'hours', 'time'].includes(query.kind))
      throw new Error('无法识别预测类型。')
    const goal =
      query.kind === 'level' || query.kind === 'power'
        ? target(query)
        : undefined
    if (goal) {
      result.targetLevel = String(goal.level)
      result.targetPowerRaw = String(goal.raw)
    }
    if (query.kind === 'time' && !validInstant(query.timestamp))
      throw new Error('指定时间无效。')
    if (
      query.kind === 'hours' &&
      (!Number.isFinite(query.hours) || query.hours < 0)
    )
      throw new Error('从上次记录起经过的小时数须为非负有限数字。')
    if (estimate.lastObservedAt === undefined) return result
    const observedAt = estimate.lastObservedAt
    const observedLevel = BigInt(estimate.lastObservedLevel!)
    const base = powerFromLevel(observedLevel)
    let elapsed =
      query.kind === 'time'
        ? query.timestamp - observedAt
        : query.kind === 'hours'
          ? Math.round(query.hours * hourMs)
          : 0
    if (!Number.isSafeInteger(elapsed) || elapsed < 0)
      throw new Error(
        '指定时刻须在上次记录时刻或之后，且在可表示的日期范围内。',
      )
    if (goal && goal.raw <= base) {
      result.reached = true
      result.etaHours = 0
      result.estimatedAt = observedAt
      result.status = estimate.stale ? 'stale' : 'ok'
      result.risk = 'low'
      return result
    }
    if (!estimate.anchorUsable) return result
    if (
      (goal || elapsed > 0) &&
      (estimate.status === 'invalid_input' ||
        estimate.rateAaPerDay === undefined)
    )
      return result
    const rate = fraction(estimate.rateAaPerDay ?? 0)
    const gain = estimate.intervalRate
      ? BigInt(estimate.intervalRate.gainRaw)
      : rate.numerator * aaRaw
    const period = estimate.intervalRate
      ? BigInt(estimate.intervalRate.elapsedMs)
      : rate.denominator * BigInt(dayMs)
    const curved =
      estimate.modelId === 'unimodal_tail_v1'
        ? tailPowerCurve(estimate.rateAaPerDay!, estimate.slopeAaPerDaySquared!)
        : undefined
    const goalRaw = goal && powerFromLevel(goal.level)
    if (goalRaw !== undefined) {
      // A requested power between cubes is attained at the next integer level.
      const delta = goalRaw - base
      if (gain === 0n && !curved) {
        result.reached = false
        result.unreachable = true
        result.maximumLevel = observedLevel.toString()
        result.risk = 'high'
        result.warnings.push(
          '所用区间的实测神力增速为零，目标需等待新的增长记录。',
        )
        return result
      }
      if (
        curved?.maximumGainRaw !== undefined &&
        delta > curved.maximumGainRaw
      ) {
        result.reached = false
        result.unreachable = true
        result.maximumLevel = String(
          integerCubeRoot(base + curved.maximumGainRaw),
        )
        result.risk = 'high'
        result.warnings.push(
          '减速尾段的增长上限取决于末端样本；新增观测后会重新估算。',
        )
        return result
      }
      if (curved && estimate.slopeAaPerDaySquared! < 0) {
        // Find the first millisecond whose integrated, floored gain reaches the target.
        let low = 0,
          high = Math.min(Number.MAX_SAFE_INTEGER, 8.64e15 - observedAt)
        if (curved.gainRaw(high) < delta)
          throw new Error('按尾段速率计算的到达时间超出可表示的日期范围。')
        while (high - low > 1) {
          const mid = low + Math.floor((high - low) / 2)
          if (curved.gainRaw(mid) >= delta) high = mid
          else low = mid
        }
        elapsed = high
        result.etaHours = elapsed / hourMs
      } else {
        const work = delta * period
        const milliseconds = (work + gain - 1n) / gain
        elapsed = Number(milliseconds)
        if (
          !validInstant(observedAt + elapsed) ||
          !Number.isSafeInteger(elapsed)
        )
          throw new Error('按当前速率计算的到达时间超出可表示的日期范围。')
        result.etaHours =
          (Number(delta) / Number(aaRaw) / estimate.rateAaPerDay!) * 24
      }
      result.reached = false
    }
    const at = observedAt + elapsed
    if (!validInstant(at)) throw new Error('预测超出可表示的日期范围。')
    const raw =
      goalRaw ??
      base +
        (curved ? curved.gainRaw(elapsed) : (gain * BigInt(elapsed)) / period)
    const floorLevel = elapsed === 0 ? observedLevel : integerCubeRoot(raw)
    const fitsNumber = floorLevel <= BigInt(Number.MAX_SAFE_INTEGER)
    if (elapsed > 0 && !fitsNumber)
      throw new Error('外推等级超出模型能稳定分辨整数等级的数值范围。')
    result.estimatedAt = at
    result.levelPowerRaw = String(powerFromLevel(floorLevel))
    result.estimatedPowerRaw = String(raw)
    result.estimatedPowerAa = powerAa(raw)
    result.estimatedLevel = String(floorLevel)
    if (fitsNumber)
      result.continuousLevel =
        elapsed === 0 ? Number(observedLevel) : Math.cbrt(Number(raw))
    result.status = estimate.stale ? 'stale' : 'ok'
    if (!elapsed) result.risk = 'low'
    else setRisk(result, floorLevel, elapsed / hourMs)
    return result
  } catch (error) {
    return {
      ...estimate,
      risk: 'unknown',
      status: 'invalid_input',
      warnings: [
        ...estimate.warnings,
        error instanceof Error ? error.message : '预测输入无效。',
      ],
    }
  }
}

export function predict(
  history: ForecastHistory,
  asOf: number,
  query: ForecastQuery,
  options?: ForecastOptions,
) {
  return projectForecast(estimateRate(history, asOf, options), query)
}
