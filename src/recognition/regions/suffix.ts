type Span = { start: number; end: number; size: number }

function spans(length: number, ink: (index: number) => boolean): Span[] {
  const groups: Span[] = []
  for (let index = 0; index < length; index++) {
    if (!ink(index)) continue
    const last = groups.at(-1)
    if (last && last.end === index) {
      last.end++
      last.size++
    } else groups.push({ start: index, end: index + 1, size: 1 })
  }
  return groups
}

/**
 * The Chinese recognizer can split the blue % glyph into extra digits.
 * Suppress that glyph only after a visible decimal point and two digits.
 * Do not guess at any of the digits in the returned text.
 */
export function separatePercent(
  pixels: Uint8ClampedArray,
  gray: Uint8ClampedArray,
  width: number,
  height: number,
) {
  const blue = new Uint8Array(width * height)
  for (let i = 0, j = 0; j < blue.length; i += 4, j++) {
    if (
      pixels[i + 3] > 127 &&
      pixels[i + 2] - pixels[i] >= 25 &&
      pixels[i + 1] >= 90 &&
      pixels[i + 2] >= 140
    )
      blue[j] = 1
  }
  const rows = spans(height, (y) => blue.subarray(y * width, (y + 1) * width).includes(1))
  for (const row of rows) {
    const columns = spans(width, (x) => {
      for (let y = row.start; y < row.end; y++) if (blue[y * width + x]) return true
      return false
    })
    if (columns.length < 5) continue
    const [point, tenths, hundredths, sign] = columns.slice(-4)
    const h = row.size
    if (
      sign.size < h * 0.72 ||
      sign.size > h * 1.35 ||
      point.size > h * 0.34 ||
      sign.size <= Math.max(tenths.size, hundredths.size)
    )
      continue
    const baseline = Math.floor(row.start + h * 0.5)
    let decimalPoint = true
    for (let y = row.start; y < baseline; y++) {
      if (blue.subarray(y * width + point.start, y * width + point.end).includes(1))
        decimalPoint = false
    }
    if (!decimalPoint) continue
    for (let y = row.start; y < row.end; y++)
      gray.fill(255, y * width + sign.start, y * width + sign.end)
  }
}
