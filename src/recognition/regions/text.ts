import type { Line, Result } from './plan'

export function compact(value: string) {
  return value.normalize('NFKC').replace(/\s+/gu, '')
}

// A missing thousands group often means the value was clipped. Validate
// separators before removing them, even for read-only evidence.
export function decimal(raw: string) {
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(raw)) return
  return raw.replaceAll(',', '')
}

export function unique(items: string[]) {
  if (items.length > 0 && items.every((item) => item === items[0])) return items[0]
}

function sameRow(a: Line, b: Line) {
  const top = Math.max(a.bbox.y0, b.bbox.y0)
  const bottom = Math.min(a.bbox.y1, b.bbox.y1)
  const h = Math.max(a.bbox.y1 - a.bbox.y0, b.bbox.y1 - b.bbox.y0)
  return h > 0 && bottom - top >= h * 0.5
}

/** Tesseract may emit the label and value as separate blocks in sparse mode. */
export function positioned(lines: Line[]): Line[] {
  const sorted = lines.slice().sort((a, b) => a.bbox.y0 - b.bbox.y0)
  const groups: Line[][] = []
  for (const line of sorted) {
    const group = groups.at(-1)
    if (group && sameRow(group[0], line)) group.push(line)
    else groups.push([line])
  }

  return groups.map((group) => ({
    text: group
      .sort((a, b) => a.bbox.x0 - b.bbox.x0)
      .map((line) => line.text.trim())
      .join(' '),
    bbox: {
      x0: group[0].bbox.x0,
      x1: group[group.length - 1].bbox.x1,
      y0: Math.min(...group.map((line) => line.bbox.y0)),
      y1: Math.max(...group.map((line) => line.bbox.y1)),
    },
  }))
}

export function rows(result: Result): string[] {
  return result.lines?.length
    ? positioned(result.lines).map((line) => line.text)
    : result.text.split(/\r?\n/)
}
