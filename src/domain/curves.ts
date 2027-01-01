import type { Interval, Point, Round, Timeline } from './model'
import { grouped, integerCubeRoot } from './power'
import { HOUR } from './time'

export interface Track {
  id: string
  round: Round
  resetId?: string
  mixed: boolean
  declineId?: string
  slowdown: boolean
  endAge: number
  endingAt: (index: number) => Interval | undefined
}

export interface CurveRow {
  track: Track
  point: Point
  x: number
  span?: Interval
}

export interface Reading {
  source:
    | '实测'
    | '转生起点'
    | '段内拟合'
    | '末段降速已排除'
    | '没有覆盖'
    | '区间不连续'
    | '缺少转生时刻'
  level?: bigint
  power?: bigint
  span?: Interval
}

// Timeline emits one interval per adjacent same-round pair, even for an unsafe
// pair. Use its decision directly, including evidence outside the chart's range.
function valid(span: Interval) {
  return span.issue !== 'decline' && span.issue !== 'zero' && span.issue !== 'environment'
}

export function curveTracks(line: Timeline): Track[] {
  const declines = new Map(line.mistakes.map((s) => [s.to.round, s.to.id]))
  let cursor = 0
  return line.rounds.map((round) => {
    const offset = cursor
    const n = round.points.length
    cursor += n - 1
    function endingAt(index: number) {
      if (index < 1 || index >= n) return
      const interval = line.intervals[offset + index - 1]
      if (valid(interval)) return interval
    }
    return {
      id: 'cycle:' + round.points[0].id,
      resetId: round.points[0].event ? 'cycle:' + round.points[0].event.id : undefined,
      round,
      mixed: line.mixedPlayers,
      declineId: declines.get(round.number),
      slowdown: endingAt(n - 1)?.issue === 'slowdown',
      endAge: round.start === undefined ? 0 : round.points[n - 1].at - round.start,
      endingAt,
    }
  })
}

// Keep rows in actual time and source order, even on the elapsed-time axis.
export function curveRows(tracks: Track[], aligned: boolean): CurveRow[] {
  const rows: CurveRow[] = []
  for (const track of tracks) {
    if (aligned && track.round.start === undefined) continue
    const origin = aligned ? (track.round.start ?? 0) : 0
    const points = track.round.points
    for (let i = 0; i < points.length; i++) {
      const point = points[i]
      rows.push({ track, point, x: point.at - origin, span: track.endingAt(i) })
    }
  }
  return rows
}

function boundary<T>(
  array: readonly T[],
  value: number,
  get: (row: T) => number,
  past = false,
) {
  let lo = 0,
    hi = array.length
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2)
    const key = get(array[mid])
    if (key < value || (past && key === value)) lo = mid + 1
    else hi = mid
  }
  return lo
}

const actualTime = (row: CurveRow) => row.point.at
const axisTime = (row: CurveRow) => row.x

// Take a page from the newest timestamp backward. A group of simultaneous
// entries may itself cross multiple pages; within it retain the source order.
export function detailPage(rows: CurveRow[], page: number, size = 20) {
  const output: CurveRow[] = []
  let i = rows.length - page * size - 1
  while (i >= 0 && output.length < size) {
    const row = rows[i]
    const stamp = row.point.at
    if (rows[i - 1]?.point.at !== stamp && rows[i + 1]?.point.at !== stamp) {
      output.push(row)
      i--
      continue
    }
    const begin = boundary(rows, stamp, actualTime)
    const after = boundary(rows, stamp, actualTime, true)
    const start = begin + (after - 1 - i)
    const end = Math.min(after, start + size - output.length)
    for (let j = start; j < end; j++) output.push(rows[j])
    i = begin - 1
  }
  return output
}

// The comparison table and fitted path must round at exactly the same step.
export function powerInSpan(span: Interval, elapsed: number) {
  return span.from.power + (span.delta * BigInt(elapsed)) / BigInt(span.elapsed)
}

export function readAt(track: Track, at: number, excludeSlowEnd = false): Reading {
  const points = track.round.points
  const index = boundary(points, at, (p) => p.at, true) - 1
  const point = points[index]
  if (!Number.isSafeInteger(at) || !point) return { source: '没有覆盖' }
  if (point.at === at) {
    const span = track.endingAt(index)
    if (excludeSlowEnd && span?.issue === 'slowdown') return { source: '末段降速已排除' }
    return {
      source: point.synthetic ? '转生起点' : '实测',
      level: BigInt(point.level),
      power: point.power,
      span,
    }
  }
  if (index === points.length - 1) return { source: '没有覆盖' }
  const span = track.endingAt(index + 1)
  if (!span) return { source: '区间不连续' }
  if (span.issue === 'slowdown') return { source: '末段降速已排除' }
  const power = powerInSpan(span, at - point.at)
  return { source: '段内拟合', level: integerCubeRoot(power), power, span }
}

function ageReading(track: Track, hour: number): Reading {
  if (track.round.start === undefined) return { source: '缺少转生时刻' }
  return readAt(track, track.round.start + Math.round(hour * HOUR), true)
}

// Compare unit rates without rounding either one to a floating point coordinate.
export function relativeChange(value: bigint, base: bigint, elapsed = 1, baseElapsed = 1) {
  if (base === 0n) return '基准为 0'
  const denominator = base * BigInt(elapsed)
  const delta = value * BigInt(baseElapsed) - denominator
  const rounded = ((delta < 0n ? -delta : delta) * 10000n + denominator / 2n) / denominator
  if (delta === 0n) return '0%'
  const sign = delta < 0n ? '−' : '+'
  if (rounded === 0n) return sign + '<0.01%'
  const fraction = String(rounded % 100n)
    .padStart(2, '0')
    .replace(/0+$/, '')
  return sign + grouped(rounded / 100n) + (fraction ? '.' + fraction : '') + '%'
}

export function comparison(track: Track, base: Track, hour: number) {
  const reading = ageReading(track, hour)
  const change: { level?: string; power?: string; rate?: string } = {}
  if (
    track !== base &&
    !track.mixed &&
    !base.mixed &&
    !track.round.declined &&
    !base.round.declined
  ) {
    const ref = ageReading(base, hour)
    if (reading.level !== undefined && ref.level !== undefined)
      change.level = relativeChange(reading.level, ref.level)
    if (reading.power !== undefined && ref.power !== undefined)
      change.power = relativeChange(reading.power, ref.power)
    if (reading.span && ref.span) {
      change.rate = relativeChange(
        reading.span.delta,
        ref.span.delta,
        reading.span.elapsed,
        ref.span.elapsed,
      )
    }
  }
  return { reading, change }
}

// Cursor input must be ordered by x. Hour marks are calculated locally so a
// long gap never causes a large array of synthetic readings to be allocated.
export function seek(
  rows: CurveRow[],
  target: number,
  direction: -1 | 0 | 1,
  hourly: boolean,
  extra: number[] = [],
): number {
  if (!rows.length) return NaN
  const first = rows[0].x
  const last = Math.max(rows[rows.length - 1].x, ...extra)
  const x = Math.min(last, Math.max(first, target))
  const i = boundary(rows, x, axisTime)
  const next = rows[i]?.x ?? last
  const prev = next === x ? x : (rows[i - 1]?.x ?? first)
  const marks = [prev, next, ...extra]
  // Only the immediately surrounding interval can supply a closer tick.
  // In a break, jump directly to a real point, regardless of the gap length.
  const span = rows[i]?.span
  if (hourly && (i === rows.length || (span && span.issue !== 'slowdown'))) {
    const h = Math.floor((x - first) / HOUR)
    marks.push(first + h * HOUR, first + (h + 1) * HOUR)
  }
  let before = first,
    after = last
  for (const t of marks) {
    if (t <= x && t > before) before = t
    if (t >= x && t < after) after = t
  }
  if (direction > 0) return after
  if (direction < 0) return before
  return x - before <= after - x ? before : after
}

export function sameTime(rows: CurveRow[], x: number, limit = rows.length) {
  const from = boundary(rows, x, axisTime)
  const after = boundary(rows, x, axisTime, true)
  return { matches: rows.slice(from, Math.min(after, from + limit)), total: after - from }
}

// The rate is constant over its whole interval, not merely at its end.
// Input is the original source-ordered list of intervals. In elapsed mode
// each round has a separate x axis, so search it independently.
export function rateLookup(rows: CurveRow[], aligned: boolean) {
  const groups: CurveRow[][] = []
  if (!aligned) groups.push(rows)
  else {
    let group: CurveRow[] | undefined
    for (const row of rows) {
      if (!group || group[0].track !== row.track) {
        group = []
        groups.push(group)
      }
      group.push(row)
    }
  }
  return (x: number, limit = 4) => {
    const matches: CurveRow[] = []
    let total = 0
    for (const group of groups) {
      const row = group[boundary(group, x, axisTime)]
      if (!row?.span || row.x - row.span.elapsed > x) continue
      if (total++ < limit) matches.push(row)
    }
    return { matches, total }
  }
}

export function readingBetween(rows: CurveRow[], x: number) {
  const right = rows[boundary(rows, x, axisTime)]
  if (right) return readAt(right.track, x)
}
