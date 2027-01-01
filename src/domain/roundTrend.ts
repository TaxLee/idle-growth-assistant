import {
  defaults,
  estimate,
  project,
  type Options,
  type Prediction,
  type Query,
} from './forecast'
import { currentPanelWindow, panelStart, sameEvidence } from './forecastFits'
import type { Point, Round, Timeline } from './model'
import { cube, integerCubeRoot, minimumLevel, parseLevel, parsePower } from './power'
import { DAY, HOUR } from './time'
import { median } from './validation/summary'

const AA = 1e18
const historySize = 3
export const roundTrendModel = 'round_age_linear_v1'
const sharedShapeModel = 'cross_realm_linear_v1'

function valid(a: Point, b: Point) {
  const dt = b.at - a.at
  return (
    dt >= HOUR &&
    dt <= DAY &&
    a.power < b.power &&
    !a.uncertain &&
    !b.uncertain &&
    sameEvidence(a, b) &&
    Number.isSafeInteger(Number(b.level))
  )
}

// The last reading at a shared instant wins. Interpolate raw power only
// between adjacent measurements of the same run and evidence segment.
function dayPower(run: Round, at: number, ids: Set<string>) {
  const points = run.points
  let lo = 0,
    hi = points.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (points[mid].at <= at) lo = mid + 1
    else hi = mid
  }
  const a = points[lo - 1]
  if (
    !a ||
    !sameEvidence(points[0], a) ||
    a.uncertain ||
    !Number.isSafeInteger(Number(a.level))
  )
    return
  ids.add(a.id)
  if (a.at === at) return a.power
  while (lo + 1 < points.length && points[lo + 1].at === points[lo].at) lo++
  const b = points[lo]
  if (!b || !valid(a, b)) return
  ids.add(b.id)
  return a.power + ((b.power - a.power) * BigInt(at - a.at)) / BigInt(b.at - a.at)
}

function previousShape(line: Timeline, anchor: Point, directPair: boolean, notes: Set<string>) {
  const ids: string[] = []
  let sharedShape = false,
    unlabelled = !anchor.realm
  const ratios: number[] = [],
    rounds: number[] = []
  for (let i = line.rounds.length - 2; i >= 0 && ratios.length < historySize; i--) {
    const run = line.rounds[i],
      start = run.start,
      first = run.points[0]
    // Only the shape is transferable. dayPower still requires one
    // uninterrupted evidence segment for each donor's first two days.
    if (first.shapeBoundary !== anchor.shapeBoundary) break
    if (
      start === undefined ||
      run.declined ||
      run.end === undefined ||
      run.end > line.asOf ||
      first.uncertain
    )
      continue
    const used = new Set([first.id])
    const zero = dayPower(run, start, used),
      one = dayPower(run, start + DAY, used),
      two = dayPower(run, start + 2 * DAY, used)
    if (
      zero === undefined ||
      one === undefined ||
      two === undefined ||
      one <= zero ||
      two <= one
    )
      continue
    const different =
      first.contextId !== anchor.contextId || first.environment !== anchor.environment
    if (different && (!anchor.realm || (!first.realm && !directPair))) {
      notes.add('部分历史未标注秘境，最近两次实测未同时标注当前秘境，已排除这些跨秘境样本。')
      continue
    }
    if (panelStart(run.points, [...used].at(-1))) {
      notes.add('已排除前两天属性面板发生变化的历史轮次。')
      continue
    }
    const ratio = Number(two - one) / Number(one - zero)
    if (!Number.isFinite(ratio)) continue
    sharedShape ||= different
    unlabelled ||= !first.realm
    ratios.push(ratio)
    ids.unshift(...used)
    rounds.unshift(run.number)
  }
  if (ratios.length < historySize) return
  const k = median(ratios)!
  if (k <= 1) return
  // Ratio of the integrals over days two and one, not point velocities.
  const b = Math.min(0.8, (k - 1) / (k * Math.LN2 - Math.log(1.5)))
  return { b, rounds, ids, sharedShape, unlabelled }
}

// Mean of 1 - 24b/(24+t) over an irregular interval, in hours since reset.
function shape(b: number, age: number, hours: number) {
  return 1 - (24 * b * Math.log1p(hours / (24 + age))) / hours
}

function fitTrend(line: Timeline, startIndex: number, notes: Set<string>) {
  const run = line.current,
    anchor = line.latest
  if (
    !run ||
    run.start === undefined ||
    run.declined ||
    !anchor ||
    anchor.uncertain ||
    line.environmentChanged ||
    line.currentUncertain ||
    line.mixedPlayers ||
    run.points[0].shapeBoundary !== anchor.shapeBoundary
  )
    return
  const current: Point[] = [anchor]
  for (let i = run.points.length - 2; i >= startIndex && current.length < 4; i--) {
    const a = run.points[i],
      b = current[0]
    if (a.at === b.at) continue
    if (!valid(a, b)) break
    current.unshift(a)
  }
  if (current.length < 2) return
  // valid() already ensures a single evidence segment, canonical realm and
  // positive growth. Only direct labels qualify, never inherited event labels.
  const from = current.at(-2)!
  const directPair = !!(
    from.observation?.observedRealm &&
    anchor.observation?.observedRealm &&
    from.realm === anchor.realm &&
    anchor.realm === line.currentRealm
  )
  const prior = previousShape(line, anchor, directPair, notes)
  if (!prior) return
  const { b } = prior
  const start = run.start
  const scales = current.slice(1).map((to, i) => {
    const from = current[i],
      hours = (to.at - from.at) / HOUR
    return (
      Number(to.power - from.power) / AA / hours / shape(b, (from.at - start) / HOUR, hours)
    )
  })
  const scale = median(scales)!
  if (!Number.isFinite(scale) || scale <= 0) return
  const origin = anchor.power
  const age = (anchor.at - start) / HOUR
  const delta = anchor.power - from.power,
    span = anchor.at - from.at
  const floor = Number(delta) / AA / (span / HOUR)
  // The curve increases to its asymptote, so it crosses the measured floor at most once.
  const crossing =
    scale <= floor ? Infinity : Math.max(0, (24 * b) / (1 - floor / scale) - 24 - age)
  function continuous(elapsed: number) {
    const ms = BigInt(elapsed),
      denominator = BigInt(span)
    const duration = elapsed / HOUR - crossing
    if (duration <= 0) return origin + (delta * ms) / denominator
    // Integrate only the excess after the crossing. Preserve the exact
    // rational floor and carry its fractional raw unit to the final division.
    const excess =
      Math.max(0, scale * shape(b, age + crossing, duration) - floor) * duration * AA
    return origin + (delta * ms + BigInt(Math.floor(excess * span))) / denominator
  }
  // Select a single model for the entire supported horizon. Never switch
  // formulas part way through the plotted path if a projected level is unsafe.
  const maxDuration = line.asOf - anchor.at + 10 * DAY
  if (!Number.isSafeInteger(maxDuration) || continuous(maxDuration) >= cube(1n << 53n)) return
  return {
    ...prior,
    scale,
    continuous,
    ids: [...new Set([...prior.ids, run.points[0].id, ...current.map((p) => p.id)])],
    pairCount: current.length - 1,
  }
}

const maxTime = 8.64e15
const maxLevel = BigInt(Number.MAX_SAFE_INTEGER)

// Invert the same unrounded power path used by the graphs. A target may be
// months away, and the first representable millisecond can skip levels.
function firstHit(continuous: (ms: number) => bigint, target: bigint, start: number) {
  let low = 0
  let high = Math.min(maxTime, maxTime - start)
  if (high <= 0 || continuous(high) < target) throw new RangeError('预计用时超过可计算范围。')
  while (high - low > 1) {
    const mid = low + Math.floor((high - low) / 2)
    if (continuous(mid) < target) low = mid
    else high = mid
  }
  return high
}

/** Live AUTO uses one fit in both directions. Keep the original estimate
 * for explicit strategies, custom sampling, comparisons and fallback. */
export function growthProjection(line: Timeline, options: Options = {}) {
  const notes = new Set<string>()
  const run = line.current
  const { cut, available } =
    options.mode === 'MANUAL_SCENARIO' ? { cut: 0, available: line } : currentPanelWindow(line)
  if (cut) notes.add('属性面板有变化，已排除变化前和跨越变化的区间，请核对强化记录。')
  const estimateFit = estimate(available, options)
  const origin = line.latest
  const auto =
    (options.mode ?? 'AUTO') === 'AUTO' &&
    estimateFit.settings.windowHours === defaults.windowHours &&
    estimateFit.settings.minSpanHours === defaults.minSpanHours &&
    estimateFit.settings.minPairMinutes === defaults.minPairMinutes &&
    options.enforceGrowthFloor !== false
  const trend =
    auto && estimateFit.fixed && !estimateFit.invalid ? fitTrend(line, cut, notes) : undefined
  const purePrior =
    !trend &&
    estimateFit.authorWeight === 1 &&
    !estimateFit.pairCount &&
    !estimateFit.fixedEvidence?.pairCount
  const wait =
    purePrior && run && origin && run.points[0].realmChangeId !== origin.realmChangeId
  const base = wait
    ? {
        ...estimateFit,
        model: undefined,
        rate: undefined,
        authorWeight: undefined,
        eta: undefined,
        fixed: undefined,
        fixedModel: undefined,
        fixedEvidence: undefined,
        reason: '本轮换秘境后尚无有效增速，请在当前秘境补记等级后再估算。',
        needsObservation: true,
      }
    : estimateFit
  function predict(query: Query): Prediction {
    if (!trend || !origin) return project(base, query)
    const result: Prediction = {
      asOf: line.asOf,
      originAt: origin.at,
      originLevel: origin.level,
      model: trend.sharedShape ? sharedShapeModel : roundTrendModel,
      settings: base.settings,
      ids: trend.ids,
      pairCount: trend.pairCount,
      excludedPairCount: 0,
      stale: base.stale,
      initial: false,
      warnings: base.warnings,
      risk: 'high',
    }
    try {
      let ms: number
      if (query.kind === 'hours' || query.kind === 'time') {
        ms =
          query.kind === 'hours' ? Math.round(query.hours * HOUR) : query.timestamp - origin.at
        if (ms < 0 || (query.kind === 'hours' && query.hours < 0))
          throw new RangeError('请选择末次实测或之后的时间。')
      } else {
        const goal =
          query.kind === 'power'
            ? minimumLevel(parsePower(query.powerRaw, ''))
            : parseLevel(query.level)
        const threshold = cube(goal)
        if (threshold <= origin.power)
          return {
            ...result,
            reached: true,
            at: origin.at,
            level: String(goal),
            power: threshold,
            continuous: threshold,
          }
        if (goal > maxLevel) throw new RangeError('等级超出可预测范围。')
        ms = firstHit(trend.continuous, threshold, origin.at)
        result.reached = false
      }
      const at = origin.at + ms
      if (
        !Number.isSafeInteger(ms) ||
        ms > maxTime ||
        !Number.isSafeInteger(at) ||
        Math.abs(at) > maxTime
      )
        throw new RangeError('时间超出可计算范围。')
      const continuous = trend.continuous(ms)
      const level = integerCubeRoot(continuous)
      if (level > maxLevel) throw new RangeError('等级超出可预测范围，仅可核对已达到的目标。')
      // Rate labels and the rest of the forecast API use AA/day, not A in AA/hour.
      const rate = ms ? (Number(continuous - origin.power) / AA) * (DAY / ms) : undefined
      return { ...result, at, continuous, level: String(level), power: cube(level), rate }
    } catch (error) {
      return {
        ...result,
        reason: error instanceof Error ? error.message : '无法计算这个目标。',
      }
    }
  }
  const at = (timestamp: number) => predict({ kind: 'time', timestamp })
  if (purePrior && !wait) notes.add('缺少合格的本档测速区间，暂用作者先验估算。')
  return { base, trend, predict, at, note: [...notes].join('') || undefined }
}
export type GrowthProjection = ReturnType<typeof growthProjection>
