import { PSM, type Worker } from 'tesseract.js'
import {
  attributeLabel,
  readAttributeValues,
  type AttributeRow,
} from './attributeScreenshot'
import {
  createScreenshotWorker,
  prepareScreenshotResources,
} from './screenshotWorker'

// Coordinates follow the portrait rebirth panel's text column. A scroll changes
// the rows' vertical position, so find each row by its blue current percentage.
function isCurrent(data: Uint8ClampedArray, index: number) {
  const blue = data[index + 2]
  return blue > 90 && blue - data[index] > 32 && blue - data[index + 1] > 10
}

function makeCanvas(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('浏览器无法读取截图。')
  return ctx
}

function attributeLines(image: ImageBitmap) {
  const scale = Math.min(
    4200 / image.height,
    Math.max(1206, Math.min(1440, image.width)) / image.width,
  )
  const width = Math.round(image.width * scale)
  const left = Math.floor(width * 0.217)
  const strip = makeCanvas(
    Math.ceil(width * 0.6) - left,
    Math.ceil(image.height * scale),
  )
  strip.drawImage(image, -left, 0, width, strip.canvas.height)
  const { data } = strip.getImageData(
    0,
    0,
    strip.canvas.width,
    strip.canvas.height,
  )
  const stride = strip.canvas.width
  const bands: { top: number; bottom: number }[] = []
  for (let y = 0; y < strip.canvas.height; y++) {
    let count = 0
    for (let x = 0; x < stride && count < 3; x++) {
      if (isCurrent(data, (y * stride + x) * 4)) count++
    }
    if (count < 3) continue
    const previous = bands.at(-1)
    if (previous && y - previous.bottom <= 2) previous.bottom = y + 1
    else bands.push({ top: y, bottom: y + 1 })
  }

  // OCR works on separate monochrome lines. Discard the gray next level,
  // parenthesized modifier, purchase cost and any partially clipped percentage.
  function mask(top: number, bottom: number, right: number, current: boolean) {
    const ctx = makeCanvas(right + 12, bottom - top + 12)
    const raster = ctx.createImageData(ctx.canvas.width, ctx.canvas.height)
    raster.data.fill(255)
    let lastInk = -1
    for (let x = 0; x < right; x++) {
      // A short title and its optional parenthesized modifier are separated
      // by a wider gap than the characters within a title.
      if (!current && lastInk >= 0 && x - lastInk > width * 0.018) break
      for (let y = top; y < bottom; y++) {
        const i = (y * stride + x) * 4
        const min = Math.min(data[i], data[i + 1], data[i + 2])
        const max = Math.max(data[i], data[i + 1], data[i + 2])
        if (current ? isCurrent(data, i) : min > 110 && max - min < 50) {
          const target = ((y - top + 6) * ctx.canvas.width + x + 6) * 4
          raster.data.fill(0, target, target + 3)
          lastInk = x
        }
      }
    }
    ctx.putImageData(raster, 0, 0)
    return ctx.canvas
  }

  const lines: { title: HTMLCanvasElement; amount: HTMLCanvasElement }[] = []
  for (const { top, bottom } of bands) {
    if (bottom - top < width * 0.018 || bottom - top > width * 0.03) continue
    const titleTop = top - Math.round(width * 0.056)
    if (titleTop < 0) continue
    // The terminal % is one wider glyph. It often OCRs as "9%" or "%6";
    // segment it before recognizing the number, accepting only a complete glyph.
    const columns = new Uint8Array(stride)
    for (let y = top; y < bottom; y++)
      for (let x = 0; x < stride; x++)
        if (isCurrent(data, (y * stride + x) * 4)) columns[x] = 1
    const end = columns.lastIndexOf(1) + 1
    const percent = columns.lastIndexOf(0, end - 1) + 1
    if (
      percent <= 0 ||
      end - percent < width * 0.02 ||
      end - percent > width * 0.029
    )
      continue
    lines.push({
      title: mask(
        titleTop,
        top - Math.round(width * 0.007),
        Math.round(width * 0.197),
        false,
      ),
      amount: mask(top, bottom, percent, true),
    })
  }
  return lines
}

async function readRows(file: File, worker: Worker, signal: AbortSignal) {
  const image = await createImageBitmap(file)
  let lines
  try {
    lines = attributeLines(image)
  } finally {
    image.close()
  }
  const rows: AttributeRow[] = []
  const sourceName =
    file.name.replace(/\p{C}/gu, ' ').trim().slice(0, 255) || '截图'
  for (const { title, amount } of lines) {
    signal.throwIfAborted()
    await worker.setParameters({
      tessedit_pageseg_mode: PSM.SINGLE_LINE,
      tessedit_char_whitelist: '',
    })
    const label = attributeLabel((await worker.recognize(title)).data.text)
    if (!label) continue
    await worker.setParameters({ tessedit_char_whitelist: '0123456789,.' })
    rows.push([
      label,
      (await worker.recognize(amount)).data.text.trim(),
      sourceName,
    ])
  }
  return rows
}

export async function recognizeAttributeScreenshots(
  files: File[],
  signal: AbortSignal,
) {
  if (files.some((file) => file.size > 32 * 1024 * 1024))
    throw new Error('请选择每张小于 32 MB 的转生面板截图。')
  try {
    await prepareScreenshotResources()
  } catch {
    throw new Error('识别资源尚未就绪。请联网后重新选择截图，或手动填写原值。')
  }
  signal.throwIfAborted()
  const worker = await createScreenshotWorker()
  try {
    const rows: AttributeRow[] = []
    for (const file of files) {
      signal.throwIfAborted()
      rows.push(...(await readRows(file, worker, signal)))
    }
    return readAttributeValues(rows)
  } finally {
    await worker.terminate()
  }
}
