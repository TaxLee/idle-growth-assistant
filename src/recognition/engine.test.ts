import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { openEngine } from './engine'

const root = '/assets/ocr/a1b2'
const origin = 'https://local.test'
const stop = vi.fn()
type Command = { action: string; jobId: string; payload: unknown }
const calls: Command[] = []
const starts: string[] = []
let pause = ''
let rejected = ''
class LocalWorker {
  constructor(url: string) {
    starts.push(url)
  }
  onmessage?: (event: { data: unknown }) => void
  postMessage(command: Command) {
    calls.push(command)
    if (pause === command.action) return
    const send = (status: string, data: unknown) =>
      this.onmessage?.({ data: { jobId: command.jobId, status, data } })
    queueMicrotask(() => {
      send('progress', { progress: 0.2 })
      if (rejected === command.action) send('reject', 'failure')
      else
        send(
          'resolve',
          command.action === 'recognize'
            ? {
                text: '等级 123',
                confidence: 97,
                blocks: [
                  {
                    paragraphs: [
                      {
                        lines: [{ text: '等级 123', bbox: { x0: 0, x1: 40, y0: 34, y1: 52 } }],
                      },
                    ],
                  },
                ],
              }
            : undefined,
        )
    })
  }
  terminate = stop
}

beforeEach(() => {
  vi.stubEnv('VITE_OCR_ROOT', root)
  vi.stubGlobal('location', { origin })
  vi.stubGlobal('Worker', LocalWorker)
  starts.length = calls.length = 0
  pause = rejected = ''
  stop.mockClear()
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

it.each(['simd', 'standard'] as const)(
  '仅使用已选的同源资源组 %s，不另开字库缓存，按要求返回行位置',
  async (mode) => {
    const engine = await openEngine(mode, new AbortController().signal)
    const read = await engine.read(new ArrayBuffer(2), {
      lines: true,
      psm: '7',
      whitelist: '123',
    })
    engine.close()
    expect(starts).toEqual([origin + root + '/worker.min.js'])
    expect(calls.map((c) => c.action)).toEqual([
      'load',
      'loadLanguage',
      'initialize',
      'recognize',
    ])
    const filename =
      mode === 'simd' ? 'tesseract-core-simd-lstm.wasm.js' : 'tesseract-core-lstm.wasm.js'
    expect(calls[0].payload).toMatchObject({
      options: { corePath: origin + root + '/' + filename },
    })
    expect(calls[1].payload).toMatchObject({
      langs: 'chi_sim',
      options: { langPath: origin + root, gzip: false, cacheMethod: 'none' },
    })
    expect(calls[2].payload).toMatchObject({ langs: 'chi_sim', oem: 1 })
    expect(calls[3].payload).toMatchObject({
      output: { blocks: true, text: true },
      options: { tessedit_pageseg_mode: '7', tessedit_char_whitelist: '123' },
    })
    expect(read).toMatchObject({
      text: '等级 123',
      confidence: 97,
      lines: [{ text: '等级 123', bbox: { y0: 34 } }],
    })
    expect(stop).toHaveBeenCalledTimes(1)
  },
)

it('路径被误配为外部资源时不创建线程', async () => {
  vi.stubEnv('VITE_OCR_ROOT', '//another.test/pkg')
  await expect(openEngine('standard', new AbortController().signal)).rejects.toThrow(/本机/)
  expect(starts).toEqual([])
})

it('加载字库失败终止线程，并提示可以手填', async () => {
  rejected = 'loadLanguage'
  await expect(openEngine('standard', new AbortController().signal)).rejects.toThrow(/手填/)
  expect(stop).toHaveBeenCalledTimes(1)
})

it('初始化还在进行也可立即取消', async () => {
  pause = 'load'
  const control = new AbortController()
  const pending = openEngine('simd', control.signal)
  control.abort()
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  expect(stop).toHaveBeenCalledTimes(1)
  expect(calls.map((c) => c.action)).toEqual(['load'])
})

it('线程无响应时释放等待，允许玩家重试', async () => {
  vi.useFakeTimers()
  pause = 'initialize'
  const result = expect(openEngine('standard', new AbortController().signal)).rejects.toThrow(
    /超时/,
  )
  await vi.advanceTimersByTimeAsync(120_000)
  await result
  expect(stop).toHaveBeenCalledTimes(1)
})

it('浏览器拒绝创建工作线程时说明手填入口', async () => {
  vi.stubGlobal(
    'Worker',
    class {
      constructor() {
        throw new DOMException('worker disabled', 'SecurityError')
      }
    },
  )
  await expect(openEngine('standard', new AbortController().signal)).rejects.toThrow(/手填/)
})
