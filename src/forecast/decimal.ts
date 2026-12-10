/** Keep the finite fitted rate at its round-trip decimal value when adding it to exact observed power. */
export function fraction(value: number) {
  const [mantissa, e] = String(value).split('e')
  const [integer, decimal = ''] = mantissa.split('.')
  const exponent = Number(e ?? 0) - decimal.length
  const digits = BigInt(integer + decimal)
  return {
    numerator: digits * 10n ** BigInt(Math.max(exponent, 0)),
    denominator: 10n ** BigInt(Math.max(-exponent, 0)),
  }
}
