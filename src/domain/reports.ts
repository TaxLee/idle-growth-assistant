import type { Point, Round, Timeline } from './model'
import { panelStart } from './forecastFits'
import { cube, integerCubeRoot } from './power'
import { curveTracks } from './curves'
import { DAY, HOUR, formatLocal } from './time'
import { compareOrder, differentPanel, sameEvidenceSegment } from './timeline'

export const targets = [1000n, 10000n, 100000n, 1000000n, 5000000n, 10000000n] as const

function rounded(value: bigint, divisor: number) {
  const denominator = BigInt(divisor)
  return (value + denominator / 2n) / denominator
}

function comparable(a: Point, b: Point) {
  return sameEvidenceSegment(a, b) && !differentPanel(a, b)
}

interface Growth {
  kind: 'start' | 'first' | 'same' | 'decline' | 'mixed' | 'interval'
  point: Point
  first: Point
  span: number
  total: bigint
  remaining?: bigint
  before?: Point
  elapsed?: number
  gain?: bigint
  powerGain?: bigint
  hourly?: bigint
  powerHourly?: bigint
  crossed?: bigint
  changed?: boolean
  decline?: Timeline['mistakes'][number]
}

/** A receipt for an inserted observation ends on that observation, even when backfilled. */
export function recentGrowth(
  line: Timeline,
  goal?: bigint,
  recordId?: string,
): Growth | undefined {
  const point =
    recordId === undefined
      ? line.latest
      : line.points.find((p) => p.observation?.id === recordId)
  if (!point) return
  const round = line.rounds[point.round - 1]
  const first = round.points[0]
  const level = BigInt(point.level)
  const result: Growth = {
    kind: point.synthetic ? 'start' : 'first',
    point,
    first,
    span: point.at - first.at,
    total: level - BigInt(first.level),
    remaining: !goal || point.synthetic ? undefined : goal > level ? goal - level : 0n,
  }
  if (point.synthetic) return result
  if (line.mixedPlayers) return { ...result, kind: 'mixed' }
  const index = recordId === undefined ? round.points.length - 1 : round.points.indexOf(point)
  if (round.declined) {
    // Backfilled receipts use only the prefix ending at this observation.
    const decline = line.mistakes.findLast(
      ({ to }) =>
        to.round === point.round &&
        (to.at < point.at || (to.at === point.at && compareOrder(to, point) <= 0)),
    )
    if (decline) return { ...result, kind: 'decline', decline }
  }
  const before = round.points[index - 1]
  if (!before?.observation) return result
  const elapsed = point.at - before.at
  const earlier = BigInt(before.level)
  const gain = level - earlier
  const powerGain = point.power - before.power
  const changed = !comparable(before, point)
  const canTime = elapsed >= HOUR / 6 && !changed && gain > 0n
  const crossed = (n: bigint) => earlier < n && n <= level
  return {
    ...result,
    kind: elapsed ? 'interval' : 'same',
    before,
    elapsed,
    gain,
    powerGain,
    changed,
    hourly: canTime ? rounded(gain * BigInt(HOUR), elapsed) : undefined,
    powerHourly: canTime ? rounded(powerGain * BigInt(HOUR), elapsed) : undefined,
    crossed: goal && crossed(goal) ? goal : targets.findLast(crossed),
  }
}

export function settlements(line: Timeline) {
  let count = 0,
    sum = 0n
  for (const { event } of line.points) {
    if (event?.type !== 'rebirth' || event.actualSettledPowerRaw === undefined) continue
    count++
    sum += BigInt(event.actualSettledPowerRaw)
  }
  return { count, sum }
}

export function segmentPace(line: Timeline) {
  const end = line.latest
  if (
    !end ||
    end.uncertain ||
    line.mixedPlayers ||
    line.environmentChanged ||
    line.current?.declined
  )
    return
  const points = line.current?.points ?? line.points
  const cut = panelStart(points)
  let i = points.length - 1
  while (i > cut && !points[i - 1].synthetic && comparable(points[i - 1], points[i])) i--
  const start = points[i]
  if (end.at === start.at) return
  return {
    start,
    end,
    count: points.length - i,
    daily: rounded((end.power - start.power) * BigInt(DAY), end.at - start.at),
  }
}

interface Comparison {
  age?: number
  evidence: Point[]
  previous?: bigint
  source?: '实测' | '插值' | '转生起点'
  reason?: string
  difference?: bigint
  changeBps?: bigint
}

/** Time since the first level 1, never time elapsed since the viewer opened the app. */
export function sameAge(line: Timeline): Comparison {
  const current = line.current
  const last = line.latest
  const prior = line.rounds.at(-2)
  const result: Comparison = { evidence: [] }
  const unavailable = (reason: string) => ({ ...result, reason })
  if (line.mixedPlayers) return unavailable('出现不同的玩家 ID，请先核对本档记录。')
  if (!last || current?.start === undefined) return unavailable('本轮转生时刻未记录。')
  const age = last.at - current.start
  result.age = age
  if (!prior) return unavailable('下一轮就能在相同的转生时长下比较等级。')
  if (prior.start === undefined) return unavailable('上轮转生时刻未记录。')
  const at = prior.start + age
  const left = prior.points.findLast((p) => p.at <= at)
  const right = prior.points.find((p) => p.at > at)
  if (left) result.evidence.push(left)
  if (right && left?.at !== at) result.evidence.push(right)
  if (prior.declined || current.declined)
    return unavailable('两轮中有等级下降待核对，暂不比较。')
  if (left?.at === at) {
    result.previous = BigInt(left.level)
    result.source = left.synthetic ? '转生起点' : '实测'
  } else {
    if (!left || !right) return unavailable('上轮记录未覆盖这一时刻。')
    if (differentPanel(left, right))
      return unavailable('上轮两次实测的属性面板不同，无法估算。')
    if (!sameEvidenceSegment(left, right))
      return unavailable('无法确认上轮两次实测处于同一环境。')
    const weighted = (right.power - left.power) * BigInt(at - left.at)
    result.previous = integerCubeRoot(left.power + weighted / BigInt(right.at - left.at))
    result.source = '插值'
  }
  result.difference = BigInt(last.level) - result.previous
  const base = result.previous - 1n
  if (age > 0 && base > 0n) {
    const magnitude = result.difference < 0n ? -result.difference : result.difference
    result.changeBps = (magnitude * 10000n + base / 2n) / base
  }
  return result
}

export interface Hit {
  round: number
  elapsed: number
  point: Point
  target: bigint
  needsReview: boolean
  fit?: { from: Point; recordedElapsed: number } | 'unavailable'
}

function reached(round: Round, target: bigint, mixed: boolean): Hit | undefined {
  if (round.start === undefined) return
  const point = round.points.find((p) => !p.synthetic && BigInt(p.level) >= target)
  if (!point) return
  return {
    point,
    round: round.number,
    elapsed: point.at - round.start,
    target,
    needsReview: round.declined || mixed,
  }
}

export function milestones(line: Timeline, target: bigint): Hit[] {
  const result: Hit[] = []
  for (const round of line.rounds) {
    const hit = reached(round, target, line.mixedPlayers)
    if (hit) result.push(hit)
  }
  return result
}

// Invert the same within-interval power curve as readAt. Keep the first
// recorded crossing intact for the archive, which reports measured times.
export function footprints(line: Timeline, target: bigint): Hit[] {
  const result: Hit[] = []
  const threshold = cube(target)
  for (const track of curveTracks(line)) {
    const hit = reached(track.round, target, line.mixedPlayers)
    if (!hit) continue
    result.push(hit)
    if (hit.needsReview || hit.elapsed === 0 || hit.point.power === threshold) continue
    const span = track.endingAt(track.round.points.indexOf(hit.point))
    if (
      !span ||
      span.issue === 'slowdown' ||
      !comparable(span.from, span.to) ||
      span.delta <= 0n
    ) {
      hit.fit = 'unavailable'
      continue
    }
    // Round up so this is the first millisecond that reaches the target.
    const numerator = (threshold - span.from.power) * BigInt(span.elapsed)
    const offset = Number((numerator + span.delta - 1n) / span.delta)
    hit.fit = { from: span.from, recordedElapsed: hit.elapsed }
    hit.elapsed = hit.elapsed - span.elapsed + offset
  }
  return result
}

export function canCompareHit(hit: Hit) {
  return hit.elapsed > 0 && !hit.needsReview && hit.fit !== 'unavailable'
}

function fastest(hits: Hit[]) {
  let best: Hit | undefined
  for (const hit of hits) {
    if (canCompareHit(hit) && (!best || best.elapsed > hit.elapsed)) best = hit
  }
  return best
}

export function belowResolution(hit: Hit) {
  return !!hit.fit && hit.fit !== 'unavailable' && hit.elapsed < 1000
}

export function compareHits(hits: Hit[]) {
  const latest = hits.at(-1)
  const best = fastest(hits)
  return {
    recent: hits.slice(-3),
    best: best && !belowResolution(best) ? best : undefined,
    first: hits.find(canCompareHit),
    previous:
      latest && canCompareHit(latest) ? hits.slice(0, -1).findLast(canCompareHit) : undefined,
  }
}

function peakOf(round: Round) {
  let peak: bigint | undefined
  for (const p of round.points) {
    if (p.synthetic) continue
    const level = BigInt(p.level)
    if (peak === undefined || peak < level) peak = level
  }
  return peak
}

export interface Mark extends Hit {
  previous?: number
  delta?: number
  record: boolean
}

/** References use only preceding rounds. Multiple targets can share one actual reading. */
export function score(line: Timeline, number: number) {
  const round = line.rounds[number - 1]
  if (round?.end === undefined) return
  const earlier = line.rounds.slice(0, number - 1)
  const peak = peakOf(round)
  let previousPeak: bigint | undefined
  for (const other of earlier) {
    // A decline pauses time comparisons, but does not erase a measured high.
    const value = peakOf(other)
    if (value !== undefined && (previousPeak === undefined || previousPeak < value))
      previousPeak = value
  }
  const record =
    !line.mixedPlayers &&
    !round.declined &&
    peak !== undefined &&
    previousPeak !== undefined &&
    peak > previousPeak
  const marks: Mark[] = []
  const groups: Mark[][] = []
  for (const target of targets) {
    const hit = reached(round, target, line.mixedPlayers)
    if (!hit) continue
    const mark: Mark = { ...hit, record: false }
    if (canCompareHit(mark)) {
      let shortest = Infinity
      for (const other of earlier) {
        const past = reached(other, target, false)
        if (past && canCompareHit(past)) {
          shortest = Math.min(shortest, past.elapsed)
          mark.previous = past.round
          mark.delta = past.elapsed - mark.elapsed
        }
      }
      mark.record = Number.isFinite(shortest) && hit.elapsed < shortest
    }
    marks.push(mark)
    const group = groups.at(-1)
    if (group && group[0].point.id === mark.point.id) group.push(mark)
    else groups.push([mark])
  }
  return {
    round,
    elapsed: round.start === undefined ? undefined : round.end - round.start,
    peak,
    previousPeak,
    record,
    marks,
    groups,
  }
}

function localDate(at: number, zone: string) {
  return formatLocal(at, zone, 'minute').slice(0, 10)
}

/** Count wall calendar dates, not 24 h blocks. Parse the civil dates on a neutral UTC grid. */
export function archive(line: Timeline, zone: string) {
  const first = line.points[0]
  if (!first) return
  const dates = new Set<string>()
  let entries = 0,
    starts = 0,
    peak: bigint | undefined,
    peakRound: number | undefined
  const rounds = line.rounds.map((round) => {
    if (round.start !== undefined) starts++
    for (const p of round.points) {
      if (p.synthetic) continue
      entries++
      dates.add(localDate(p.at, zone))
    }
    const high = peakOf(round)
    if (high !== undefined && (peak === undefined || peak < high)) {
      peak = high
      peakRound = round.number
    }
    return {
      number: round.number,
      id: round.points[0].id,
      peak: high,
      needsReview: round.declined,
      closed: round.end !== undefined,
    }
  })
  const since = localDate(first.at, zone)
  const today = localDate(line.asOf, zone)
  return {
    since,
    today,
    days: 1 + (Date.parse(today) - Date.parse(since)) / DAY,
    recordedDays: dates.size,
    entries,
    starts,
    peak,
    peakRound,
    rounds,
    million: fastest(milestones(line, 1000000n)),
    tenMillion: fastest(milestones(line, 10000000n)),
  }
}
