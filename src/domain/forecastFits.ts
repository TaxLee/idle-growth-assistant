import { attributes, type Point, type Timeline } from './model'
import { DAY, HOUR } from './time'

export type Fit = {
  model: string
  rate: number
  points: Point[]
  pairs: number
  excluded?: number
  exact?: { delta: bigint; ms: number }
  authorWeight?: number
  slope?: number
}

export const defaults = {
  windowHours: 48,
  minSpanHours: 6,
  minPairMinutes: 10,
  staleHours: 72,
  highRiskHours: 72,
  highRiskLevelFactor: 1.5,
}

export type Settings = typeof defaults
export const maxObservations = 1000

export function sameEvidence(a: Point, b: Point) {
  return (
    (a.evidenceSegment ?? a.segment) === (b.evidenceSegment ?? b.segment) &&
    a.environment === b.environment &&
    a.contextId === b.contextId
  )
}

// A missing attribute does not cancel an earlier measurement. Only a
// disagreement between two known values starts a new calibration window.
export function panelStart(points: Point[], through?: string) {
  const seen = new Map<string, bigint>()
  let start = 0
  for (let i = 0; i < points.length; i++) {
    const p = points[i],
      row = p.observation
    if (i && !sameEvidence(points[i - 1], p)) {
      seen.clear()
      start = 0
    }
    if (row?.observedPanel || row?.calculator) {
      for (let j = 0; j < attributes.length; j++) {
        const k = attributes[j]
        const raw = row.observedPanel?.[k] ?? row.calculator?.current[j]
        if (raw === undefined) continue
        const value = BigInt(raw)
        if (seen.has(k) && seen.get(k) !== value) start = i
        seen.set(k, value)
      }
    }
    if (p.id === through) break
  }
  return start
}

// Only trim current-round fitting data. Round age, past rounds and frozen
// predictions keep their original evidence and observation times.
export function currentPanelWindow(line: Timeline) {
  const run = line.current
  const cut = run ? panelStart(run.points) : 0
  const available =
    cut && run ? { ...line, current: { ...run, points: run.points.slice(cut) } } : line
  return { cut, available }
}

function speed(a: Point, b: Point) {
  // The difference must be exact before converting to a regression coefficient.
  return (Number(b.power - a.power) / 1e18) * (DAY / (b.at - a.at))
}

function median(values: number[]) {
  values.sort((a, b) => a - b)
  const i = values.length >> 1
  return values.length % 2 ? values[i] : values[i - 1] + (values[i] - values[i - 1]) / 2
}

export function recent(window: Point[], config: Settings): Fit | undefined {
  if (window.length < 3 || window.length > maxObservations) return
  const gap = config.minPairMinutes * 60_000
  const rates: number[] = []
  const included = new Set<Point>()
  for (let i = 0; i < window.length - 1; i++) {
    const from = window[i]
    for (let j = i + 1; j < window.length; j++) {
      const to = window[j]
      if (to.at - from.at <= gap) continue
      rates.push(speed(from, to))
      included.add(from)
      included.add(to)
    }
  }
  const points = window.filter((p) => included.has(p))
  if (
    new Set(points.map((p) => p.at)).size < 3 ||
    points.at(-1)!.at - points[0].at < config.minSpanHours * HOUR
  )
    return
  const rate = median(rates)
  if (rate > 0)
    return {
      model: 'recent_theil_sen_v1',
      rate,
      points,
      pairs: rates.length,
      excluded: (window.length * (window.length - 1)) / 2 - rates.length,
    }
}

export function average(points: Point[], config: Settings, minPairMs = 0): Fit | undefined {
  const from = points[0],
    to = points.at(-1)!
  if (
    points.length < 2 ||
    to.at - from.at < config.minSpanHours * HOUR ||
    to.at - from.at <= minPairMs ||
    to.power <= from.power
  )
    return
  return { model: 'segment_average_v1', rate: speed(from, to), points: [from, to], pairs: 1 }
}

type Pair = { from: Point; to: Point; rate: number }
export function intervals(points: Point[], limit = Infinity, minPairMs = 0): Pair[] {
  const result: Pair[] = []
  for (let i = points.length - 1; i > 0 && result.length < limit; i--) {
    const from = points[i - 1],
      to = points[i]
    if (to.at - from.at > minPairMs) result.push({ from, to, rate: speed(from, to) })
  }
  return result.reverse()
}

function sample(model: string, pairs: Pair[], rate: number): Fit {
  const points = [...new Set(pairs.flatMap((p) => [p.from, p.to]))]
  return { model, points, pairs: pairs.length, rate }
}

export function adjacent(pairs: Pair[], guarded: boolean): Fit | undefined {
  const last = pairs.at(-1)
  if (!last) return
  const ms = last.to.at - last.from.at
  if (guarded) {
    if (ms >= HOUR)
      return {
        ...sample('latest_interval_v1', [last], last.rate),
        exact: { delta: last.to.power - last.from.power, ms },
      }
    if (pairs.length < 3) return
  }
  const tail = pairs.slice(-3)
  if (guarded) {
    // The median is one of three actual intervals. Keep its integer ratio.
    const { from, to, rate } = tail.toSorted((a, b) => a.rate - b.rate)[1]
    return {
      ...sample('short_interval_median_v1', tail, rate),
      exact: { delta: to.power - from.power, ms: to.at - from.at },
    }
  }
  const rate = median(tail.map((p) => p.rate))
  if (rate > 0) return sample('latest_adjacent_median_v1', tail, rate)
}

// Inspect completed rounds newest first. Within the nearest eligible
// segment use a bracket at the current level, otherwise its endpoint mean.
export function historical(line: Timeline, config: Settings, minPairMs = 0): Fit | undefined {
  const last = line.latest!
  if (!last.realm || !last.talent || !last.environment || line.current?.declined) return
  const prior = (a: Point, b: Point): Fit => ({
    model: 'historical_same_context_v1',
    rate: speed(a, b),
    points: [a, b],
    pairs: 1,
  })
  const min = config.minSpanHours * HOUR
  for (let r = line.rounds.length - 2; r >= 0; r--) {
    const round = line.rounds[r]
    if (round.end === undefined || round.end > line.asOf || round.declined) continue
    const points = round.points
    let end = points.length - 1
    while (end >= 0) {
      const to = points[end]
      let start = end
      while (start > 0 && sameEvidence(points[start - 1], to)) start--
      const from = points[start]
      if (
        to.environment === last.environment &&
        to.contextId === last.contextId &&
        to.at - from.at >= min &&
        to.at - from.at > minPairMs &&
        to.power > from.power
      ) {
        for (let i = start + 1; i <= end; i++) {
          const a = points[i - 1],
            b = points[i]
          if (
            a.power <= last.power &&
            b.power >= last.power &&
            b.power > a.power &&
            Number.isSafeInteger(Number(b.level)) &&
            b.at - a.at >= min &&
            b.at - a.at > config.minPairMinutes * 60_000
          )
            return prior(a, b)
        }
        // A later oversized reading does not invalidate a safe earlier bracket.
        if (Number.isSafeInteger(Number(to.level))) return prior(from, to)
      }
      end = start - 1
    }
  }
}

type Band = {
  minLevel: number
  maxLevel: number
  rateAaPerDay: number
  cycles: number
  intervals: number
  basis?: string
}
export type Prior = {
  version: string
  bands: readonly Band[]
  realmBands: Record<string, readonly Band[]>
}
type TrainingSample = { start: number; end: number; round: number; rate: number }

function band(rows: TrainingSample[], minLevel: number, maxLevel: number): Band | undefined {
  const rates = new Map<number, number[]>()
  for (const row of rows) {
    const list = rates.get(row.round)
    if (list) list.push(row.rate)
    else rates.set(row.round, [row.rate])
  }
  if (rates.size < 3) return
  const rateAaPerDay = median(Array.from(rates.values(), median))
  return { minLevel, maxLevel, rateAaPerDay, cycles: rates.size, intervals: rows.length }
}

function bands(rows: TrainingSample[], firstMeasured?: number): Band[] {
  const bounds = [1, 2, 1e6, 2e6, 4e6, 8e6, Infinity]
  const result: Band[] = []
  let previous = -2
  for (let i = 0; i < bounds.length - 1; i++) {
    const matches = rows.filter((r) => r.start >= bounds[i] && r.start < bounds[i + 1])
    if (!matches.length) continue
    const min = matches.reduce((n, r) => Math.min(n, r.start), Infinity)
    const max = matches.reduce((n, r) => Math.max(n, r.start), 0)
    const fitted = band(matches, min, max)
    if (!fitted) continue
    // Adjacent trained bins cover the entire join. Never bridge an untrained bin.
    if (previous === i - 1 && previous !== 0) {
      result.at(-1)!.maxLevel = bounds[i] - 1
      fitted.minLevel = bounds[i]
    }
    result.push(fitted)
    previous = i
  }
  // Share the lowest trained non-reset level across realms. Missing realm
  // data are not evidence of a wider initial interval.
  const boundary = firstMeasured ?? result.find((b) => b.minLevel > 1)?.minLevel
  if (boundary && boundary > 2) {
    const first = band(
      rows.filter((r) => r.start === 1 && r.end >= boundary),
      2,
      boundary - 1,
    )
    if (first) result.splice(1, 0, { ...first, basis: 'reset_span_average' })
  }
  return result
}

/** Train solely from the timeline already cut before a held-out round.
 * Every interval has both endpoints in that training set. */
export function train(prior: Timeline): Prior {
  const all: TrainingSample[] = []
  const realms = new Map<string, TrainingSample[]>()
  for (const { from, to, elapsed, perHour } of prior.intervals) {
    if (
      perHour === undefined ||
      elapsed < HOUR ||
      !sameEvidence(from, to) ||
      !Number.isSafeInteger(Number(to.level))
    )
      continue
    const row = {
      start: Number(from.level),
      end: Number(to.level),
      round: from.round,
      rate: speed(from, to),
    }
    all.push(row)
    if (from.realm && from.realm === to.realm) {
      const bucket = realms.get(from.realm)
      if (bucket) bucket.push(row)
      else realms.set(from.realm, [row])
    }
  }
  const general = bands(all)
  const boundary = general.find((b) => b.minLevel > 1 && !b.basis)?.minLevel
  const specific: [string, Band[]][] = []
  for (const [key, rows] of realms) {
    const fits = bands(rows, boundary)
    if (fits.length) specific.push([key, fits])
  }
  return { version: '2026-12-10.1', bands: general, realmBands: Object.fromEntries(specific) }
}

export function blend(prior: Prior, last: Point, local?: Fit): Fit | undefined {
  const level = Number(last.level)
  const matches = (b: Band) => level >= b.minLevel && level <= b.maxLevel
  const specific =
    last.realm && Object.hasOwn(prior.realmBands, last.realm)
      ? prior.realmBands[last.realm]
      : []
  const band = specific.find(matches) ?? prior.bands.find(matches)
  if (!band) return
  const reference = band.rateAaPerDay
  const rate = local?.rate ?? reference
  if (!Number.isFinite(reference) || rate < 0 || reference < 0) return
  const points = local?.points ?? []
  const hours = points.length ? (points.at(-1)!.at - points[0].at) / HOUR : 0
  const similarity = rate === 0 ? 0 : Math.min(rate, reference) / Math.max(rate, reference)
  const weight = hours === 0 ? 1 : similarity / (similarity + hours)
  return {
    model: 'author_adaptive_v1',
    points,
    pairs: local?.pairs ?? 0,
    authorWeight: weight,
    rate: reference * weight + rate * (1 - weight),
  }
}
