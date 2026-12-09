import {
  integerCubeRoot,
  maxLevelDigits,
  parseLevel,
  powerFromLevel,
} from '../domain/power'
import { estimateRate, validInstant } from './estimate'
import { aaRaw, dayMs, hourMs } from './rates'
import type {
  ForecastHistory,
  ForecastOptions,
  ForecastQuery,
  ForecastResult,
  RateEstimate,
} from './types'

export { estimateRate }
export * from './types'

/** Keep the finite fitted rate at its round-trip decimal value when adding it to exact observed power. */
function fraction(value: number) {
  const [mantissa, e] = String(value).split('e')
  const [integer, decimal = ''] = mantissa.split('.')
  const exponent = Number(e ?? 0) - decimal.length
  const digits = BigInt(integer + decimal)
  return {
    numerator: digits * 10n ** BigInt(Math.max(exponent, 0)),
    denominator: 10n ** BigInt(Math.max(-exponent, 0)),
  }
}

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
  const result: ForecastResult = {
    ...estimate,
    warnings: [...estimate.warnings],
    risk: 'unknown',
  }
  if (estimate.status === 'invalid_input') return result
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
    if (!estimate.rateAaPerDay && (goal || elapsed > 0)) return result
    const rate = fraction(estimate.rateAaPerDay ?? 0)
    const gain = rate.numerator * aaRaw
    const period = rate.denominator * BigInt(dayMs)
    const goalRaw = goal && powerFromLevel(goal.level)
    if (goalRaw !== undefined) {
      // A requested power between cubes is attained at the next integer level.
      const delta = goalRaw - base
      const work = delta * period
      const milliseconds = (work + gain - 1n) / gain
      elapsed = Number(milliseconds)
      if (!validInstant(observedAt + elapsed) || !Number.isSafeInteger(elapsed))
        throw new Error('按当前速率计算的到达时间超出可表示的日期范围。')
      result.etaHours =
        (Number(delta) / Number(aaRaw) / estimate.rateAaPerDay!) * 24
      result.reached = false
    }
    const at = observedAt + elapsed
    if (!validInstant(at)) throw new Error('预测超出可表示的日期范围。')
    const raw = goalRaw ?? base + (gain * BigInt(elapsed)) / period
    const floorLevel = integerCubeRoot(raw)
    if (floorLevel > BigInt(Number.MAX_SAFE_INTEGER))
      throw new Error('外推等级超出模型能稳定分辨整数等级的数值范围。')
    result.estimatedAt = at
    result.estimatedPowerRaw = String(raw)
    result.estimatedPowerAa = powerAa(raw)
    result.estimatedLevel = String(floorLevel)
    result.continuousLevel = Math.cbrt(Number(raw))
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
