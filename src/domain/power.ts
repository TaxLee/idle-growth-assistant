// Only the published game units are valid. The first multiplier is 10⁶, not 10³.
export const powerUnits: readonly string[] = Object.freeze([
  'K',
  'M',
  'B',
  'T',
  ...Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ', (letter) => letter + letter),
])
const scales = powerUnits.map((unit, index) => ({
  unit,
  divisor: 1_000_000n * 1000n ** BigInt(index),
}))
const maxLevelDigits = 256

// Convert only full-width field characters. Whole-string NFKC would turn 1² into 12.
function normalize(input: string): string {
  return input
    .trim()
    .replace(/[０-９Ａ-Ｚ，．]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
}

function digits(input: string, label: string): string {
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(input)) {
    throw new RangeError(label + '需填写整数，千分位逗号后应有三位数字')
  }
  return input.replaceAll(',', '')
}

export function parseLevel(input: string): bigint {
  const text = normalize(input)
  const number = digits(text.endsWith('级') ? text.slice(0, -1).trimEnd() : text, '等级')
  if (number.length > maxLevelDigits) throw new RangeError('等级最多可填写 256 位')
  const level = BigInt(number)
  if (level === 0n) throw new RangeError('等级必须是正整数')
  return level
}

export function cube(value: string | bigint): bigint {
  const level = typeof value === 'string' ? parseLevel(value) : value
  if (level <= 0n) throw new RangeError('等级必须是正整数')
  return level ** 3n
}

/** Largest integer whose cube does not exceed the available raw power. */
export function integerCubeRoot(power: bigint): bigint {
  if (power < 0n) throw new RangeError('神力不能为负数')
  if (power < 2n) return power
  // Start above the root. The integer Newton steps decrease until the floor is reached.
  let estimate = 1n << BigInt(Math.ceil(power.toString(2).length / 3))
  for (;;) {
    const next = (2n * estimate + power / (estimate * estimate)) / 3n
    if (next >= estimate) return estimate
    estimate = next
  }
}

/** A target needs the first positive level reaching it, including an already covered budget. */
export function minimumLevel(power: bigint): bigint {
  return power === 0n ? 1n : integerCubeRoot(power - 1n) + 1n
}

export function parsePower(value: string, unit?: string): bigint {
  const parsed = /^([\d,]+)(?:\.(\d+))?\s*([A-Z]*)$/.exec(normalize(value))
  if (!parsed) throw new RangeError('请填写非负神力数值和已确认的单位')
  const [, integral, fraction = '', suffix] = parsed
  if (suffix && unit !== undefined) throw new RangeError('已选择神力单位，请只填写数值')
  const symbol = unit === undefined ? suffix : normalize(unit)
  const factor = symbol ? scales.find((scale) => scale.unit === symbol)?.divisor : 1n
  if (!factor) throw new RangeError('神力单位待核实，请选择已有单位')

  const whole = BigInt(digits(integral, '神力')) * factor
  if (!fraction) return whole
  const decimalPlaces = factor.toString().length - 1
  if (/[1-9]/.test(fraction.slice(decimalPlaces))) {
    throw new RangeError('换算后的原始神力必须是整数')
  }
  if (decimalPlaces === 0) return whole
  return whole + BigInt(fraction.slice(0, decimalPlaces).padEnd(decimalPlaces, '0'))
}

// Limiting significant digits would also round exact bigints.
const thousands = new Intl.NumberFormat('en-US', { maximumFractionDigits: 20 })

export function grouped(value: number | bigint | string): string {
  if (typeof value !== 'string') {
    if (typeof value === 'number' && !Number.isFinite(value))
      throw new RangeError('数值超出范围')
    return thousands.format(value)
  }
  const parts = /^([+-]?)([\d,]+)(\.\d+)?$/.exec(normalize(value))
  if (!parts) throw new RangeError('请填写有效数字')
  const [, sign, integral, decimal = ''] = parts
  return sign + thousands.format(BigInt(digits(integral, '数值'))) + decimal
}

export function formatPower(power: string | bigint, places = 3): string {
  if (!Number.isInteger(places) || places < 0 || places > 100) {
    throw new RangeError('神力展示小数位数应为 0 至 100 的整数')
  }
  if (typeof power === 'string' && !/^-?\d+$/.test(power))
    throw new RangeError('原始神力必须是整数')
  const raw = BigInt(power)
  const magnitude = raw < 0n ? -raw : raw
  // Choose the unit before rounding so the display never implies crossing a threshold.
  const scale = scales.findLast(({ divisor }) => magnitude >= divisor)
  if (!scale) return grouped(raw)
  const decimal = 10n ** BigInt(places)
  const rounded = (magnitude * decimal + scale.divisor / 2n) / scale.divisor
  const fraction = places ? '.' + (rounded % decimal).toString().padStart(places, '0') : ''
  return (raw < 0n ? '-' : '') + grouped(rounded / decimal) + fraction + ' ' + scale.unit
}
