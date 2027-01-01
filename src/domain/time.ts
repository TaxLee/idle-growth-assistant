import type { Day, Instant } from './model'

export const ZONE = 'Asia/Shanghai'
export const HOUR = 3_600_000
export const DAY = 24 * HOUR

const firstYear = Date.parse('0001-01-01T00:00:00Z')
const afterLastYear = Date.UTC(10000, 0, 1)

function checkYear(wall: number) {
  if (wall < firstYear || wall >= afterLastYear) throw new Error('时间超出四位年份范围。')
}

// A span is a half-open range of *UTC* milliseconds with one local offset.
// The cache contains only zone rules, never player inputs or formatted records.
type Span = { from: number; until: number; offset: number }
type Clock = { formatter: Intl.DateTimeFormat; days: Map<number, Span[]> }
const clocks = new Map<string, Clock>()

function clockFor(timeZone: string): Clock {
  const found = clocks.get(timeZone)
  if (found) return found
  if (typeof timeZone !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_+./-]*$/.test(timeZone)) {
    throw new Error('请填写有效的时区名称。')
  }
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour: '2-digit',
      timeZoneName: 'longOffset',
    })
    const clock = { formatter, days: new Map<number, Span[]>() }
    if (clocks.size >= 16) clocks.clear()
    clocks.set(timeZone, clock)
    return clock
  } catch {
    throw new Error('当前设备不支持这个时区，请检查时区名称。')
  }
}

export function validZone(zone: string): boolean {
  try {
    clockFor(zone)
    return true
  } catch {
    return false
  }
}

function readOffset(clock: Clock, at: number): number {
  const text = clock.formatter.formatToParts(at).find((p) => p.type === 'timeZoneName')?.value
  if (text === 'GMT' || text === 'UTC') return 0
  const parts = text?.match(/^(?:GMT|UTC)([+−-])(\d{1,2}):(\d{2})(?::(\d{2}))?$/)
  if (!parts) throw new Error('设备无法读取时区偏移。')
  const [, sign, h, m, s = '0'] = parts
  return (sign === '+' ? 1 : -1) * (+h * HOUR + +m * 60_000 + +s * 1000)
}

// IANA transitions have second precision. Cache ordinary days as one span;
// split a transition day at the actual change, including half-hour jumps.
function spans(clock: Clock, from: number): Span[] {
  const cached = clock.days.get(from)
  if (cached) return cached
  const until = from + DAY
  const before = readOffset(clock, from)
  const after = readOffset(clock, until - 1000)
  const result: Span[] = []
  if (before !== after) {
    let low = from
    let high = until - 1000
    while (high - low > 1000) {
      const middle = low + Math.floor((high - low) / 2000) * 1000
      if (readOffset(clock, middle) === before) low = middle
      else high = middle
    }
    result.push({ from, until: high, offset: before })
    from = high
  }
  result.push({ from, until, offset: after })
  if (clock.days.size >= 1024) clock.days.clear()
  clock.days.set(result[0].from, result)
  return result
}

function midnight(at: number) {
  return Math.floor(at / DAY) * DAY
}

function offsetAt(clock: Clock, at: number): number {
  if (!Number.isFinite(at) || at < firstYear - DAY || at >= afterLastYear + DAY)
    throw new Error('时间超出范围。')
  const ranges = spans(clock, midnight(at))
  return (at < ranges[0].until ? ranges[0] : ranges[1]).offset
}

// A local wall time is encoded on a neutral UTC grid. A real instant can
// only lie on that UTC date or one of its neighbours. Keep both sides of a fold.
function matches(clock: Clock, wall: number): number[] {
  const date = midnight(wall)
  const result: number[] = []
  for (let from = date - DAY; from <= date + DAY; from += DAY) {
    for (const span of spans(clock, from)) {
      const at = wall - span.offset
      if (span.from <= at && at < span.until) result.push(at)
    }
  }
  return result
}

function offsetText(value: number): string {
  const minutes = Math.abs(value) / 60_000
  if (!Number.isInteger(minutes)) throw new Error('历史时区偏移含秒，请改用 UTC 时间。')
  return (
    (value < 0 ? '-' : '+') +
    String(Math.floor(minutes / 60)).padStart(2, '0') +
    ':' +
    String(minutes % 60).padStart(2, '0')
  )
}

function calendarValue(text: string): number {
  const value = Date.parse(text + 'Z')
  if (
    !Number.isFinite(value) ||
    text.startsWith('0000') ||
    new Date(value).toISOString().slice(0, 19) !== text
  ) {
    throw new Error('日期或时间无效，请检查年月日和时分秒。')
  }
  return value
}

function unpack(input: string) {
  const parts = input
    .trim()
    .match(
      /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::(\d{2})(?:\.0{1,3})?)?(Z|[+-]\d{2}:?\d{2})?$/,
    )
  if (!parts) throw new Error('时间格式应为 YYYY-MM-DD HH:mm，可附秒和 UTC 偏移。')
  const [, date, minutes, seconds, suffix] = parts
  const wall = calendarValue(date + 'T' + minutes + ':' + (seconds ?? '00'))
  const precision: Instant['precision'] = seconds === undefined ? 'minute' : 'second'
  let offset: number | undefined
  if (suffix === 'Z') offset = 0
  else if (suffix) {
    const h = Number(suffix.slice(1, 3))
    const m = Number(suffix.slice(-2))
    if (h > 23 || m > 59) throw new Error('UTC 偏移无效。')
    offset = (suffix[0] === '-' ? -1 : 1) * (h * HOUR + m * 60_000)
  }
  return { wall, precision, offset }
}

export function offsetChoices(input: string, zone = ZONE): string[] {
  const { wall } = unpack(input)
  return matches(clockFor(zone), wall).map((at) => offsetText(wall - at))
}

function resolve(input: string, timeZone: string, requireLocal: boolean): Instant {
  const { wall, precision, offset } = unpack(input)
  const clock = clockFor(timeZone)
  let timestamp: number
  if (offset !== undefined) {
    timestamp = wall - offset
    const localOffset = offsetAt(clock, timestamp)
    checkYear(timestamp + localOffset)
    if (requireLocal && localOffset !== offset) {
      throw new Error('UTC 偏移与所选时区的当地时间不符。')
    }
  } else {
    const options = matches(clock, wall)
    if (options.length === 0) throw new Error('所选时区不存在这个当地时间，请核对跳时时刻。')
    if (options.length > 1) throw new Error('当地时间重复，请选择 UTC 偏移。')
    timestamp = options[0]
  }
  if (precision === 'minute' && timestamp % 60_000 !== 0) {
    throw new Error('历史时区偏移含秒，请补全秒数后再保存。')
  }
  return { timestamp, timeZone, precision }
}

// ISO imports can describe an instant observed in another time zone.
export function parseInstant(input: string, zone = ZONE): Instant {
  return resolve(input, zone, false)
}

// In the local editor an explicit offset can only disambiguate a valid wall time.
export function parseLocal(input: string, zone = ZONE): Instant {
  return resolve(input, zone, true)
}

function localText(wall: number, precision: Instant['precision']): string {
  checkYear(wall)
  return new Date(wall).toISOString().slice(0, precision === 'minute' ? 16 : 19)
}

export function formatLocal(
  at: number,
  zone = ZONE,
  precision: Instant['precision'] = 'second',
): string {
  return localText(at + offsetAt(clockFor(zone), at), precision)
}

export function formatHistoryTime(time: Instant, zone = time.timeZone): string {
  const clock = clockFor(zone)
  const offset = offsetAt(clock, time.timestamp)
  const wall = time.timestamp + offset
  const text = localText(wall, time.precision)
  return matches(clock, wall).length > 1 ? text + offsetText(offset) : text
}

export function displayTime(time: Instant | Day): string {
  return time.precision === 'date' ? time.date : formatHistoryTime(time).replace('T', ' ')
}

// A clock can even roll back into yesterday after crossing midnight. Use
// the first entry and last exit so every possible instant stays in range.
// A completely skipped date has coincident boundaries at the transition.
function dayRange(time: Day): { start: number; until: number } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(time.date)) throw new Error('日期格式应为 YYYY-MM-DD。')
  const date = calendarValue(time.date + 'T00:00:00')
  const clock = clockFor(time.timeZone)
  let start: number | undefined
  let until: number | undefined
  for (let from = date - DAY; from <= date + DAY; from += DAY) {
    for (const span of spans(clock, from)) {
      const first = Math.max(span.from, date - span.offset)
      const end = Math.min(span.until, date + DAY - span.offset)
      if (first < span.until) start ??= first
      if (end > span.from) until = end
    }
  }
  if (start === undefined || until === undefined) throw new Error('无法确定当地日期边界。')
  return { start, until }
}

export function startOfDay(time: Day): number {
  return dayRange(time).start
}

export function nextDay(time: Day): number {
  return dayRange(time).until
}

export function parseDay(input: string, zone = ZONE): Day {
  const time: Day = { date: input, timeZone: zone, precision: 'date' }
  const { start, until } = dayRange(time)
  if (start >= until) throw new Error('所选时区不存在这个日期。')
  return time
}
