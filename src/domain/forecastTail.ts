import { elapsed, flatCurve } from './abc'
import type { Fit, intervals } from './forecastFits'
import { integerCubeRoot } from './power'
import { DAY } from './time'

// Pool adjacent blocks whose means violate nondecreasing order. Running this
// in reverse for the right side fits a decreasing suffix with the same loss.
function isotonic(values: number[]) {
  const blocks: { sum: number; count: number }[] = []
  for (const value of values) {
    const block = { sum: value, count: 1 }
    while (blocks.length) {
      const last = blocks.at(-1)!
      if (last.sum / last.count <= block.sum / block.count) break
      blocks.pop()
      block.sum += last.sum
      block.count += last.count
    }
    blocks.push(block)
  }
  const fitted: number[] = []
  for (const { sum, count } of blocks) {
    for (let i = 0; i < count; i++) fitted.push(sum / count)
  }
  return fitted
}

export function tail(pairs: ReturnType<typeof intervals>): Fit | undefined {
  if (!pairs.length) return
  const scale = Math.max(...pairs.map((pair) => pair.rate)) || 1
  const y = pairs.map((p) => p.rate / scale)
  let loss = Infinity
  let fitted: number[] = []
  for (let i = 0; i <= pairs.length; i++) {
    const candidate = isotonic(y.slice(0, i)).concat(isotonic(y.slice(i).reverse()).reverse())
    const cost = y.reduce((sum, v, k) => sum + (v - candidate[k]) ** 2, 0)
    if (cost < loss) {
      loss = cost
      fitted = candidate
    }
  }
  const n = fitted.length
  const rate = fitted[n - 1] * scale
  const peak = fitted.indexOf(Math.max(...fitted))
  const midpoint = (i: number) => (pairs[i].from.at + pairs[i].to.at) / 2
  const slope =
    peak <= n - 3
      ? (fitted[n - 1] - fitted[n - 2]) * scale * (DAY / (midpoint(n - 1) - midpoint(n - 2)))
      : 0
  return {
    model: 'unimodal_tail_v1',
    rate,
    slope,
    pairs: n,
    points: [...new Set(pairs.flatMap((p) => [p.from, p.to]))],
  }
}

// Convert decimal coefficients to rational raw power per ms and per ms².
// Integrate until the speed reaches zero. Thereafter the maximum is v²/(2a).
function integral(rate: number, slope: number) {
  const v = flatCurve(0n, rate).pieces[0]
  const num = BigInt(v.num),
    den = BigInt(v.den)
  if (slope === 0) return { gain: (ms: number) => (num * BigInt(ms)) / den }
  const deceleration = flatCurve(0n, -slope).pieces[0]
  const a = BigInt(deceleration.num),
    b = BigInt(deceleration.den) * BigInt(DAY)
  const limit = (num * num * b) / (2n * den * den * a)
  return {
    limit,
    gain(ms: number) {
      const t = BigInt(ms)
      if (t * a * den >= num * b) return limit
      return ((2n * num * b - t * a * den) * t) / (2n * den * b)
    },
  }
}

export function tailPower(rate: number, slope: number, ms: number) {
  return rate === 0 ? 0n : integral(rate, slope).gain(ms)
}

export function tailTime(start: bigint, goal: bigint, rate: number, slope: number) {
  if (rate === 0) throw new Error('预计最高等级为 ' + integerCubeRoot(start) + ' 级。')
  if (slope === 0) return elapsed(flatCurve(start, rate), goal)
  const target = goal - start
  const { limit, gain } = integral(rate, slope)
  if (limit !== undefined && target > limit)
    throw new Error('预计最高等级为 ' + integerCubeRoot(start + limit) + ' 级。')
  let lo = 0,
    hi = Number.MAX_SAFE_INTEGER
  if (gain(hi) < target) throw new RangeError('预计用时超出可计算范围。')
  while (hi - lo > 1) {
    const mid = lo + Math.floor((hi - lo) / 2)
    if (gain(mid) >= target) hi = mid
    else lo = mid
  }
  return hi
}
