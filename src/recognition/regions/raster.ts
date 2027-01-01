import { separatePercent } from './suffix'
import type { Region, RegionId } from './plan'

function ink(id: Exclude<RegionId, 'panel'>, r: number, g: number, b: number) {
  const min = Math.min(r, g, b)
  switch (id) {
    case 'card':
      return min > 185 && Math.max(r, g, b) - min < 37
    case 'rate':
      return r > 139 && g > 118 && b > 70 && r >= b
    case 'stage':
      return r > 116 && g > 35 && b < 69 && r > g * 1.25 && r < g * 2.8
    case 'correction':
      return min > 70
  }
}

/** One byte per pixel. White background, dark glyphs for the LSTM engine. */
export function raster(id: RegionId, pixels: Uint8ClampedArray) {
  const gray = new Uint8ClampedArray(pixels.length / 4)
  for (let i = 0, j = 0; i < pixels.length; i += 4, j++) {
    if (pixels[i + 3] <= 127) gray[j] = 255
    // Blue digits and white titles share a dark background. Preserve their
    // edges and decimal separators for the recognizer's local threshold.
    else if (id === 'panel') gray[j] = 255 - Math.max(pixels[i], pixels[i + 1], pixels[i + 2])
    else gray[j] = ink(id, pixels[i], pixels[i + 1], pixels[i + 2]) ? 0 : 255
  }
  return gray
}

interface Monochrome {
  width: number
  height: number
  data: Uint8ClampedArray
}

// The battle effects and progress bars beside the banner are not characters.
// Isolate the densest horizontal line of matching ink with a white margin.
function textBand(input: Monochrome): Monochrome {
  const { width, height, data } = input
  const counts = new Uint32Array(height)
  let peak = 0
  for (let row = 0; row < height; row++) {
    for (let x = 0; x < width; x++) if (!data[row * width + x]) counts[row]++
    if (counts[row] > counts[peak]) peak = row
  }
  let top = peak,
    bottom = peak
  while (top > 0 && counts[top - 1] > width * 0.02) top--
  while (bottom + 1 < height && counts[bottom + 1] > width * 0.02) bottom++
  const margin = 9
  const w = width + 2 * margin,
    h = bottom - top + 1 + 2 * margin
  const output = new Uint8ClampedArray(w * h).fill(255)
  for (let row = top; row <= bottom; row++) {
    output.set(data.subarray(row * width, (row + 1) * width), (row - top + margin) * w + margin)
  }
  return { width: w, height: h, data: output }
}

export function mask(
  region: Region,
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
): Monochrome {
  const input = { data: raster(region.id, pixels), width, height }
  if (region.id === 'panel') separatePercent(pixels, input.data, width, height)
  const source = region.psm === '7' ? textBand(input) : input
  const zoom = region.zoom
  if (zoom === 1) return source
  const w = source.width * zoom,
    h = source.height * zoom
  const output = new Uint8ClampedArray(w * h)
  for (let row = 0; row < h; row++) {
    const start = Math.floor(row / zoom) * source.width
    for (let x = 0; x < w; x++) output[row * w + x] = source.data[start + Math.floor(x / zoom)]
  }
  return { width: w, height: h, data: output }
}

export function prepare(source: CanvasImageSource, region: Region): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  const width = Math.max(1, Math.round(region.width * region.sampleScale))
  const height = Math.max(1, Math.round(region.height * region.sampleScale))
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('浏览器无法读取截图，请改为手填。')
  context.drawImage(
    source,
    region.x,
    region.y,
    region.width,
    region.height,
    0,
    0,
    width,
    height,
  )
  const pixels = context.getImageData(0, 0, width, height).data
  const mono = mask(region, pixels, width, height)
  canvas.width = mono.width
  canvas.height = mono.height
  const target = context.createImageData(mono.width, mono.height)
  for (let i = 0, j = 0; i < mono.data.length; i++, j += 4) {
    target.data[j] = target.data[j + 1] = target.data[j + 2] = mono.data[i]
    target.data[j + 3] = 255
  }
  context.putImageData(target, 0, 0)
  return canvas
}
