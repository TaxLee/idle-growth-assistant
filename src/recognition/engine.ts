import { basePath } from '../base'
import type { Page } from 'tesseract.js'

export function waitFor<T>(
  task: Promise<T>,
  signal: AbortSignal,
  timeout?: number,
): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined
  let cancel: () => void
  return new Promise<T>((resolve, reject) => {
    cancel = () => reject(new DOMException('已取消截图识别。', 'AbortError'))
    task.then(resolve, reject)
    if (signal.aborted) return cancel()
    signal.addEventListener('abort', cancel, { once: true })
    if (timeout)
      timeoutId = setTimeout(() => reject(new Error('本机识别超时，请重试或手填。')), timeout)
  }).finally(() => {
    clearTimeout(timeoutId)
    signal.removeEventListener('abort', cancel)
  })
}

type PageData = Pick<Page, 'text' | 'confidence' | 'blocks'>
type WorkerMessage =
  | { jobId: string; status: 'resolve'; data?: PageData }
  | { jobId: string; status: 'progress' | 'reject'; data: unknown }
type CropOptions = { psm?: string; whitelist?: string; lines?: boolean }

// Tesseract.js 7 exposes its public worker handle only after initialization.
// Keep the native, single-job worker here so even the first load can be stopped.
export async function openEngine(mode: 'standard' | 'simd', signal: AbortSignal) {
  signal.throwIfAborted()
  const root: unknown = import.meta.env.VITE_OCR_ROOT
  if (typeof root !== 'string' || !/^\/assets\/ocr\/[\w-]+$/.test(root)) {
    throw new Error('未找到本机识别资源，请重新打开助手或手填。')
  }
  const directory = location.origin + basePath + root
  const core =
    mode === 'simd' ? 'tesseract-core-simd-lstm.wasm.js' : 'tesseract-core-lstm.wasm.js'
  let worker: Worker
  try {
    worker = new Worker(directory + '/worker.min.js')
  } catch (cause) {
    throw new Error('浏览器未能启动本机识别，请重新打开助手或手填。', { cause })
  }
  let serial = 0
  const close = () => worker.terminate()
  async function request(
    action: 'load' | 'loadLanguage' | 'initialize' | 'recognize',
    payload: object,
    transfer: Transferable[] = [],
  ) {
    signal.throwIfAborted()
    const jobId = String(++serial)
    const task = new Promise<PageData | undefined>((resolve, reject) => {
      const fail = () => reject(new Error('本机识别失败，请重新选择截图或手填。'))
      worker.onerror = fail
      worker.onmessageerror = fail
      worker.onmessage = ({ data }: MessageEvent<WorkerMessage>) => {
        if (data.jobId !== jobId || data.status === 'progress') return
        if (data.status === 'resolve') resolve(data.data)
        else fail()
      }
      worker.postMessage({ workerId: 'local', jobId, action, payload }, transfer)
    })
    try {
      return await waitFor(task, signal, 45000)
    } finally {
      worker.onmessage = null
      worker.onerror = null
      worker.onmessageerror = null
    }
  }
  try {
    const langs = 'chi_sim'
    await request('load', { options: { corePath: directory + '/' + core, lstmOnly: true } })
    await request('loadLanguage', {
      langs,
      options: { langPath: directory, gzip: false, cacheMethod: 'none', lstmOnly: true },
    })
    await request('initialize', { langs, oem: 1 })
  } catch (error) {
    close()
    throw error
  }

  return {
    close,
    async read(bytes: ArrayBuffer, crop: CropOptions) {
      const data = await request(
        'recognize',
        {
          image: new Uint8Array(bytes),
          options: {
            tessedit_pageseg_mode: crop.psm ?? '6',
            tessedit_char_whitelist: crop.whitelist ?? '',
          },
          output: { text: true, blocks: !!crop.lines },
        },
        [bytes],
      )
      if (!data || typeof data.text !== 'string')
        throw new Error('未能读取该区域的文字，请手填。')
      const lines = crop.lines
        ? (data.blocks ?? []).flatMap((block) =>
            block.paragraphs.flatMap((paragraph) =>
              paragraph.lines.map(({ text, bbox }) => ({ text, bbox })),
            ),
          )
        : undefined
      return { text: data.text, confidence: data.confidence, lines }
    },
  }
}
