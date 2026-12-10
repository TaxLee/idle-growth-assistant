import { localDate, parseInstant } from '../domain/historyTime'
import { dayMs } from './rates'
import type { Window } from './schedule'

// Inclusive endpoints. A repeated or nonexistent window boundary is ambiguous.
export function operationWindows(
  anchor: number,
  horizon: number,
  zone: string,
  daily?: [string, string],
): Window[] {
  if (!daily) return [{ start: 0, end: horizon }]
  const [open, close] = daily
  if (
    ![open, close].every((t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t)) ||
    open === close
  )
    throw Error('请填写不同的每日开始、结束时分。')
  const first =
    Date.parse(localDate(anchor, zone) + 'T00:00:00Z') -
    (close < open ? dayMs : 0)
  const last = Date.parse(localDate(anchor + horizon, zone) + 'T00:00:00Z')
  const windows: Window[] = []
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10)
  for (let date = first; date <= last; date += dayMs) {
    const start = parseInstant(day(date) + 'T' + open, zone).timestamp - anchor
    const end =
      parseInstant(day(date + (close < open ? dayMs : 0)) + 'T' + close, zone)
        .timestamp - anchor
    if (end >= 0 && start <= horizon)
      windows.push({ start: Math.max(0, start), end: Math.min(horizon, end) })
  }
  return windows
}
