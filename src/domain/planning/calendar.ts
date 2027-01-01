import { DAY, HOUR, formatLocal } from '../time'
import type { ScheduleInput } from './types'

export type Span = { start: number; end: number }
function clock(text: string) {
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(text))
    throw Error('可操作时刻请填写 24 小时制的时和分。')
  const [h, m] = text.split(':').map(Number)
  return h * HOUR + m * 60_000
}

// Intersect clock windows with constant-offset UTC spans. A skipped local time
// never enters a span. A repeated wall time is eligible at both instants.
export function windows(
  origin: number,
  horizon: number,
  zone: string,
  limit?: ScheduleInput['window'],
): Span[] {
  const end = origin + horizon
  formatLocal(end, zone)
  if (!limit) return [{ start: 0, end: horizon }]
  const open = clock(limit.start)
  let close = clock(limit.end)
  if (close < open) close += DAY
  const offset = (instant: number) =>
    Date.parse(formatLocal(instant, zone) + 'Z') - Math.floor(instant / 1000) * 1000
  const result: Span[] = []
  let from = origin
  while (from <= end) {
    const shift = offset(from)
    let to = Math.min(end, (Math.floor(from / DAY) + 1) * DAY - 1)
    if (offset(to) !== shift) {
      let left = from,
        right = to
      while (right - left > 1) {
        const mid = Math.floor((left + right) / 2)
        if (offset(mid) === shift) left = mid
        else right = mid
      }
      to = left
    }
    const day = Math.floor((from + shift) / DAY) * DAY - shift
    for (let d = day - DAY; d + open <= to; d += DAY) {
      const start = Math.max(from, d + open) - origin,
        stop = Math.min(to, d + close) - origin
      if (start > stop) continue
      const latest = result.at(-1)
      if (latest && latest.end + 1 >= start) latest.end = Math.max(latest.end, stop)
      else result.push({ start, end: stop })
    }
    from = to + 1
  }
  return result
}

export function legal(offsets: readonly number[], spans: Span[], overhead: number): boolean {
  let previous = -1,
    index = 0
  for (const offset of offsets) {
    if (!Number.isSafeInteger(offset) || offset <= previous) return false
    while (index < spans.length && spans[index].end < offset) index++
    if (!spans[index] || offset < spans[index].start || offset + overhead > spans[index].end)
      return false
    previous = offset + overhead
  }
  return true
}

export function offsets(input: string): number[] {
  const parts = input.trim().split(/[+＋,，]/)
  if (parts.length > 366) throw Error('自定日程请控制在 366 次转生以内。')
  let total = 0
  return parts.map((raw, i) => {
    const text = raw.trim()
    const step = Math.round(Number(text) * DAY)
    if (
      !/^\d+(?:\.\d+)?$/.test(text) ||
      !Number.isSafeInteger(step) ||
      step < 0 ||
      (!step && (i > 0 || Number(text) !== 0))
    )
      throw Error('请用加号或逗号连接各次间隔天数，只有首段可以为零。')
    total += step
    return total
  })
}

export function calendar(origin: number, input: ScheduleInput) {
  const minutes = input.overheadMinutes ?? 0
  if (!Number.isInteger(minutes) || minutes < 0)
    throw Error('每次转生操作耗时请填写非负整数分钟。')
  const overhead = minutes * 60_000
  const horizon = Math.round(input.days * DAY)
  if (!Number.isSafeInteger(horizon) || horizon <= 0 || horizon > 366 * DAY)
    throw Error('请填写大于 0 且不超过 366 的期限天数。')
  if (overhead > horizon) throw Error('操作耗时已超过日程期限。')
  const spans = windows(origin, horizon, input.zone, input.window)
  const custom = input.intervals?.trim() ? offsets(input.intervals) : undefined
  if (custom && !legal(custom, spans, overhead))
    throw Error('请检查自定日程。整次转生须在可操作时段和期限内，两次转生之间还需有成长时间。')
  return { origin, horizon, overhead, spans, custom }
}
