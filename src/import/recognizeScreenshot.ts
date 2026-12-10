import { PSM } from 'tesseract.js'
import {
  createScreenshotWorker,
  prepareScreenshotResources,
} from './screenshotWorker'
import { parse } from 'exifr'
import {
  screenshotLevel,
  screenshotTime,
  screenshotExpRate,
} from './screenshot'

function crop(
  image: ImageBitmap,
  x: number,
  y: number,
  width: number,
  height: number,
) {
  const canvas = document.createElement('canvas')
  canvas.width = 620
  canvas.height = Math.max(
    1,
    Math.min(
      620,
      Math.round((620 * image.height * height) / (image.width * width)),
    ),
  )
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('浏览器无法读取截图。')
  ctx.drawImage(
    image,
    image.width * x,
    image.height * y,
    image.width * width,
    image.height * height,
    0,
    0,
    canvas.width,
    canvas.height,
  )
  return canvas
}

export async function recognizeScreenshot(
  file: File,
  uploaded: number,
  zone: string,
  signal?: AbortSignal,
) {
  if (file.size > 32 * 1024 * 1024) throw new Error('请选择小于 32 MB 的截图。')
  try {
    await prepareScreenshotResources()
  } catch {
    throw new Error('截图识别资源尚未就绪，请联网后重新选择截图。')
  }
  signal?.throwIfAborted()
  const image = await createImageBitmap(file)
  let card, rate
  try {
    card = crop(image, 0.6, 0.018, 0.4, 0.14)
    rate = crop(image, 0, 0.53, 0.39, 0.073)
  } finally {
    image.close()
  }
  const tags = await parse(file, { reviveValues: false, gps: false }).catch(
    () => undefined,
  )
  const time = screenshotTime(tags ?? {}, file.lastModified, uploaded, zone)
  const worker = await createScreenshotWorker()
  try {
    signal?.throwIfAborted()
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT })
    const { data } = await worker.recognize(card)
    signal?.throwIfAborted()
    const income = await worker.recognize(rate)
    return {
      raw: [data.text.trim(), income.data.text.trim()].join('\n'),
      level: screenshotLevel(data.text),
      expRate: screenshotExpRate(income.data.text),
      preview: card.toDataURL(),
      ratePreview: rate.toDataURL(),
      time,
    }
  } finally {
    await worker.terminate()
  }
}
