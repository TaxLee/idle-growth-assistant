/** 计算观测等级对应的理论神力原始值。 */
export function powerFromLevel(level: bigint): bigint {
  if (level <= 0n) {
    throw new RangeError('等级必须为正整数。')
  }

  return level ** 3n
}

/** 数据录入限制仅用于控制单条输入大小，领域运算仍使用任意精度整数。 */
export const maxLevelDigits = 256

export function parseLevel(text: string): bigint {
  const value = text.trim().replace(/\s*级$/, '')
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(value)) {
    throw new RangeError('等级必须为正整数，千位分隔请使用英文逗号。')
  }
  const digits = value.replaceAll(',', '')
  if (digits.length > maxLevelDigits)
    throw new RangeError('等级最多支持 256 位数字。')
  const level = BigInt(digits)
  if (level === 0n) throw new RangeError('等级必须为正整数。')
  return level
}

/** 返回满足 L³ ≤ raw 的最大非负整数。 */
export function integerCubeRoot(raw: bigint): bigint {
  if (raw < 0n) throw new RangeError('原始神力不能为负数。')
  if (raw < 2n) return raw
  let low = 0n
  let high = 1n << BigInt(Math.ceil(raw.toString(2).length / 3))
  while (high - low > 1n) {
    const mid = (low + high) / 2n
    if (mid ** 3n > raw) high = mid
    else low = mid
  }
  return low
}

const unitNames = [
  'K',
  'M',
  'B',
  'T',
  ...Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ', (c) => c + c),
]
export const powerUnits: ReadonlyMap<string, bigint> = new Map([
  ['', 1n],
  ...unitNames.map((name, index): [string, bigint] => [
    name,
    10n ** BigInt(6 + 3 * index),
  ]),
])

/** 从明确单位的十进制输入还原整数神力，不能表示为整数的输入会报错。 */
export function parseGamePower(input: string): bigint {
  const match = /^(\d+)(?:\.(\d+))?\s*([A-Za-z]*)$/.exec(input.trim())
  if (!match) throw new RangeError('请填写非负神力数值及有效单位。')
  const [, whole, fraction = '', unit] = match
  const scale = powerUnits.get(unit)
  if (!scale) throw new RangeError('未知的神力单位。')
  const digits = whole + fraction
  if (digits.length > 3 * maxLevelDigits) throw new RangeError('神力输入过长。')
  const divisor = 10n ** BigInt(fraction.length)
  const numerator = BigInt(digits) * scale
  if (numerator % divisor !== 0n) throw new RangeError('原始神力必须为整数。')
  return numerator / divisor
}
