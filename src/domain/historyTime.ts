import type { Instant } from './history'

const clocks = new Map<string, Intl.DateTimeFormat>()

function clock(timeZone: string) {
  const existing = clocks.get(timeZone)
  if (existing) return existing
  if (!timeZone || /^[+-]/.test(timeZone))
    throw new Error('请输入有效的 IANA 时区。')
  let formatter: Intl.DateTimeFormat
  try {
    formatter = new Intl.DateTimeFormat('sv-SE', {
      timeZone,
      calendar: 'iso8601',
      numberingSystem: 'latn',
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
  } catch {
    throw new Error('无法识别历史记录的 IANA 时区。')
  }
  if (clocks.size >= 32) clocks.clear()
  clocks.set(timeZone, formatter)
  return formatter
}

export function validateTimeZone(timeZone: string) {
  clock(timeZone)
}

export function wallTime(timestamp: number, timeZone: string) {
  const parts = Object.fromEntries(
    clock(timeZone)
      .formatToParts(timestamp)
      .map((p) => [p.type, p.value]),
  )
  return (
    parts.year +
    '-' +
    parts.month +
    '-' +
    parts.day +
    'T' +
    parts.hour +
    ':' +
    parts.minute +
    ':' +
    parts.second
  )
}

export function localDate(timestamp: number, timeZone: string) {
  return wallTime(timestamp, timeZone).slice(0, 10)
}

export function normalizeDate(input: string) {
  const date = input.replaceAll('.', '-')
  const ms = Date.parse(date + 'T00:00:00Z')
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    !Number.isFinite(ms) ||
    new Date(ms).toISOString().slice(0, 10) !== date
  ) {
    throw new Error('日期无效，请核对年月日。')
  }
  return date
}

export function parseInstant(input: string, timeZone: string): Instant {
  validateTimeZone(timeZone)
  const match =
    /^(\d{4}[-.]\d\d[-.]\d\d)[ T](\d\d):(\d\d)(?::(\d\d))?(Z|[+-]\d\d:\d\d)?$/.exec(
      input,
    )
  if (
    !match ||
    Number(match[2]) > 23 ||
    Number(match[3]) > 59 ||
    Number(match[4] ?? 0) > 59
  ) {
    throw new Error('时间无效，请填写日期、时分与可选的秒。')
  }
  const wall =
    normalizeDate(match[1]) +
    'T' +
    match[2] +
    ':' +
    match[3] +
    ':' +
    (match[4] ?? '00')
  const precision = match[4] ? 'second' : 'minute'
  if (match[5]) {
    const timestamp = Date.parse(wall + match[5])
    if (
      !Number.isFinite(timestamp) ||
      (match[5] !== 'Z' && Number(match[5].slice(1, 3)) > 23)
    )
      throw new Error('UTC 偏移无效。')
    if (precision === 'minute' && !isMinuteAligned(timestamp, timeZone))
      throw new Error('该时区的历史偏移含秒，请提供精确到秒的时间。')
    return { precision, timestamp, timeZone }
  }
  // Sample offsets on both sides of the local day, then verify each candidate by round trip.
  const candidates = possibleInstants(wall, timeZone)
  if (candidates.size !== 1)
    throw new Error('该当地时间不存在或重复，请核对时区和时刻。')
  return { precision, timestamp: [...candidates][0], timeZone }
}

export function isMinuteAligned(timestamp: number, timeZone: string) {
  return wallTime(timestamp, timeZone).endsWith(':00')
}

const calendarBounds = new Map<string, { start: number; end: number }>()

/** Bounds are for comparing uncertain intervals. A date-only event retains no instant. */
export function dateBounds(date: string, timeZone: string) {
  const key = date + '|' + timeZone
  const cached = calendarBounds.get(key)
  if (cached) return cached
  const anchor = Date.parse(date + 'T00:00:00Z')
  function boundary(after: boolean) {
    let lo = anchor - 2 * 86400000
    let hi = anchor + 2 * 86400000
    while (lo < hi) {
      const mid = lo + Math.floor((hi - lo) / 2)
      const local = localDate(mid, timeZone)
      if (local < date || (after && local === date)) lo = mid + 1
      else hi = mid
    }
    return lo
  }
  const bounds = { start: boundary(false), end: boundary(true) }
  if (calendarBounds.size >= 256) calendarBounds.clear()
  calendarBounds.set(key, bounds)
  return bounds
}

function possibleInstants(wall: string, timeZone: string) {
  const utc = Date.parse(wall + 'Z')
  const candidates = new Set<number>()
  for (const hours of [-36, 0, 36]) {
    const probe = utc + hours * 3600000
    const offset = Date.parse(wallTime(probe, timeZone) + 'Z') - probe
    const candidate = utc - offset
    if (Number.isFinite(candidate) && wallTime(candidate, timeZone) === wall)
      candidates.add(candidate)
  }
  return candidates
}

export function repeatedOffsets(input: string, zone: string) {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?$/.test(input)) return
  const wall = input.length === 16 ? input + ':00' : input
  if (!Number.isFinite(Date.parse(wall + 'Z'))) return
  const instants = possibleInstants(wall, zone)
  if (instants.size < 2) return
  return [...instants]
    .sort((a, b) => a - b)
    .map((ts) => offsetText((Date.parse(wall + 'Z') - ts) / 60000))
}

function offsetText(minutes: number) {
  return (
    (minutes < 0 ? '-' : '+') +
    String(Math.floor(Math.abs(minutes) / 60)).padStart(2, '0') +
    ':' +
    String(Math.abs(minutes) % 60).padStart(2, '0')
  )
}

/** Use the plain local clock where it identifies an instant uniquely. */
export function exportTextTime(time: Instant, zone: string) {
  const wall = wallTime(time.timestamp, zone)
  const clock =
    time.precision === 'minute' && wall.endsWith(':00')
      ? wall.slice(0, 16)
      : wall
  if (possibleInstants(wall, zone).size === 1) return clock
  const minutes = (Date.parse(wall + 'Z') - time.timestamp) / 60000
  if (Number.isInteger(minutes)) return clock + offsetText(minutes)
  // Historical second-based offsets cannot be represented by ±HH:MM.
  return new Date(time.timestamp).toISOString().replace('.000Z', 'Z')
}
