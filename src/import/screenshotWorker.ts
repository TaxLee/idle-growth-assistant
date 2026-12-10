import { createWorker, OEM } from 'tesseract.js'
import workerPath from 'tesseract.js/dist/worker.min.js?url'
import corePath from 'tesseract.js-core/tesseract-core-lstm.wasm.js?url'
import chinese from '@tesseract.js-data/chi_sim/4.0.0_best_int/chi_sim.traineddata.gz?url'
import { waitForOfflineSetup } from '../pwa/client'

export async function prepareScreenshotResources() {
  if (!import.meta.env.PROD) return
  await waitForOfflineSetup()
  if (!navigator.serviceWorker?.controller) return
  // The service worker commits all OCR resources before answering this request.
  const response = await fetch(workerPath)
  if (!response.ok) throw new Error('截图识别资源下载失败')
}

export function createScreenshotWorker() {
  const modelURL = new URL(chinese, window.location.href)
  return createWorker('chi_sim', OEM.LSTM_ONLY, {
    langPath: new URL('.', modelURL).href,
    gzip: modelURL.pathname.endsWith('.gz'),
    corePath,
    workerPath,
    workerBlobURL: false,
    cacheMethod: 'none',
    errorHandler: () => {},
  })
}
