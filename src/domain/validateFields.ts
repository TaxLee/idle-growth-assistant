import { formatLocal, startOfDay, validZone } from './time'
import type { Instant, Day } from './model'
import { units } from './workbook'

export type Fields = Record<string, unknown>
export function check(ok: unknown, hint: string): asserts ok {
  if (!ok) throw new Error(hint)
}

export function keys(row: object, names: readonly string[]) {
  for (const key of Object.keys(row)) {
    if (!names.includes(key)) throw new Error('不支持的字段「' + key + '」，请核对文件版本。')
  }
}

export function object(value: unknown, names?: readonly string[]): asserts value is Fields {
  check(
    value !== null && typeof value === 'object' && !Array.isArray(value),
    '请核对备份中的记录结构。',
  )
  const parent = Object.getPrototypeOf(value)
  check(parent === null || Object.getPrototypeOf(parent) === null, '记录必须是普通对象。')
  if (names) keys(value, names)
}

export function list(value: unknown): asserts value is unknown[] {
  check(Array.isArray(value), '备份缺少有效的数据列表。')
}

export function text(value: unknown, label: string): asserts value is string {
  check(typeof value === 'string' && value.trim(), label + '需要非空文本。')
}

export function sourceId(value: unknown): asserts value is string {
  check(typeof value === 'string' && /^[a-f0-9]{64}$/.test(value), '来源文件编号应为完整摘要。')
}

export function integer(value: unknown, label: string, min = 0): asserts value is number {
  check(
    typeof value === 'number' && Number.isSafeInteger(value) && value >= min,
    label + '需要有效整数。',
  )
}

export function tick(value: unknown): asserts value is number {
  integer(value, '记录时刻')
  check(value <= 8.64e15, '记录时刻超出范围。')
}

export function zone(value: unknown): asserts value is string {
  check(typeof value === 'string' && validZone(value), '无法识别这个时区。')
}

// Precision is a statement about the local clock. Some historic UTC offsets include seconds.
export function when(value: unknown, dateAllowed = false): asserts value is Instant | Day {
  object(value)
  const { timeZone, precision, timestamp, date } = value
  zone(timeZone)
  if (dateAllowed && precision === 'date') {
    keys(value, ['date', 'timeZone', 'precision'])
    text(date, '日期')
    startOfDay({ date, timeZone, precision })
    return
  }
  keys(value, ['timestamp', 'timeZone', 'precision'])
  check(precision === 'minute' || precision === 'second', '请核对记录的时间精度。')
  integer(timestamp, '时间戳', -8.64e15)
  check(timestamp <= 8.64e15 && timestamp % 1000 === 0, '记录时间须精确到整秒。')
  const local = formatLocal(timestamp, timeZone)
  if (precision === 'minute') check(local.endsWith(':00'), '记录不是所选时区的整分钟。')
}

export function raw(value: unknown): asserts value is string {
  check(
    typeof value === 'string' && /^(0|[1-9]\d*)$/.test(value),
    '神力和面板原值须为非负整数文本。',
  )
}

export function level(value: unknown): asserts value is string {
  check(
    typeof value === 'string' && /^[1-9]\d{0,255}$/.test(value),
    '等级须为不超过 256 位的正整数文本。',
  )
}

export function unique(ids: Set<string>, id: string) {
  check(!ids.has(id), '编号重复，请核对记录和来源。')
  ids.add(id)
}

export function json(value: string): unknown {
  try {
    return JSON.parse(value)
  } catch {
    throw new Error('草稿或冻结记录中的 JSON 无法读取。')
  }
}

export const experienceUnits: readonly string[] = units

export function localClock(value: unknown): number {
  text(value, '北京时间')
  check(/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?$/.test(value), '请核对北京时间格式。')
  const wall = value.length === 16 ? value + ':00' : value
  const time = Date.parse(wall + 'Z')
  check(
    Number.isFinite(time) && new Date(time).toISOString() === wall + '.000Z',
    '请输入有效的北京时间。',
  )
  return time - 8 * 3_600_000
}
