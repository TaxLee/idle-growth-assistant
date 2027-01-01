import { basePath } from '../base'
export type Engine = 'standard' | 'simd'
type Asset = { path: string; bytes: number; sha256: string }
export type Plan = {
  name: string
  shared: Asset[]
  standard: Asset
  simd: Asset
}

function isAsset(value: unknown): value is Asset {
  return (
    typeof value === 'object' &&
    value !== null &&
    'path' in value &&
    typeof value.path === 'string' &&
    'bytes' in value &&
    typeof value.bytes === 'number' &&
    Number.isSafeInteger(value.bytes) &&
    value.bytes > 0 &&
    'sha256' in value &&
    typeof value.sha256 === 'string' &&
    /^[a-f0-9]{64}$/.test(value.sha256)
  )
}

// The worker can be newer than the page. Never download an engine for a
// different release or trust a URL provided by a message.
export function readPlan(value: unknown, root: string): Plan | undefined {
  if (
    !/^\/assets\/ocr\/[\w-]+$/.test(root) ||
    !Array.isArray(value) ||
    value.length !== 4 ||
    !value.every(isAsset)
  )
    return
  const lookup = (file: string) => value.find((item) => item.path === root + '/' + file)
  const worker = lookup('worker.min.js')
  const language = lookup('chi_sim.traineddata')
  const standard = lookup('tesseract-core-lstm.wasm.js')
  const simd = lookup('tesseract-core-simd-lstm.wasm.js')
  if (!worker || !language || !standard || !simd) return
  return {
    name: basePath + 'growth-ledger:ocr:' + root.split('/').pop(),
    shared: [worker, language],
    standard,
    simd,
  }
}

export function preferredEngine(): Engine {
  // A single function returning v128 via i8x16.splat. No OCR code is run.
  const module = new Uint8Array([
    0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 8, 1, 6, 0, 65, 0, 253,
    15, 11,
  ])
  return typeof WebAssembly !== 'undefined' && WebAssembly.validate(module)
    ? 'simd'
    : 'standard'
}

async function intact(cache: Cache, asset: Asset) {
  const response = await cache.match(basePath + asset.path)
  if (
    !response ||
    response.status !== 200 ||
    response.redirected ||
    (response.url && new URL(response.url).origin !== location.origin)
  )
    return false
  const bytes = await response.arrayBuffer()
  if (bytes.byteLength !== asset.bytes) return false
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return (
    Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('') === asset.sha256
  )
}

async function missing(cache: Cache, assets: Asset[]) {
  const checks = await Promise.all(assets.map((asset) => intact(cache, asset)))
  return assets.filter((_, i) => !checks[i])
}

export async function inspect(group: Plan, engine: Engine): Promise<Engine | undefined> {
  if (!(await caches.has(group.name))) return
  const cache = await caches.open(group.name)
  if ((await missing(cache, group.shared)).length) return
  if (await intact(cache, group[engine])) return engine
  if (engine === 'simd' && (await intact(cache, group.standard))) return 'standard'
}

function request(asset: Asset, signal?: AbortSignal) {
  const bytes = asset.sha256.match(/../g)?.map((part) => parseInt(part, 16)) ?? []
  return new Request(location.origin + basePath + asset.path, {
    integrity: 'sha256-' + btoa(String.fromCharCode(...bytes)),
    cache: 'no-store',
    credentials: 'omit',
    mode: 'same-origin',
    redirect: 'error',
    headers: { 'X-Growth-Prepare': '1' },
    signal,
  })
}

// Fetch directly so an outgoing document can cancel its own requests,
// including while it is waiting for the browser's cross-tab lock.
async function acquire(cache: Cache, assets: Asset[], signal?: AbortSignal) {
  signal?.throwIfAborted()
  const files = await Promise.all(
    assets.map(async (asset) => {
      const response = await fetch(request(asset, signal))
      if (response.status !== 200) throw Error('识别资源下载失败。')
      return { asset, response }
    }),
  )
  signal?.throwIfAborted()
  await Promise.all(
    files.map(({ asset, response }) => cache.put(basePath + asset.path, response)),
  )
}

async function install(group: Plan, engine: Engine, signal?: AbortSignal) {
  let selected = engine
  for (let attempt = 0; attempt < 2; attempt++) {
    signal?.throwIfAborted()
    const cache = await caches.open(group.name)
    const gap = await missing(cache, [...group.shared, group[selected]])
    if (!gap.length) return selected
    // Keep the verified worker and dictionary if only the fast engine fails.
    // A failed common file cannot be repaired by changing engines.
    const shared = gap.filter((asset) => asset !== group[selected])
    if (shared.length) await acquire(cache, shared, signal)
    if (gap.includes(group[selected])) {
      try {
        await acquire(cache, [group[selected]], signal)
      } catch (error) {
        signal?.throwIfAborted()
        if (selected !== 'simd') throw error
        selected = 'standard'
        if (!(await intact(cache, group.standard)))
          await acquire(cache, [group.standard], signal)
      }
    }
    if ((await inspect(group, selected)) === selected) return selected
  }
  throw Error('浏览器未能保留识别缓存。请清理可用空间后重试。')
}

// One deadline covers both the cross-tab queue and the network request.
// Only the job owns the timer. Cancelling it must leave the caller's controller usable.
async function prepare(group: Plan, engine: Engine, parent?: AbortSignal): Promise<Engine> {
  parent?.throwIfAborted()
  const controller = new AbortController()
  const { signal } = controller
  const cancel = () => controller.abort(parent?.reason)
  parent?.addEventListener('abort', cancel, { once: true })
  const timer = setTimeout(
    () => controller.abort(new DOMException('识别资源准备超时，请重试。', 'TimeoutError')),
    120_000,
  )
  const aborted = new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
  })
  // Release an acquired lock as well if a pending cache operation ignores cancellation.
  const run = () => Promise.race([install(group, engine, signal), aborted])
  try {
    if (!navigator.locks) return await run()
    return await Promise.race([navigator.locks.request(group.name, { signal }, run), aborted])
  } finally {
    clearTimeout(timer)
    parent?.removeEventListener('abort', cancel)
  }
}

const jobs = new Map<string, Promise<Engine>>()
export function download(group: Plan, engine: Engine, signal?: AbortSignal): Promise<Engine> {
  const name = group.name + ':' + engine
  const existing = jobs.get(name)
  if (existing) return existing
  const job = prepare(group, engine, signal).finally(() => jobs.delete(name))
  jobs.set(name, job)
  return job
}
