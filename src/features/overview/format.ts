import { grouped, parseLevel } from '../../domain/power'
import { HOUR, displayTime } from '../../domain/time'

export function period(ms: number) {
  if (ms >= HOUR) return Math.round((ms * 10) / HOUR) / 10 + ' 小时'
  return exactTime(ms)
}

export function exactTime(ms: number) {
  const seconds = Math.floor(ms / 1000)
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const rest = seconds % 60
  if (ms > 0 && !seconds) return '不足 1 秒'
  return (
    [
      hours ? hours + ' 小时' : '',
      minutes ? minutes + (rest ? ' 分' : ' 分钟') : '',
      rest ? rest + ' 秒' : '',
    ]
      .filter(Boolean)
      .join(' ') || '0 秒'
  )
}

export function stamp(at: number, zone: string) {
  return displayTime({
    timestamp: at,
    timeZone: zone,
    precision: at % 60000 === 0 ? 'minute' : 'second',
  })
}

export function briefLevel(value: bigint) {
  if (value < 10000n || value % 100n !== 0n) return grouped(value) + ' 级'
  const tail = String((value % 10000n) / 100n)
    .padStart(2, '0')
    .replace(/0+$/, '')
  return grouped(value / 10000n) + (tail ? '.' + tail : '') + ' 万级'
}

export function validGoal(value?: string) {
  if (!value) return
  try {
    return parseLevel(value)
  } catch {
    return
  }
}

export function declineLink(id: string, slot: string) {
  return '/records?from=overview&decline=' + encodeURIComponent(id) + '&slot=' + slot
}
export function historyLink(id: string, slot: string) {
  return '/records?record=' + encodeURIComponent(id) + '&slot=' + slot + '#history'
}
