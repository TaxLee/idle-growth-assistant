import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { readPlan, inspect, download, preferredEngine } from './resources'
import { Site, hash, origin } from './testing'

const root = '/assets/ocr/0123456789ab'
const [thread, language, standard, simd] = [
  'worker.min.js',
  'chi_sim.traineddata',
  'tesseract-core-lstm.wasm.js',
  'tesseract-core-simd-lstm.wasm.js',
].map((file) => root + '/' + file)
const assets = [thread, language, standard, simd].map((path) => ({
  path,
  sha256: hash(path),
  bytes: path.length,
}))
function plan() {
  const value = readPlan(assets, root)
  if (!value) throw Error('测试清单缺失')
  return value
}
let site: Site
beforeEach(() => {
  site = new Site()
  for (const entry of assets) site.files.set(entry.path, entry.path)
  vi.stubGlobal('caches', site.storage)
  vi.stubGlobal('fetch', (...args: Parameters<typeof fetch>) => site.network(...args))
  vi.stubGlobal('location', new URL(origin))
})
afterEach(() => vi.unstubAllGlobals())

it('严格匹配工作线程、模型、两种引擎及完整性摘要，不接受外站或混合版本', () => {
  expect(plan()).toBeDefined()
  expect(readPlan(assets.slice(1), root)).toBeUndefined()
  expect(readPlan([...assets, assets[1]], root)).toBeUndefined()
  expect(
    readPlan(
      assets.map((item) => ({ ...item, sha256: 'empty' })),
      root,
    ),
  ).toBeUndefined()
  expect(readPlan(assets, root + '2')).toBeUndefined()
  expect(
    readPlan(
      assets.map((item) => ({ ...item, path: 'https://other.invalid' + item.path })),
      root,
    ),
  ).toBeUndefined()
  expect(preferredEngine()).toBe('simd')
})
it('提前选图与后台共用三个下载，重新打开不下载，普通引擎立即可用，按需只补加速引擎', async () => {
  const group = plan()
  expect(await inspect(group, 'simd')).toBeUndefined()
  const results = await Promise.all([download(group, 'standard'), download(group, 'standard')])
  expect(results).toEqual(['standard', 'standard'])
  expect(site.downloads.sort()).toEqual([thread, language, standard].sort())
  site.online = false
  site.downloads = []
  expect(await inspect(group, 'simd')).toBe('standard')
  expect(await download(group, 'standard')).toBe('standard')
  expect(site.downloads).toEqual([])
  site.online = true
  expect(await download(group, 'simd')).toBe('simd')
  expect(site.downloads).toEqual([simd])
  expect(await inspect(group, 'standard')).toBe('standard')
})
it('不接收损坏字库，校验后整组可用，识别缓存被驱逐时只补缺失项', async () => {
  const group = plan()
  site.files.set(language, 'invalid')
  await expect(download(group, 'simd')).rejects.toThrow()
  expect(await inspect(group, 'simd')).toBeUndefined()
  site.files.set(language, language)
  site.downloads = []
  await download(group, 'simd')
  expect(site.downloads.sort()).toEqual([thread, language, simd].sort())
  const cache = await site.storage.open('growth-ledger:ocr:0123456789ab')
  await cache.put(language, new Response('bad'))
  expect(await inspect(group, 'simd')).toBeUndefined()
  site.downloads = []
  await download(group, 'simd')
  expect(site.downloads).toEqual([language])
})
it('下载中被回收后至多重试一次，持续驱逐时明确失败，后续可手动重试', async () => {
  const group = plan()
  const network = site.network
  site.network = async (...args) => {
    site.caches.clear()
    return network(...args)
  }
  await expect(download(group, 'simd')).rejects.toThrow(/缓存/)
  expect(site.downloads).toHaveLength(6)
  site.network = network
  site.caches.clear()
  expect(await download(group, 'simd')).toBe('simd')
})

it.each(['损坏', '不可用'])(
  '加速引擎%s时只改取普通引擎，保留已核验的公共资源',
  async (reason) => {
    const group = plan()
    if (reason === '损坏') site.files.set(simd, 'invalid')
    else site.files.delete(simd)
    expect(await download(group, 'simd')).toBe('standard')
    expect(await inspect(group, 'simd')).toBe('standard')
    expect(site.downloads.sort()).toEqual([thread, language, standard, simd].sort())
    site.files.set(simd, simd)
    site.downloads = []
    expect(await download(group, 'simd')).toBe('simd')
    expect(site.downloads).toEqual([simd])
  },
)

it('两种引擎都不完整时不能宣告识别就绪，后续只补缺少的引擎', async () => {
  const group = plan()
  site.files.delete(standard)
  site.files.set(simd, 'bad')
  await expect(download(group, 'simd')).rejects.toThrow()
  expect(await inspect(group, 'simd')).toBeUndefined()
  site.files.set(standard, standard)
  site.downloads = []
  expect(await download(group, 'simd')).toBe('standard')
  expect(site.downloads).toEqual([simd, standard])
})

it('排队等待同源缓存锁时页面已退出，拿到锁后不再下载', async () => {
  const controller = new AbortController()
  let queue: AbortSignal | undefined
  let enter!: () => void
  const barrier = new Promise<void>((resolve) => {
    enter = resolve
  })
  vi.stubGlobal('navigator', {
    locks: {
      async request(
        _name: string,
        options: { signal: AbortSignal },
        run: () => Promise<string>,
      ) {
        queue = options.signal
        await barrier
        return run()
      },
    },
  })
  const pending = download(plan(), 'simd', controller.signal)
  expect(queue?.aborted).toBe(false)
  controller.abort()
  expect(queue?.aborted).toBe(true)
  expect(queue?.reason).toBe(controller.signal.reason)
  enter()
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  expect(site.downloads).toEqual([])
})

it.each(['等待缓存锁', '下载识别资源'])(
  '%s超过 120 秒即中止，同页可重新准备',
  async (stage) => {
    vi.useFakeTimers()
    const external = new AbortController()
    const signals: AbortSignal[] = []
    const stuck = (signal: AbortSignal) => {
      signals.push(signal)
      return new Promise<never>((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      })
    }
    try {
      if (stage === '等待缓存锁')
        vi.stubGlobal('navigator', {
          locks: {
            request: (_name: string, { signal }: { signal: AbortSignal }) => stuck(signal),
          },
        })
      else vi.stubGlobal('fetch', (input: Request) => stuck(input.signal))
      const group = plan()
      const first = download(group, 'simd', external.signal)
      expect(download(group, 'simd')).toBe(first)
      const outcome = first.catch((cause: unknown) => cause)
      await vi.advanceTimersByTimeAsync(119_999)
      expect(signals.length).toBe(stage === '等待缓存锁' ? 1 : 2)
      expect(signals.every((s) => !s.aborted)).toBe(true)
      await vi.advanceTimersByTimeAsync(1)
      expect(signals.every((s) => s.aborted)).toBe(true)
      expect(external.signal.aborted).toBe(false)
      expect(await outcome).toMatchObject({ name: 'TimeoutError' })
      vi.stubGlobal('navigator', {})
      vi.stubGlobal('fetch', site.network)
      expect(await download(group, 'simd')).toBe('simd')
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      external.abort()
      vi.useRealTimers()
    }
  },
)
