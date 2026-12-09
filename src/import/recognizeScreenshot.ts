import { createWorker, OEM, PSM } from 'tesseract.js'
import workerPath from 'tesseract.js/dist/worker.min.js?url'
import corePath from 'tesseract.js-core/tesseract-core-lstm.wasm.js?url'
import chinese from '@tesseract.js-data/chi_sim/4.0.0_best_int/chi_sim.traineddata.gz?url'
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
) {
  if (file.size > 32 * 1024 * 1024) throw new Error('请选择小于 32 MB 的截图。')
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
  const modelURL = new URL(chinese, window.location.href)
  const worker = await createWorker('chi_sim', OEM.LSTM_ONLY, {
    langPath: new URL('.', modelURL).href,
    gzip: modelURL.pathname.endsWith('.gz'),
    corePath,
    workerPath,
    workerBlobURL: false,
    cacheMethod: 'none',
    errorHandler: () => {},
  })
  try {
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT })
    const { data } = await worker.recognize(card)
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
