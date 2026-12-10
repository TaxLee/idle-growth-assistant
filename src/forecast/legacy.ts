// Fit only observations from a caller-supplied, cutoff-visible continuous trend.
import type { EnvironmentSegment } from '../domain/cycles'
import type { Observation } from '../domain/history'
import { powerFromLevel } from '../domain/power'
import { fraction } from './decimal'
import { aaRaw, candidate, dayMs, hourMs } from './rates'

interface Interval {
  left: Observation
  right: Observation
  delta: bigint
  dt: number
  midpoint: number
  rate: number // AA/day
}

function adjacentIntervals(
  rows: readonly Observation[],
  limit: number | 'guarded',
) {
  const count = limit === 'guarded' ? 3 : limit
  const intervals: Interval[] = []
  let skipped = 0
  for (let i = rows.length - 1; i > 0 && intervals.length < count; i--) {
    const left = rows[i - 1],
      right = rows[i]
    const dt = right.time.timestamp - left.time.timestamp
    const delta =
      powerFromLevel(BigInt(right.level)) - powerFromLevel(BigInt(left.level))
    if (dt < 0 || delta < 0n) return
    if (dt === 0) {
      skipped++
      continue
    }
    const rate = (Number(delta) / Number(aaRaw)) * (dayMs / dt)
    if (!Number.isFinite(rate)) return
    intervals.push({
      left,
      right,
      delta,
      dt,
      midpoint: left.time.timestamp + dt / 2,
      rate,
    })
    if (limit === 'guarded' && intervals.length === 1 && dt >= hourMs) break
  }
  return { intervals: intervals.reverse(), skipped }
}

/** Continue the latest measured interval, protecting sub-hour slopes with a three-interval median. */
export function guardedIntervalFit(segment: EnvironmentSegment) {
  const sample =
    !segment.uncertain && adjacentIntervals(segment.observations, 'guarded')
  const last = sample && sample.intervals.at(-1)
  const short = !!last && last.dt < hourMs
  const fit = candidate(
    short ? 'short_interval_median_v1' : 'latest_interval_v1',
    '本段需要两个不同时刻的等级记录。',
  )
  if (!sample || !last) return fit
  const used = short ? sample.intervals : [last]
  fit.pairCount = used.length
  fit.excludedPairCount = sample.skipped
  fit.observationIds = [
    ...new Set(used.flatMap(({ left, right }) => [left.id, right.id])),
  ]
  fit.cycleIds = [segment.cycleId]
  fit.eventIds = [...segment.eventIds]
  fit.startAt = used[0].left.time.timestamp
  fit.endAt = last.right.time.timestamp
  if (short && used.length < 3) {
    fit.reason = '最近区间不足 1 小时，短间隔保护需要三个正时长相邻区间。'
    return fit
  }
  const measured = short
    ? [...used].sort((a, b) => {
        const diff = a.delta * BigInt(b.dt) - b.delta * BigInt(a.dt)
        return diff < 0n ? -1 : Number(diff > 0n)
      })[1]
    : last
  fit.intervalRate = { gainRaw: String(measured.delta), elapsedMs: measured.dt }
  fit.rateAaPerDay = measured.rate
  fit.reason = short
    ? '最近区间不足 1 小时，采用最近三个正时长相邻区间的神力增速中位数。'
    : '最近区间达到 1 小时，按这两次实测之间的神力增速外推。'
  return fit
}

/** Median of the last one to three measured adjacent slopes, including flat pairs. */
export function latestAdjacentFit(segment: EnvironmentSegment) {
  const fit = candidate(
    'latest_adjacent_median_v1',
    '本段至少需要两个不同时刻的等级记录。',
  )
  if (segment.uncertain) return fit
  const sample = adjacentIntervals(segment.observations, 3)
  if (!sample) {
    fit.reason = '相邻观测有下降、时间逆序或数值超出范围。'
    return fit
  }
  const { intervals, skipped } = sample
  fit.excludedPairCount = skipped
  fit.pairCount = intervals.length
  if (!intervals.length) return fit
  const rates = intervals.map((p) => p.rate).sort((a, b) => a - b)
  const mid = Math.floor(rates.length / 2)
  const median =
    rates.length % 2
      ? rates[mid]
      : rates[mid - 1] + (rates[mid] - rates[mid - 1]) / 2
  fit.startAt = intervals[0].left.time.timestamp
  fit.endAt = intervals.at(-1)!.right.time.timestamp
  fit.observationIds = [
    ...new Set(intervals.flatMap((p) => [p.left.id, p.right.id])),
  ]
  fit.eventIds = segment.eventIds.slice()
  fit.cycleIds = [segment.cycleId]
  if (median === 0)
    fit.reason = '最近相邻区间的速率中位数为零，缺少正增长速率。'
  else {
    fit.rateAaPerDay = median
    fit.reason = `取最近 ${rates.length} 个相邻实测区间的理论神力增速中位数；短间隔波动也会影响结果。`
  }
  return fit
}

// Pool adjacent violators for one side of the peak (unit weight per interval).
function rising(values: number[]) {
  const blocks: { sum: number; count: number }[] = []
  for (const value of values) {
    let sum = value,
      count = 1
    while (blocks.length) {
      const left = blocks.at(-1)!
      if (left.sum / left.count <= sum / count) break
      sum += left.sum
      count += left.count
      blocks.pop()
    }
    blocks.push({ sum, count })
  }
  return blocks.flatMap(({ sum, count }) =>
    Array<number>(count).fill(sum / count),
  )
}

export interface LegacyTail {
  rateAaPerDay: number
  slopeAaPerDaySquared: number
  pairCount: number
}

/** Fit rates at interval midpoints, with at least two post-peak intervals before decay. */
function fitUnimodalTail(points: Interval[]): LegacyTail {
  // A fixed squared-error tolerance in AA would pool early-game rates differently.
  const scale = Math.max(...points.map((p) => p.rate)) || 1
  const rates = points.map((p) => p.rate / scale)
  let best = rates
  let error = Infinity
  for (let peak = 0; peak < rates.length; peak++) {
    const left = rising(rates.slice(0, peak + 1))
    const right = rising(rates.slice(peak).reverse()).reverse()
    const fitted = [
      ...left.slice(0, -1),
      Math.max(left.at(-1)!, right[0]),
      ...right.slice(1),
    ]
    const loss = fitted.reduce((sum, v, i) => sum + (v - rates[i]) ** 2, 0)
    if (loss <= error) {
      best = fitted
      error = loss
    }
  }
  const last = points.length - 1
  const pastPeak = best.lastIndexOf(Math.max(...best)) <= last - 2
  const slope = pastPeak
    ? Math.min(
        0,
        (best[last] - best[last - 1]) *
          scale *
          (dayMs / (points[last].midpoint - points[last - 1].midpoint)),
      )
    : 0
  return {
    rateAaPerDay: best[last] * scale,
    slopeAaPerDaySquared: slope,
    pairCount: points.length,
  }
}

/** Gain in whole raw power units for the decimal fitted rate and acceleration. */
export function tailPowerCurve(
  rateAaPerDay: number,
  slopeAaPerDaySquared: number,
) {
  if (
    ![rateAaPerDay, slopeAaPerDaySquared].every(Number.isFinite) ||
    rateAaPerDay < 0 ||
    slopeAaPerDaySquared > 0
  )
    throw new RangeError('尾段速率参数无效。')
  const r = fraction(rateAaPerDay),
    a = fraction(-slopeAaPerDaySquared)
  const day = BigInt(dayMs)
  // Integral of r + a·t down to zero speed. Keep the decimal coefficients exact.
  const cap =
    a.numerator === 0n
      ? undefined
      : (r.numerator ** 2n * a.denominator * aaRaw) /
        (2n * a.numerator * r.denominator ** 2n)
  function gainRaw(elapsedMs: number) {
    if (!Number.isSafeInteger(elapsedMs) || elapsedMs < 0)
      throw new RangeError('推演时长无效。')
    const t = BigInt(elapsedMs)
    if (
      cap !== undefined &&
      a.numerator * r.denominator * t >= r.numerator * a.denominator * day
    )
      return cap
    return (
      (aaRaw *
        t *
        (2n * r.numerator * a.denominator * day -
          a.numerator * r.denominator * t)) /
      (2n * r.denominator * a.denominator * day ** 2n)
    )
  }
  return { gainRaw, maximumGainRaw: rateAaPerDay === 0 ? 0n : cap }
}

export function unimodalTailCandidate(segment: EnvironmentSegment) {
  const fit = candidate(
    'unimodal_tail_v1',
    '本段至少需要两个不同时刻的等级记录，最多支持 1000 条。',
  )
  if (segment.uncertain || segment.observations.length > 1000) return fit
  const sample = adjacentIntervals(segment.observations, Infinity)
  if (!sample) {
    fit.reason = '相邻观测有下降、时间逆序或数值超出范围。'
    return fit
  }
  fit.excludedPairCount = sample.skipped
  if (!sample.intervals.length) return fit
  const tail = fitUnimodalTail(sample.intervals)
  fit.observationIds = [
    ...new Set(sample.intervals.flatMap((p) => [p.left.id, p.right.id])),
  ]
  fit.startAt = sample.intervals[0].left.time.timestamp
  fit.endAt = sample.intervals.at(-1)!.right.time.timestamp
  fit.eventIds = segment.eventIds.slice()
  fit.cycleIds = [segment.cycleId]
  Object.assign(fit, tail)
  fit.reason =
    tail.slopeAaPerDaySquared < 0
      ? '相邻区间速率做单峰拟合。峰后至少有两个区间，按最后两段的减速幅度延续，降至零后停止增长。'
      : '相邻区间速率做单峰拟合。尾端缺少持续减速的依据，延续最后一个拟合速率。'
  return fit
}
