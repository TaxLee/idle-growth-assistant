import { problem } from '../../app/files'
import { defaults, type Mode, type Options, type Query } from '../../domain/forecast'
import { minimumLevel, parseLevel, parsePower } from '../../domain/power'
import { offsetChoices, parseLocal } from '../../domain/time'

export type View = 'main' | 'query' | 'custom'
type Fields = Record<string, string>
export const modes: Record<Mode, string> = {
  AUTO: '自动估算',
  MANUAL_SCENARIO: '手动假设速度',
  RECENT: '近期趋势',
  SEGMENT_AVG: '本段平均速度',
  HISTORICAL: '同环境历史速度',
  AUTO_BASELINE: '原自动策略',
  LATEST_ADJACENT: '最近相邻速度中位数',
  UNIMODAL_TAIL: '单峰速度尾段',
}
export const settings = {
  windowHours: '使用最近多少小时的记录',
  minSpanHours: '最短观测跨度（小时）',
  minPairMinutes: '排除不超过几分钟的间隔',
  staleHours: '多久没记等级就提醒（小时）',
}
export const defaultRange = {
  windowHours: String(defaults.windowHours),
  minSpanHours: String(defaults.minSpanHours),
  minPairMinutes: String(defaults.minPairMinutes),
  staleHours: String(defaults.staleHours),
}
export const baseOptions = { mode: 'AUTO', manualRate: '', ...defaultRange }

export function selectedKind(view: View, kind?: string) {
  if (view === 'main' || kind === 'level') return 'level'
  if (kind === 'power') return 'power'
  if (view === 'query' || kind === 'time') return 'time'
  return 'level'
}

function decimal(input: string, label: string, zero = false) {
  const value = input
    .trim()
    .replace(/[０-９．]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
  const n = Number(value)
  if (
    !/^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value) ||
    !Number.isFinite(n) ||
    (!zero && n <= 0)
  ) {
    throw Error(label + '必须为' + (zero ? '非负' : '大于零的') + '有限数字')
  }
  return value
}

function positive(input: string, label: string, zero = false) {
  return Number(decimal(input, label, zero))
}

function manualRate(input: string) {
  const text = decimal(input, '手动假设速率')
  const rate = Number(text)
  if (String(rate) === text) return rate
  // Legacy drafts accept scientific notation. Shift the decimal point without
  // converting the mantissa to a float, so the last raw-power digit survives.
  const [mantissa, exponent] = text.split(/e/i)
  if (exponent === undefined) return text
  const [whole, fraction = ''] = mantissa.split('.')
  const digits = whole + fraction
  const point = whole.length + Number(exponent)
  const expanded =
    point <= 0
      ? '0.' + '0'.repeat(-point) + digits
      : point >= digits.length
        ? digits.padEnd(point, '0')
        : digits.slice(0, point) + '.' + digits.slice(point)
  const normalized = expanded.replace(/^0+(?=\d)/, '')
  return String(rate) === normalized ? rate : normalized
}

function readOptions(fields: Fields): Options {
  const values = { ...baseOptions, ...fields }
  const mode = (Object.keys(modes) as Mode[]).find((key) => key === values.mode)
  if (!mode) throw Error('请选择有效的估算方式。')
  // Manual v15 receipts also encode sampling metadata. Keep valid historical values
  // for identity, but a dormant invalid draft must not block a user-supplied rate.
  function sample(key: 'windowHours' | 'minSpanHours' | 'minPairMinutes') {
    try {
      return positive(values[key], settings[key], key === 'minPairMinutes')
    } catch (error) {
      if (mode !== 'MANUAL_SCENARIO') throw error
      return defaults[key]
    }
  }
  return {
    mode,
    windowHours: sample('windowHours'),
    minSpanHours: sample('minSpanHours'),
    minPairMinutes: sample('minPairMinutes'),
    staleHours: positive(values.staleHours, settings.staleHours),
    manualRateAaPerDay: mode === 'MANUAL_SCENARIO' ? manualRate(values.manualRate) : undefined,
  }
}

export function offsets(at: string, zone: string): string[] {
  try {
    return offsetChoices(at, zone)
  } catch {
    return []
  } // The selected time is validated by parseLocal on the result path.
}

export function readInputs(
  view: View,
  fields: Fields,
  goal: string,
  zone: string,
): { query?: Query; options: Options } {
  const options = view === 'custom' ? readOptions(fields) : {}
  switch (selectedKind(view, fields.kind)) {
    case 'level':
      return {
        query: goal.trim() ? { kind: 'level', level: parseLevel(goal).toString() } : undefined,
        options,
      }
    case 'power': {
      if (!fields.power?.trim()) return { options }
      if (fields.power.length > 1024) throw Error('请缩短目标神力输入。')
      const raw = parsePower(fields.power, fields.unit ?? 'AA')
      return { query: { kind: 'power', powerRaw: raw.toString() }, options }
    }
    case 'time': {
      if (fields.timeInput === 'at') {
        if (!fields.at) return { options }
        const offset = offsets(fields.at, zone).length > 1 ? (fields.offset ?? '') : ''
        return {
          query: { kind: 'time', timestamp: parseLocal(fields.at + offset, zone).timestamp },
          options,
        }
      }
      return {
        query: { kind: 'hours', hours: positive(fields.hours ?? '24', '小时数', true) },
        options,
      }
    }
  }
}

export type Request = { query?: Query; target?: string; issue?: string; options: Options }

export function resolveInputs(view: View, fields: Fields, goal: string, zone: string): Request {
  try {
    const { query, options } = readInputs(view, fields, goal, zone)
    const target =
      query?.kind === 'level'
        ? query.level
        : query?.kind === 'power'
          ? minimumLevel(BigInt(query.powerRaw)).toString()
          : undefined
    return { query, options, target }
  } catch (error) {
    return { issue: problem(error), options: {} }
  }
}
