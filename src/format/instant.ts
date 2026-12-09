import type { Instant } from '../domain/history'
import { wallTime } from '../domain/historyTime'

export function formatInstant(time: Instant, displayZone: string) {
  return wallTime(time.timestamp, displayZone)
    .slice(0, time.precision === 'second' ? 19 : 16)
    .replace('T', ' ')
}
