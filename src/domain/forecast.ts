import calibration from '../model-data/abc-baselines.json'
import published from '../model-data/author-prior.json'
import {
  abc,
  elapsed,
  flatCurve,
  growthFloor,
  measuredCurve,
  powerAfter,
  type Curve,
} from './abc'
import {
  adjacent,
  average,
  blend,
  defaults,
  historical,
  intervals,
  maxObservations,
  recent,
  sameEvidence,
  train,
  type Fit,
  type Prior,
  type Settings,
} from './forecastFits'
import { tail, tailPower, tailTime } from './forecastTail'
import { blank, type Point, type Timeline } from './model'
import { cube, integerCubeRoot, minimumLevel, parseLevel, parsePower } from './power'
import { HOUR, parseInstant } from './time'
import { timeline } from './timeline'

export { defaults }

const modes = [
  'AUTO',
  'RECENT',
  'SEGMENT_AVG',
  'HISTORICAL',
  'MANUAL_SCENARIO',
  'AUTO_BASELINE',
  'LATEST_ADJACENT',
  'UNIMODAL_TAIL',
] as const
export type Mode = (typeof modes)[number]
export type Query =
  | { kind: 'level'; level: string }
  | { kind: 'power'; powerRaw: string }
  | { kind: 'hours'; hours: number }
  | { kind: 'time'; timestamp: number }
export type Options = Partial<Settings> & {
  mode?: Mode
  manualRateAaPerDay?: number | string
  authorPrior?: Prior | false
  useAbc?: boolean
  enforceGrowthFloor?: boolean
}

interface Evidence {
  model?: string
  rate?: number
  ids: string[]
  pairCount: number
  excludedPairCount: number
  authorWeight?: number
}

export interface Estimate extends Evidence {
  asOf: number
  originAt?: number
  originLevel?: string
  settings: Settings
  fixedEvidence?: Evidence
  eta?: Curve
  fixed?: Curve
  fixedModel?: string
  slope?: number
  reason?: string
  needsObservation?: boolean
  invalid?: boolean
  initial: boolean
  stale: boolean
  warnings: string[]
}

export interface Prediction extends Estimate {
  at?: number
  level?: string
  power?: bigint
  continuous?: bigint
  reached?: boolean
  risk?: 'medium' | 'high'
}

export function replayOptions(prior: Timeline): Options {
  return { authorPrior: train(prior), useAbc: prior.asOf >= calibration.cutoff }
}

function settings(options: Options): Settings {
  const result = { ...defaults }
  for (const key of Object.keys(defaults) as (keyof Settings)[]) {
    const value = options[key]
    if (value !== undefined) result[key] = value
  }
  return result
}
function invalidSettings(mode: Mode, config: Settings) {
  if (!modes.includes(mode)) return '请选择有效的估算方式。'
  const {
    windowHours,
    minSpanHours,
    minPairMinutes,
    staleHours,
    highRiskHours,
    highRiskLevelFactor,
  } = config
  if (
    !Object.values(config).every(Number.isFinite) ||
    windowHours <= 0 ||
    minSpanHours <= 0 ||
    minPairMinutes < 0 ||
    staleHours <= 0 ||
    highRiskHours <= 0 ||
    highRiskLevelFactor <= 1
  )
    return '请检查取样窗口、最小间隔和风险阈值。'
}

type Selection = { model: string; curve: Curve; fit?: Fit }
function select(anchor: Point, fit?: Fit, floor?: Curve): Selection | undefined {
  const minimum = floor && { model: 'last_positive_power_v1', curve: floor }
  if (!fit || !(fit.rate > 0)) return minimum
  const curve = fit.exact
    ? measuredCurve(anchor.power, fit.exact.delta, fit.exact.ms)
    : flatCurve(anchor.power, fit.rate)
  if (floor) {
    // Even when two rates display the same decimal, the measured interval
    // can be slightly faster. Compare the actual raw-power/ms fractions.
    const a = curve.pieces[0],
      b = floor.pieces[0]
    if (BigInt(a.num) * BigInt(b.den) < BigInt(b.num) * BigInt(a.den)) return minimum
  }
  curve.ids = fit.points.map((p) => p.id)
  return { model: fit.model, curve, fit }
}

function evidence(selection: Selection | undefined, fit = selection?.fit): Evidence {
  return {
    model: selection?.model ?? fit?.model,
    ids: selection?.curve.ids ?? fit?.points.map((p) => p.id) ?? [],
    pairCount: fit?.pairs ?? selection?.curve.abc?.updates ?? (selection ? 1 : 0),
    excludedPairCount: fit?.excluded ?? 0,
    rate: selection?.curve.rate ?? fit?.rate,
    authorWeight: fit?.authorWeight,
  }
}

function attach(result: Estimate, eta?: Selection): Estimate {
  if (!eta)
    return {
      ...result,
      reason: '本轮缺少可用的增长记录，请再记录一次等级。',
      needsObservation: true,
    }
  return {
    ...result,
    ...evidence(eta),
    eta: eta.curve,
    fixed: eta.curve,
    fixedModel: eta.model,
  }
}

function fitSegment(
  line: Timeline,
  result: Estimate,
  points: Point[],
  mode: Mode,
  options: Options,
): Estimate {
  const anchor = points.at(-1)!
  const config = result.settings
  // A user-specified exclusion applies to all measured speeds in this scenario.
  // Without that option, retain published AUTO and frozen M1 sampling semantics.
  const minPairMs = (options.minPairMinutes ?? 0) * 60_000
  const choose = (fit: Fit | undefined, reason: string) =>
    fit ? attach(result, select(anchor, fit)) : { ...result, reason, needsObservation: true }
  if (mode === 'UNIMODAL_TAIL') {
    if (points.length > maxObservations)
      return { ...result, reason: '本轮记录超过单峰模型的 1,000 条上限，请选择其他方式。' }
    const fit = tail(intervals(points, Infinity, minPairMs))
    if (!fit)
      return { ...result, reason: '本段需要两次不同时刻的实测。', needsObservation: true }
    return { ...result, ...evidence(undefined, fit), fixedModel: fit.model, slope: fit.slope }
  }
  const pairs = intervals(points, 3, minPairMs)
  if (mode === 'LATEST_ADJACENT')
    return choose(adjacent(pairs, false), '最近的相邻实测缺少有效正增长，请补记等级。')
  if (mode === 'SEGMENT_AVG')
    return choose(
      average(points, config, minPairMs),
      '本段需要两次不同时刻的实测，跨度至少 ' + config.minSpanHours + ' 小时，且有正增长。',
    )
  if (mode === 'HISTORICAL')
    return choose(
      historical(line, config, minPairMs),
      '同环境历史记录不足，请检查已结束轮次的秘境和异能。',
    )
  const window = points.filter((p) => anchor.at - p.at <= config.windowHours * HOUR)
  if (window.length > maxObservations) {
    const issue = '近期记录超过 1,000 条，请缩短取样窗口。'
    if (mode === 'RECENT') return { ...result, reason: issue }
    result.warnings.push(issue)
  }
  const trend = recent(window, config)
  if (mode === 'RECENT')
    return choose(
      trend,
      '最近 ' +
        config.windowHours +
        ' 小时需要至少三个观测时刻，跨度至少 ' +
        config.minSpanHours +
        ' 小时，且有正增长。',
    )
  const base =
    trend ?? average(points, config, minPairMs) ?? historical(line, config, minPairMs)
  if (mode === 'AUTO_BASELINE') return attach(result, select(anchor, base))

  // The fixed-time task and the ETA task can disagree outside an ABC block.
  // Build both on the same measured anchor, then constrain each by the floor.
  // A first realm annotation preserves descriptive trends but cannot
  // establish the environment of an earlier point for personal calibration.
  const strict = sameEvidence(points[0], anchor)
    ? points
    : points.filter((p) => sameEvidence(p, anchor))
  const floor =
    options.enforceGrowthFloor === false ? undefined : growthFloor(strict, minPairMs)
  let etaFit = base
  let fixedFit = adjacent(pairs, true) ?? (!pairs.length ? base : undefined)
  const prior = options.authorPrior ?? published
  if (prior && !line.current?.declined) {
    const local = strict === points ? pairs : intervals(strict, 3, minPairMs)
    const timed = adjacent(local, true)
    if (options.enforceGrowthFloor !== false && local.at(-1)?.from.power === anchor.power) {
      etaFit = undefined
      fixedFit = undefined
    } else if (!(local.length === 3 && timed && base)) {
      const evidence =
        timed ?? (!local.length ? historical(line, config, minPairMs) : undefined)
      const mixed = blend(prior, anchor, evidence)
      if (mixed) {
        etaFit = mixed
        fixedFit = timed ?? mixed
      }
    }
  }
  if (options.enforceGrowthFloor !== false && !floor && fixedFit?.rate === 0)
    fixedFit = undefined
  const eta = select(anchor, etaFit, floor)
  const fixed = select(anchor, fixedFit, floor)
  if (options.useAbc !== false && anchor.at >= calibration.cutoff) {
    const curve = abc(strict, eta?.curve.rate ?? fixed?.curve.rate, {
      floor: options.enforceGrowthFloor,
      minPairMs,
    })
    if (curve) return attach(result, { curve, model: 'personal_abc_v1' })
  }
  const fixedEvidence = evidence(fixed, fixed?.fit ?? (!fixed ? fixedFit : undefined))
  return {
    ...attach(result, eta),
    fixed: fixed?.curve,
    fixedModel: fixedEvidence.model,
    fixedEvidence,
  }
}

export function estimate(line: Timeline, options: Options = {}): Estimate {
  const config = settings(options)
  const mode = options.mode ?? 'AUTO'
  const last = line.latest
  const stale = !!last && line.asOf - last.at > config.staleHours * HOUR
  const result: Estimate = {
    asOf: line.asOf,
    originAt: last?.at,
    originLevel: last?.level,
    settings: config,
    stale,
    initial: false,
    ids: [],
    warnings: [],
    pairCount: 0,
    excludedPairCount: 0,
  }
  // Validate the rate even if only an already-reached target can be shown.
  // A curve is attached only after the observation and its context are verified.
  let manual: Selection | undefined
  if (mode === 'MANUAL_SCENARIO') {
    const model = 'manual_scenario_v1'
    try {
      const curve = flatCurve(last?.power ?? 0n, options.manualRateAaPerDay ?? 0)
      manual = { model, curve, fit: { model, rate: curve.rate, points: [], pairs: 0 } }
    } catch {
      return { ...result, invalid: true, reason: '请填写大于零的每日神力增速。' }
    }
  }
  const problem = invalidSettings(mode, config)
  if (problem) return { ...result, invalid: true, reason: problem }
  if (!Number.isSafeInteger(line.asOf))
    return { ...result, invalid: true, reason: '请检查查看时间。' }
  if (line.mixedPlayers)
    return { ...result, invalid: true, reason: '请先核对本档不同的玩家 ID。' }
  if (!last || !line.current)
    return { ...result, reason: '请先记录当前等级。', needsObservation: true }
  if (last.uncertain || line.environmentChanged)
    return { ...result, reason: '请在环境变更后再记录一次等级。', needsObservation: true }
  if (!Number.isSafeInteger(Number(last.level)))
    return { ...result, reason: '等级超出预测范围，仅可核对已达到的目标。' }
  const points = line.current.points.filter((p) => p.segment === last.segment && !p.uncertain)
  result.initial = mode !== 'MANUAL_SCENARIO' && line.points[0].at === last.at
  if (line.current.declined) result.warnings.push('本轮有待核实的等级下降。')
  if (!points[0].realm && last.realm)
    result.warnings.push('首次注明秘境前的记录可能属于其他秘境。')
  if (stale) result.warnings.push('上次实测已过期，请补记等级。')
  return manual ? attach(result, manual) : fitSegment(line, result, points, mode, options)
}

function checkTime(timestamp: number) {
  if (!Number.isSafeInteger(timestamp) || Math.abs(timestamp) > 8.64e15)
    throw new RangeError('时间超出可计算范围。')
}
function checkLevel(level: bigint) {
  if (level > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError('等级超出可预测范围。')
}

/** Query a reusable fit without touching a database, wall clock or mutable history. */
export function project(fit: Estimate, query: Query): Prediction {
  const { originAt, originLevel, settings, slope } = fit
  if (fit.invalid || originAt === undefined || originLevel === undefined) return fit
  const fixed = query.kind === 'time' || query.kind === 'hours'
  const curve = fixed ? fit.fixed : fit.eta
  const model = fixed ? fit.fixedModel : fit.model
  const result: Prediction = { ...fit, ...(fixed ? fit.fixedEvidence : undefined) }
  // A zero horizon or a reached target does not need a rate. Only prompt when
  // this particular query actually lacks the observations needed to fit one.
  if (result.needsObservation) delete result.needsObservation
  function missingRate(reason: string): Prediction {
    return {
      ...result,
      reason: fit.reason ?? reason,
      needsObservation: fit.needsObservation || !fit.reason,
    }
  }
  try {
    const start = BigInt(originLevel)
    const origin = cube(start)
    let duration: number, level: bigint, continuous: bigint
    if (fixed) {
      duration =
        query.kind === 'time' ? query.timestamp - originAt : Math.round(query.hours * HOUR)
      if (duration < 0 || (query.kind === 'hours' && query.hours < 0))
        throw new RangeError('请选择末次实测或之后的时间。')
      checkTime(duration)
      if (duration === 0 || result.rate === 0) continuous = origin
      else if (slope !== undefined && fit.rate !== undefined)
        continuous = origin + tailPower(fit.rate, slope, duration)
      else if (curve) continuous = powerAfter(curve, duration)
      else return missingRate('请补记等级后再估算指定时间。')
      level = integerCubeRoot(continuous)
      if (duration > 0) checkLevel(level)
    } else {
      level =
        query.kind === 'level'
          ? parseLevel(query.level)
          : minimumLevel(parsePower(query.powerRaw, ''))
      continuous = cube(level)
      result.reached = level <= start
      if (result.reached) duration = 0
      else {
        checkLevel(level)
        if (slope !== undefined && fit.rate !== undefined)
          duration = tailTime(origin, continuous, fit.rate, slope)
        else if (curve) duration = elapsed(curve, continuous)
        else return missingRate('请补记等级后再估算达标时间。')
      }
    }
    const at = originAt + duration
    checkTime(at)
    const high =
      fit.stale ||
      fit.initial ||
      duration > settings.highRiskHours * HOUR ||
      Number(level) > Number(start) * settings.highRiskLevelFactor ||
      (curve?.abc && continuous > BigInt(curve.abc.limit)) ||
      model === 'historical_same_context_v1'
    return {
      ...result,
      model: model ?? 'observation',
      at,
      level: String(level),
      power: cube(level),
      continuous,
      reason: undefined,
      risk: high ? 'high' : 'medium',
    }
  } catch (error) {
    return { ...result, reason: error instanceof Error ? error.message : '无法计算这个目标。' }
  }
}

export function forecast(line: Timeline, query: Query, options?: Options): Prediction {
  return project(estimate(line, options), query)
}

/** Published calculator sample, deliberately independent of all player slots. */
export function exampleTimeline(): Timeline {
  const history = blank()
  const onDay = (at: string) => parseInstant('2026-12-10 ' + at)
  history.events = [
    { id: 'case-reset', time: onDay('10:22'), type: 'rebirth', source: 'manual', sequence: 0 },
    {
      id: 'case-realm',
      time: onDay('13:25'),
      type: 'realm_change',
      realmName: '遗忘次元 · 异能 V',
      source: 'manual',
      sequence: 0,
    },
  ]
  history.observations = [
    ['13:14:38', '3412080'],
    ['15:00:49', '4080951'],
    ['19:21:55', '5252665'],
    ['21:54:10', '5744758'],
  ].map(([at, level], i) => ({
    id: 'case-' + i,
    source: 'manual',
    time: onDay(at),
    level,
    sequence: 0,
  }))
  return timeline(history, Date.parse('2026-12-10T22:01:53.385+08:00'))
}
