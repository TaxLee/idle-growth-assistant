import { displayTime } from '../../domain/time'

export function clock(timestamp: number | null | undefined, timeZone: string) {
  if (timestamp == null) return '—'
  try {
    return displayTime({ timestamp, timeZone, precision: 'second' })
  } catch {
    return '超出日期范围'
  }
}

export function minutes(ms: number | null, direction = false) {
  if (ms === null) return '—'
  const value = Math.abs(ms) / 60_000
  const prefix = direction && ms !== 0 ? (ms < 0 ? '早 ' : '晚 ') : ''
  return prefix + (value > 0 && value < 0.01 ? '<0.01' : value.toFixed(2))
}

export function percent(ratio: number | null) {
  return ratio === null ? '—' : (ratio * 100).toFixed(1) + '%'
}
