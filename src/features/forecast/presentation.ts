import { grouped } from '../../domain/power'
import { DAY, displayTime, HOUR } from '../../domain/time'

export function levelText(level: string, initial: boolean) {
  const value = BigInt(level)
  if (initial && value >= 100_000n) return '约 ' + grouped((value + 5000n) / 10000n) + ' 万级'
  return (initial ? '约 ' : '') + grouped(value) + ' 级'
}

export function rateText(rate: number, initial: boolean) {
  return (initial ? '约 ' : '') + Number(rate.toPrecision(initial ? 2 : 6)) + ' AA/天'
}

export function elapsed(ms: number, initial = false) {
  if (ms <= 0) return '0 小时'
  if (ms < 60_000) return '不到 1 分钟'
  if (ms < HOUR) return '约 ' + Math.round(ms / 60_000) + ' 分钟'
  const long = ms >= 3 * DAY
  const value = ms / (long ? DAY : HOUR)
  return '约 ' + Number(value.toFixed(initial ? 0 : 1)) + (long ? ' 天' : ' 小时')
}

export function moment(at: number, timeZone: string) {
  try {
    return displayTime({
      timestamp: at,
      timeZone,
      precision: at % 60_000 ? 'second' : 'minute',
    })
  } catch {
    return '时间超出显示范围'
  }
}

export function elapsedTarget(origin: number, asOf: number, at?: number) {
  return at !== undefined && at > origin && at <= asOf
}

export function differenceText(source: string, difference: string) {
  const delta = BigInt(difference)
  if (delta === 0n) return source + '与预测一致'
  return (
    source +
    '比预测' +
    (delta > 0n ? '高 ' : '低 ') +
    grouped(delta > 0n ? delta : -delta) +
    ' 级'
  )
}

export function arrival(at: number, origin: number, zone: string) {
  const stamp = moment(at, zone)
  if (!/^\d{4}-/.test(stamp)) return stamp
  const duration = at - origin
  if (duration >= 3 * DAY) return stamp.slice(0, 10) + ' 左右'
  const offset = stamp.match(/[+-]\d{2}:\d{2}$/)?.[0] ?? ''
  if (duration < HOUR || offset) return stamp.slice(0, 16) + offset + ' 左右'
  return stamp.slice(0, 13) + ' 时左右'
}
