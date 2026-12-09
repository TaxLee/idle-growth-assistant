import { powerUnits } from '../domain/power'

export function formatGamePower(raw: bigint, digits = 3): string {
  if (raw < 0n) throw new RangeError('原始神力不能为负数。')
  if (!Number.isInteger(digits) || digits < 0 || digits > 93)
    throw new RangeError('显示精度须为 0 至 93 的整数。')
  if (raw < 1_000_000n) return raw.toLocaleString('zh-CN')
  let divisor = 1n
  let unit = ''
  for (const [name, scale] of powerUnits) {
    if (raw < scale) break
    unit = name
    divisor = scale
  }
  const precision = 10n ** BigInt(digits)
  const rounded = (raw * precision + divisor / 2n) / divisor
  const decimals = digits
    ? '.' + String(rounded % precision).padStart(digits, '0')
    : ''
  return `${rounded / precision}${decimals} ${unit}`
}

export const formatScenarioPower = formatGamePower

/** C12:C14 use the workbook's thousands-of-raw-power basis before scaling. */
export function formatWorkbookDailyRate(aa: number) {
  const raw = aa * 1e18
  if (raw < 1000) {
    const precision =
      raw > 0 && raw < 0.001
        ? { maximumSignificantDigits: 3 }
        : { minimumFractionDigits: 3, maximumFractionDigits: 3 }
    return raw.toLocaleString('zh-CN', precision) + ' 原始神力/天'
  }
  let scale = 1000
  let unit = '千原始神力'
  for (const [name, divisor] of powerUnits) {
    if (!name) continue
    if (raw < Number(divisor)) break
    scale = Number(divisor)
    unit = name
  }
  return (
    (aa / (scale / 1e18)).toLocaleString('zh-CN', {
      minimumFractionDigits: 3,
      maximumFractionDigits: 3,
    }) +
    ' ' +
    unit +
    '/天'
  )
}
