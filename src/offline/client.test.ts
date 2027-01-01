import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Site, hash, origin } from './testing'

const root = '/assets/ocr/current'
const version = 'a'.repeat(64)
const manifest = [
  'worker.min.js',
  'chi_sim.traineddata',
  'tesseract-core-lstm.wasm.js',
  'tesseract-core-simd-lstm.wasm.js',
]
  .map((file) => root + '/' + file)
  .map((path) => ({ path, sha256: hash(path), bytes: path.length }))
const reload = vi.fn()
const check = vi.fn()
let site: Site
let visible: EventTarget
let service: ReturnType<typeof services>
let windowEvents: EventTarget
let result: { version: string; ready: boolean; update: boolean; ocr: typeof manifest }
let claims: number
function services(siteOrigin = origin) {
  const worker = Object.assign(new EventTarget(), {
    scriptURL: siteOrigin + '/sw.js',
    state: 'activated',
    postMessage(data: { type: string }, [port]: MessagePort[]) {
      if (data.type === 'CLAIM_WINDOW') {
        claims++
        container.controller = worker
        container.dispatchEvent(new Event('controllerchange'))
        port.postMessage({ claimed: true })
      } else port.postMessage(result)
    },
  })
  const registration = Object.assign(new EventTarget(), { active: worker, update: check })
  const container = Object.assign(new EventTarget(), {
    controller: worker as typeof worker | null,
    ready: Promise.resolve(registration),
    register: vi.fn(async () => registration),
  })
  return container
}

beforeEach(() => {
  vi.resetModules()
  reload.mockReset()
  check.mockReset()
  site = new Site()
  claims = 0
  for (const { path } of manifest) site.files.set(path, path)
  result = { version, ready: true, update: false, ocr: manifest }
  visible = Object.assign(new EventTarget(), {
    readyState: 'complete',
    visibilityState: 'visible',
    querySelector: () => ({ content: version }),
  })
  windowEvents = new EventTarget()
  service = services()
  vi.stubEnv('PROD', true)
  vi.stubEnv('VITE_OCR_ROOT', root)
  vi.stubGlobal('window', windowEvents)
  vi.stubGlobal('document', visible)
  vi.stubGlobal('navigator', { serviceWorker: service, onLine: true })
  vi.stubGlobal('location', { origin, reload })
  vi.stubGlobal('caches', site.storage)
  vi.stubGlobal('fetch', (...args: Parameters<typeof fetch>) => site.network(...args))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})
it.each([false, true])(
  '快速切页时收到接管应答仍没有控制器，有限重试后可恢复，连续错过 %s',
  async (missBoth) => {
    const registration = await service.ready
    service.controller = null
    registration.active.state = 'activating'
    const real = registration.active.postMessage
    let missed = 0
    registration.active.postMessage = (message, ports) => {
      if (message.type === 'CLAIM_WINDOW' && missed < (missBoth ? 2 : 1)) {
        missed++
        registration.active.state = 'activated'
        ports[0].postMessage({ claimed: true })
        return
      }
      real(message, ports)
    }
    const client = await import('./client')
    client.startOffline()
    if (missBoth) {
      await vi.waitFor(() => expect(client.offlineStatus().baseError).toMatch(/重新打开/))
      expect(site.downloads).toEqual([])
      expect(claims).toBe(0)
      await client.checkUpdates()
    }
    await vi.waitFor(() => expect(client.offlineStatus().ocrReady).toBe(true))
    expect(missed).toBe(missBoth ? 2 : 1)
    expect(claims).toBe(1)
    expect(client.offlineStatus().baseError).toBeUndefined()
    expect(site.downloads).toHaveLength(3)
    expect(reload).not.toHaveBeenCalled()
  },
)
it('登记卡住时由已激活的同源版本接管，基础与识别状态分开核对', async () => {
  service.controller = null
  service.register.mockImplementation(() => new Promise(() => {}))
  const client = await import('./client')
  client.startOffline()
  await vi.waitFor(() => expect(client.offlineStatus().ocrReady).toBe(true))
  expect(claims).toBe(1)
  expect(client.offlineStatus().ready).toBe(true)
  expect(site.downloads).toHaveLength(3)
  site.caches.clear()
  await client.checkResources()
  expect(client.offlineStatus().ocrReady).toBe(false)
  expect(client.offlineStatus().ready).toBe(true)
  expect(site.downloads).toHaveLength(3)
  await client.prepareOcr()
  expect(client.offlineStatus().ocrReady).toBe(true)
})
it('基础包尚未核验通过时不预载，前台复查后与首次选图共用下载', async () => {
  result.ready = false
  const client = await import('./client')
  client.startOffline()
  await vi.waitFor(() => expect(check).toHaveBeenCalled())
  expect(site.downloads).toEqual([])
  result.ready = true
  visible.dispatchEvent(new Event('visibilitychange'))
  await vi.waitFor(() => expect(client.offlineStatus().ready).toBe(true))
  await Promise.all([client.prepareOcr(), client.prepareOcr()])
  expect(site.downloads).toHaveLength(3)
  expect(client.offlineStatus().engine).toBe('simd')
})
it('已确认操作全部完成才刷新，失败会中止当前请求，重复释放不影响其他操作', async () => {
  result.update = true
  result.version = 'b'.repeat(64)
  const client = await import('./client')
  client.startOffline()
  await vi.waitFor(() => expect(client.offlineStatus().update).toBe(true))
  const release = client.protect('识别')
  const save = client.protect('本机写入')
  client.requestRefresh()
  expect(client.offlineStatus().pending).toBe(true)
  release()
  release()
  expect(reload).not.toHaveBeenCalled()
  save(false)
  expect(client.offlineStatus().pending).toBe(false)
  expect(reload).not.toHaveBeenCalled()
  const next = client.protect()
  client.requestRefresh()
  next()
  const late = client.protect()
  expect(reload).not.toHaveBeenCalled()
  late()
  await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
})
it('仅后台准备识别包时不阻碍更新，保持已缓存的普通引擎可直接使用', async () => {
  result.update = true
  result.version = 'b'.repeat(64)
  const network = site.network
  let resume!: () => void
  const block = new Promise<void>((resolve) => {
    resume = resolve
  })
  site.network = async (...args) => {
    await block
    return network(...args)
  }
  const cache = await site.storage.open('growth-ledger:ocr:current')
  for (const file of manifest.slice(0, 3)) await cache.put(file.path, new Response(file.path))
  const client = await import('./client')
  client.startOffline()
  await vi.waitFor(() => expect(client.offlineStatus().preparing).toBe(true))
  await client.prepareOcr()
  expect(client.offlineStatus().engine).toBe('standard')
  client.requestRefresh()
  await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
  resume()
  await vi.waitFor(() => expect(client.offlineStatus().preparing).toBe(false))
})
it('断网重开仍核对本机识别资源，不触发网络请求', async () => {
  vi.stubGlobal('navigator', { serviceWorker: service, onLine: false })
  site.online = false
  const cache = await site.storage.open('growth-ledger:ocr:current')
  for (const item of manifest) await cache.put(item.path, new Response(item.path))
  const client = await import('./client')
  client.startOffline()
  await vi.waitFor(() => expect(client.offlineStatus().ocrReady).toBe(true))
  expect(client.offlineStatus().ready).toBe(true)
  expect(service.register).not.toHaveBeenCalled()
  await client.prepareOcr()
  expect(site.downloads).toHaveLength(0)
})
function loopback() {
  const local = 'http://127.0.0.1:5183'
  service = services(local)
  site = new Site(local)
  for (const { path } of manifest) site.files.set(path, path)
  vi.stubGlobal('caches', site.storage)
  vi.stubGlobal('navigator', { serviceWorker: service, onLine: false })
  vi.stubGlobal('location', { origin: local, reload })
  const probe = vi.fn(async () => {
    if (!site.online) throw Error('服务已关闭')
    return new Response('ok')
  })
  vi.stubGlobal('fetch', (...args: Parameters<typeof fetch>) =>
    args[1]?.method === 'HEAD' ? probe() : site.network(...args),
  )
  return probe
}
it.each([true, false])(
  '系统报告断网时仍能连接回环预览，已有控制线程 %s',
  async (controlled) => {
    loopback()
    const registration = await service.ready
    if (!controlled) {
      service.controller = null
      service.ready = new Promise(() => {})
    }
    const client = await import('./client')
    client.startOffline()
    if (controlled) await vi.waitFor(() => expect(check).toHaveBeenCalledTimes(1))
    else {
      await vi.waitFor(() => expect(service.register).toHaveBeenCalledTimes(1))
      service.controller = registration.active
      service.dispatchEvent(new Event('controllerchange'))
    }
    expect(client.offlineStatus().online).toBe(true)
    await vi.waitFor(() => expect(client.offlineStatus().ocrReady).toBe(true))
    expect(site.downloads).toHaveLength(3)
  },
)
it('系统断网且回环预览已关闭时保持本机核对，不循环下载，主动检查可恢复', async () => {
  const probe = loopback()
  site.online = false
  const client = await import('./client')
  client.startOffline()
  await vi.waitFor(() => expect(client.offlineStatus().ready).toBe(true))
  expect(client.offlineStatus().online).toBe(false)
  expect(probe).toHaveBeenCalledTimes(1)
  expect(check).not.toHaveBeenCalled()
  expect(site.downloads).toHaveLength(0)
  const { OfflinePanel } = await import('./panel')
  const panel = renderToStaticMarkup(createElement(OfflinePanel))
  expect(panel).toContain('<button type="button">检查更新</button>')
  expect(panel).toContain('重新准备')
  site.online = true
  await client.checkUpdates()
  await vi.waitFor(() => expect(client.offlineStatus().ocrReady).toBe(true))
  expect(probe).toHaveBeenCalledTimes(2)
  expect(check).toHaveBeenCalledTimes(1)
})
it('外网断开时本机仍可达，资源未备齐会继续补全', async () => {
  const probe = loopback()
  vi.stubGlobal('navigator', { serviceWorker: service, onLine: true })
  const client = await import('./client')
  client.startOffline()
  await vi.waitFor(() => expect(client.offlineStatus().ocrReady).toBe(true))
  expect(probe).not.toHaveBeenCalled()
  const cache = await site.storage.open('growth-ledger:ocr:current')
  await cache.delete(manifest[1].path)
  await client.checkResources()
  expect(client.offlineStatus().ocrReady).toBe(false)
  site.downloads = []
  vi.stubGlobal('navigator', { serviceWorker: service, onLine: false })
  windowEvents.dispatchEvent(new Event('offline'))
  await vi.waitFor(() => expect(client.offlineStatus().ocrReady).toBe(true))
  expect(probe).toHaveBeenCalledTimes(1)
  expect(site.downloads).toEqual([manifest[1].path])
})
it('冷启动时加速引擎损坏，预载与提前选图共用普通引擎，断网仍可识别', async () => {
  site.files.set(manifest[3].path, 'invalid')
  const client = await import('./client')
  client.startOffline()
  await expect(client.prepareOcr()).resolves.toBeUndefined()
  expect(client.offlineStatus()).toMatchObject({ engine: 'standard', ocrReady: true })
  expect(site.downloads.sort()).toEqual(manifest.map(({ path }) => path).sort())
  site.online = false
  vi.stubGlobal('navigator', { serviceWorker: service, onLine: false })
  windowEvents.dispatchEvent(new Event('offline'))
  await expect(client.prepareOcr()).resolves.toBeUndefined()
  expect(site.downloads).toHaveLength(4)
})
it.each(['offline', 'beforeunload', 'pagehide'])(
  '等待资源时发生 %s，取消未完成下载且不再切换引擎',
  async (reason) => {
    const network = site.network
    const pending: AbortSignal[] = []
    let release!: () => void
    const barrier = new Promise<void>((resolve) => {
      release = resolve
    })
    site.network = async (input, init) => {
      if (input instanceof Request) pending.push(input.signal)
      await barrier
      if (input instanceof Request) input.signal.throwIfAborted()
      return network(input, init)
    }
    const client = await import('./client')
    client.startOffline()
    await vi.waitFor(() => expect(pending).toHaveLength(2))
    windowEvents.dispatchEvent(new Event(reason))
    release()
    await vi.waitFor(() => expect(client.offlineStatus().preparing).toBe(false))
    expect(pending.every((signal) => signal.aborted)).toBe(true)
    expect(site.downloads).toEqual([])
    expect(client.offlineStatus().ocrReady).toBe(false)
    windowEvents.dispatchEvent(
      reason === 'offline'
        ? new Event('online')
        : Object.assign(new Event('pageshow'), { persisted: true }),
    )
    await vi.waitFor(() => expect(client.offlineStatus().ocrReady).toBe(true))
    expect(site.downloads).toHaveLength(3)
  },
)
it('预备中尝试离开页面但取消导航，停止旧请求后可在当前窗口重新准备', async () => {
  const client = await import('./client')
  client.startOffline()
  const leaving = new Event('beforeunload', { cancelable: true })
  windowEvents.dispatchEvent(leaving)
  expect(leaving.defaultPrevented).toBe(false)
  await vi.waitFor(() => expect(client.offlineStatus().ready).toBe(true))
  expect(site.downloads).toEqual([])
  expect(client.offlineStatus().ocrReady).toBe(false)
  windowEvents.dispatchEvent(new Event('keydown'))
  await vi.waitFor(() => expect(client.offlineStatus().ocrReady).toBe(true))
  expect(site.downloads).toHaveLength(3)
})
it('在校验结果返回前离开页面，不发起后台下载', async () => {
  const client = await import('./client')
  client.startOffline()
  windowEvents.dispatchEvent(new Event('pagehide'))
  await vi.waitFor(() => expect(client.offlineStatus().ready).toBe(true))
  expect(site.downloads).toEqual([])
})
it('旧页和窗口标记已丢失时提示保存后重开，不提供可能回退的刷新', async () => {
  Object.assign(result, { version: 'b'.repeat(64), ready: false, reopen: true, ocr: undefined })
  const client = await import('./client')
  client.startOffline()
  await vi.waitFor(() => expect(client.offlineStatus().baseError).toMatch(/保存.*重新打开/))
  client.requestRefresh()
  expect(client.offlineStatus().update).toBe(false)
  expect(reload).not.toHaveBeenCalled()
  const { UpdateNotice } = await import('./panel')
  const notice = renderToStaticMarkup(createElement(UpdateNotice))
  expect(notice).toContain('请先保存，再重新打开助手')
  expect(notice).not.toContain('刷新更新')
})
it('自动准备已回退到普通引擎，反复选图不重复下载损坏包，恢复联网时再升级', async () => {
  site.files.delete(manifest[3].path)
  const client = await import('./client')
  client.startOffline()
  await vi.waitFor(() => expect(client.offlineStatus().ocrReady).toBe(true))
  expect(client.offlineStatus().engine).toBe('standard')
  site.downloads = []
  for (let index = 0; index < 6; index++) await client.prepareOcr()
  expect(site.downloads).toEqual([])
  site.files.set(manifest[3].path, manifest[3].path)
  windowEvents.dispatchEvent(new Event('online'))
  await vi.waitFor(() => expect(client.offlineStatus().engine).toBe('simd'))
  expect(site.downloads).toEqual([manifest[3].path])
})
it('控制中登记失败不影响预备，主动更新成功后撤销错误提示', async () => {
  service.register.mockRejectedValueOnce(Error('本次登记失败'))
  const client = await import('./client')
  client.startOffline()
  await vi.waitFor(() => expect(client.offlineStatus().ocrReady).toBe(true))
  expect(client.offlineStatus().updateError).toMatch(/无法检查更新/)
  await client.checkUpdates()
  expect(check).toHaveBeenCalled()
  expect(client.offlineStatus().updateError).toBeUndefined()
})
it('恢复联网时只补缺少的文件，服务器暂未就绪时仅重试一次', async () => {
  const net = site.network
  const language = manifest[1].path
  let fail = false
  site.network = async (input, init) => {
    if (fail && input instanceof Request && input.url.endsWith(language)) {
      fail = false
      site.downloads.push(language)
      throw Error('服务尚未恢复')
    }
    return net(input, init)
  }
  const client = await import('./client')
  client.startOffline()
  await vi.waitFor(() => expect(client.offlineStatus().ocrReady).toBe(true))
  const cache = await site.storage.open('growth-ledger:ocr:current')
  await cache.delete(language)
  site.downloads = []
  fail = true
  windowEvents.dispatchEvent(new Event('online'))
  // Download start precedes cache verification and the ready notification.
  await vi.waitFor(
    () => {
      expect(site.downloads).toHaveLength(2)
      expect(client.offlineStatus().ocrReady).toBe(true)
    },
    { timeout: 2500 },
  )
  expect(site.downloads).toEqual([language, language])
})
it('暂存中的刷新可取消，保护结束也不再刷新', async () => {
  result.update = true
  result.version = 'b'.repeat(64)
  const client = await import('./client')
  client.startOffline()
  await vi.waitFor(() => expect(client.offlineStatus().update).toBe(true))
  const release = client.protect('备份预览')
  client.requestRefresh()
  expect(client.offlineStatus().waitingFor).toBe('备份预览')
  client.cancelRefresh()
  release()
  expect(client.offlineStatus().pending).toBe(false)
  expect(reload).not.toHaveBeenCalled()
})
it('首次安装被浏览器拒绝，下次检查重新登记，不向无效版本发更新请求', async () => {
  const installing = Object.assign(new EventTarget(), { state: 'installing' })
  const stale = Object.assign(new EventTarget(), { active: null, installing, update: check })
  const register = vi.fn(async () => stale)
  const standalone = Object.assign(new EventTarget(), {
    controller: null,
    register,
    ready: new Promise(() => {}),
  })
  vi.stubGlobal('navigator', { serviceWorker: standalone, onLine: true })
  const client = await import('./client')
  client.startOffline()
  await vi.waitFor(() => expect(client.offlineStatus().checking).toBe(true))
  installing.state = 'redundant'
  installing.dispatchEvent(new Event('statechange'))
  expect(client.offlineStatus().baseError).toMatch(/下载失败/)
  await client.checkUpdates()
  expect(register).toHaveBeenCalledTimes(2)
  expect(check).not.toHaveBeenCalled()
})
it('收到其他版本识别清单时基础功能可用，选图立即提示，无下载', async () => {
  result.ocr = manifest.map((file) => ({
    ...file,
    path: file.path.replace('/current/', '/another/'),
  }))
  const client = await import('./client')
  client.startOffline()
  await vi.waitFor(() => expect(client.offlineStatus().ready).toBe(true))
  expect(client.offlineStatus().ocrError).toMatch(/识别资源/)
  await expect(client.prepareOcr()).rejects.toThrow(/识别资源/)
  expect(site.downloads).toHaveLength(0)
})
it('安装按钮只响应浏览器提供的安装邀请，重复点击不会重复弹窗', async () => {
  const client = await import('./client')
  client.startOffline()
  const prompt = vi.fn()
  const invite = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
    prompt,
  })
  windowEvents.dispatchEvent(invite)
  expect(invite.defaultPrevented).toBe(true)
  expect(client.offlineStatus().installable).toBe(true)
  await client.installApp()
  await client.installApp()
  expect(prompt).toHaveBeenCalledTimes(1)
  windowEvents.dispatchEvent(new Event('appinstalled'))
  expect(client.offlineStatus().standalone).toBe(true)
  expect(client.offlineStatus().installable).toBe(false)
  await vi.waitFor(() => expect(client.offlineStatus().ocrReady).toBe(true))
})
it('同版本基础包只缺图标，离线时仍可直接使用核对过的完整识别包', async () => {
  vi.stubGlobal('navigator', { serviceWorker: service, onLine: false })
  site.online = false
  result.ready = false
  const cache = await site.storage.open('growth-ledger:ocr:current')
  for (const file of manifest) await cache.put(file.path, new Response(file.path))
  const client = await import('./client')
  client.startOffline()
  await vi.waitFor(() => expect(client.offlineStatus().baseError).toBeTruthy())
  await client.checkResources()
  expect(client.offlineStatus().ocrReady).toBe(true)
  await expect(client.prepareOcr()).resolves.toBeUndefined()
  expect(client.offlineStatus().ready).toBe(false)
  expect(site.downloads).toHaveLength(0)
})
it('旧页面缓存不全时仍允许切换已校验的新版', async () => {
  result.ready = false
  result.update = true
  result.version = 'b'.repeat(64)
  const client = await import('./client')
  client.startOffline()
  await vi.waitFor(() => expect(client.offlineStatus().baseError).toBeTruthy())
  expect(client.offlineStatus().update).toBe(true)
  client.requestRefresh()
  await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
})
it('识别下载期间更换控制线程，只要仍确认原页面同组资源就继续，不打断玩家核对', async () => {
  const network = site.network
  let resume!: () => void
  const block = new Promise<void>((resolve) => {
    resume = resolve
  })
  site.network = async (...args) => {
    await block
    return network(...args)
  }
  const client = await import('./client')
  client.startOffline()
  await vi.waitFor(() => expect(client.offlineStatus().preparing).toBe(true))
  const selection = client.prepareOcr()
  await client.checkResources()
  service.controller = services().controller
  result.version = 'b'.repeat(64)
  result.update = true
  service.dispatchEvent(new Event('controllerchange'))
  await vi.waitFor(() => expect(client.offlineStatus().update).toBe(true))
  resume()
  await expect(selection).resolves.toBeUndefined()
  expect(site.downloads).toHaveLength(3)
})

it('新版本安装完仍在等待会再请求激活，持续卡住时可重新检查，绝不强制刷新', async () => {
  const client = await import('./client')
  client.startOffline()
  await vi.waitFor(() => expect(client.offlineStatus().ready).toBe(true))
  const registration = await service.ready
  const pending = Object.assign(new EventTarget(), {
    state: 'installing',
    scriptURL: origin + '/sw.js',
    postMessage: vi.fn((_data: unknown, [port]: MessagePort[]) =>
      port.postMessage({ activated: false }),
    ),
  })
  vi.useFakeTimers()
  try {
    Object.assign(registration, { installing: pending })
    registration.dispatchEvent(new Event('updatefound'))
    expect(client.offlineStatus().checking).toBe(true)
    expect(pending.postMessage).not.toHaveBeenCalled()
    pending.state = 'installed'
    Object.assign(registration, { installing: null, waiting: pending })
    pending.dispatchEvent(new Event('statechange'))
    expect(pending.postMessage.mock.calls[0]?.[0]).toEqual({ type: 'ACTIVATE' })
    await vi.advanceTimersByTimeAsync(1300)
    expect(pending.postMessage).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(10000)
    expect(client.offlineStatus()).toMatchObject({
      checking: false,
      updateError: expect.stringContaining('重新检查'),
    })
    expect(reload).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})

it('收藏链接和启动器的旧控制器仍在交付入口时，先核对本机资源再检查更新', async () => {
  Object.assign(visible, { readyState: 'interactive' })
  const client = await import('./client')
  client.startOffline()
  await vi.waitFor(() => expect(client.offlineStatus().ocrReady).toBe(true))
  expect(service.register).not.toHaveBeenCalled()
  expect(check).not.toHaveBeenCalled()
  windowEvents.dispatchEvent(new Event('load'))
  expect(check).not.toHaveBeenCalled()
  await vi.waitFor(() => expect(check).toHaveBeenCalledTimes(1))
  expect(service.register).not.toHaveBeenCalled()
  expect(reload).not.toHaveBeenCalled()
})

it.each(['beforeunload', 'pagehide'])(
  '选图等待离线清单时收到 %s，不在离开的文档中启动下载',
  async (event) => {
    const client = await import('./client')
    client.startOffline()
    const selected = client.prepareOcr()
    windowEvents.dispatchEvent(new Event(event))
    await expect(selected).rejects.toThrow(/手填/)
    expect(site.downloads).toEqual([])
    expect(client.offlineStatus().preparing).toBe(false)
  },
)

function delayFirstInspection() {
  let release!: () => void
  const blocked = new Promise<void>((resolve) => {
    release = resolve
  })
  const inspect = vi.spyOn(site.storage, 'has').mockImplementationOnce(async () => {
    await blocked
    return false
  })
  return { inspect, release }
}

it('已就绪的缓存被回收，后台重新核验期间离开也不会下载', async () => {
  const client = await import('./client')
  client.startOffline()
  await vi.waitFor(() => expect(client.offlineStatus().ocrReady).toBe(true))
  expect(site.downloads).toHaveLength(3)
  site.caches.clear()
  const { inspect, release } = delayFirstInspection()
  windowEvents.dispatchEvent(new Event('online'))
  await vi.waitFor(() => expect(inspect).toHaveBeenCalled())
  windowEvents.dispatchEvent(new Event('beforeunload'))
  release()
  await vi.waitFor(() => expect(client.offlineStatus().ocrReady).toBe(false))
  expect(site.downloads).toHaveLength(3)
  windowEvents.dispatchEvent(new Event('pointerdown'))
  await vi.waitFor(() => expect(client.offlineStatus().ocrReady).toBe(true))
  expect(site.downloads).toHaveLength(6)
})

it.each([
  ['beforeunload', 'keydown'],
  ['pagehide', 'pageshow'],
])('离开时的核对尚未结束，%s 后立刻 %s 也能重新准备且不重复下载', async (leave, back) => {
  const { inspect, release } = delayFirstInspection()
  const client = await import('./client')
  client.startOffline()
  await vi.waitFor(() => expect(inspect).toHaveBeenCalled())
  expect(site.downloads).toEqual([])
  windowEvents.dispatchEvent(new Event(leave))
  result.version = 'b'.repeat(64)
  result.update = true
  windowEvents.dispatchEvent(new Event(back))
  await vi.waitFor(() => expect(client.offlineStatus().update).toBe(true))
  release()
  await vi.waitFor(() => expect(client.offlineStatus().ocrReady).toBe(true))
  expect(site.downloads).toHaveLength(3)
  expect(client.offlineStatus().ocrError).toBeUndefined()
})

it('已知的本机活动线程错过两次接管，断网手动检查可重新接管，无需登记或下载', async () => {
  const loopback = 'http://127.0.0.1:5183'
  vi.stubGlobal('location', { origin: loopback, reload })
  service = services(loopback)
  vi.stubGlobal('navigator', { serviceWorker: service, onLine: true })
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw Error('预览已关闭')
    }),
  )
  const registration = await service.ready
  service.controller = null
  const real = registration.active.postMessage
  let missed = 0
  registration.active.postMessage = (message, ports) => {
    if (message.type === 'CLAIM_WINDOW' && missed < 2) {
      missed++
      ports[0].postMessage({ claimed: true })
    } else real(message, ports)
  }
  const client = await import('./client')
  client.startOffline()
  await vi.waitFor(() => expect(client.offlineStatus().baseError).toMatch(/重新打开/))
  expect(missed).toBe(2)
  expect(claims).toBe(0)
  const prior = service.register.mock.calls.length
  const updates = check.mock.calls.length
  Object.assign(navigator, { onLine: false })
  await client.checkUpdates()
  await vi.waitFor(() => expect(client.offlineStatus().ready).toBe(true))
  expect(claims).toBe(1)
  expect(service.register).toHaveBeenCalledTimes(prior)
  expect(check).toHaveBeenCalledTimes(updates)
  expect(site.downloads).toEqual([])
  expect(reload).not.toHaveBeenCalled()
})

it('更新请求不返回时释放检查入口，迟到的失败不能覆盖成功重试', async () => {
  const client = await import('./client')
  client.startOffline()
  await vi.waitFor(() => expect(client.offlineStatus().ocrReady).toBe(true))
  let fail!: () => void
  check.mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        fail = () => reject(Error('迟到'))
      }),
  )
  vi.useFakeTimers()
  try {
    const held = client.checkUpdates()
    expect(client.offlineStatus().checking).toBe(true)
    await vi.advanceTimersByTimeAsync(15000)
    expect(client.offlineStatus().checking).toBe(false)
    await held
    expect(client.offlineStatus().updateError).toMatch(/重试/)
    await client.checkUpdates()
    expect(client.offlineStatus().updateError).toBeUndefined()
    fail()
    await vi.advanceTimersByTimeAsync(1)
    expect(client.offlineStatus().updateError).toBeUndefined()
    expect(client.offlineStatus().ready).toBe(true)
    expect(reload).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})

it('等待启用时进入激活状态后卡住，也可以重新检查且不自动刷新', async () => {
  const client = await import('./client')
  client.startOffline()
  await vi.waitFor(() => expect(client.offlineStatus().ocrReady).toBe(true))
  const registration = await service.ready
  const pending = Object.assign(new EventTarget(), {
    state: 'installing',
    scriptURL: origin + '/sw.js',
    postMessage: (_data: unknown, [port]: MessagePort[]) =>
      port.postMessage({ activated: true }),
  })
  vi.useFakeTimers()
  try {
    Object.assign(registration, { installing: pending })
    registration.dispatchEvent(new Event('updatefound'))
    pending.state = 'installed'
    Object.assign(registration, { installing: null, waiting: pending })
    pending.dispatchEvent(new Event('statechange'))
    pending.state = 'activating'
    Object.assign(registration, { active: pending, waiting: null })
    pending.dispatchEvent(new Event('statechange'))
    await vi.advanceTimersByTimeAsync(14500)
    expect(client.offlineStatus().checking).toBe(false)
    expect(client.offlineStatus().updateError).toMatch(/重新检查/)
    expect(reload).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})

it('首次登记超时前主动检查已完成，过期的失败不会把成功状态改回错误', async () => {
  service.register.mockImplementationOnce(() => new Promise(() => {}))
  const client = await import('./client')
  vi.useFakeTimers()
  try {
    client.startOffline()
    await vi.advanceTimersByTimeAsync(1)
    await client.checkUpdates()
    expect(check).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(14500)
    expect(client.offlineStatus().updateError).toBeUndefined()
    expect(client.offlineStatus().checked).toBe(true)
  } finally {
    vi.useRealTimers()
  }
})

it('新版本长时间停在下载中，仍可重新检查并等待原下载完成', async () => {
  const client = await import('./client')
  client.startOffline()
  await vi.waitFor(() => expect(client.offlineStatus().ocrReady).toBe(true))
  const registration = await service.ready
  const incoming = Object.assign(new EventTarget(), { state: 'installing' })
  vi.useFakeTimers()
  try {
    Object.assign(registration, { installing: incoming })
    registration.dispatchEvent(new Event('updatefound'))
    expect(client.offlineStatus().checking).toBe(true)
    await vi.advanceTimersByTimeAsync(61000)
    expect(client.offlineStatus().checking).toBe(false)
    expect(client.offlineStatus().updateError).toMatch(/下载/)
    vi.useRealTimers()
    result.version = 'b'.repeat(64)
    result.update = true
    await client.checkUpdates()
    await vi.waitFor(() => expect(client.offlineStatus().update).toBe(true))
    expect(client.offlineStatus().updateError).toMatch(/下载/)
    expect(client.offlineStatus().ready).toBe(true)
    Object.assign(registration, { installing: null })
    incoming.state = 'activated'
    incoming.dispatchEvent(new Event('statechange'))
    expect(client.offlineStatus().updateError).toBeUndefined()
    expect(reload).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})

async function cachedLocalPreview() {
  const probe = loopback()
  site.online = false
  Object.assign(visible, { readyState: 'interactive' })
  const cache = await site.storage.open('growth-ledger:ocr:current')
  for (const item of manifest) await cache.put(item.path, new Response(item.path))
  const client = await import('./client')
  client.startOffline()
  await vi.waitFor(() => expect(client.offlineStatus().ocrReady).toBe(true))
  expect(probe).not.toHaveBeenCalled()
  return { client, probe }
}

it('已缓存全部识别资源，载入后延迟检查遇上离开也不探测预览，取消导航可恢复', async () => {
  const { client, probe } = await cachedLocalPreview()
  vi.useFakeTimers()
  try {
    windowEvents.dispatchEvent(new Event('load'))
    windowEvents.dispatchEvent(new Event('beforeunload'))
    await vi.advanceTimersByTimeAsync(350)
    expect(probe).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
  result.version = 'b'.repeat(64)
  result.update = true
  windowEvents.dispatchEvent(new Event('keydown'))
  await vi.waitFor(() => expect(client.offlineStatus().update).toBe(true))
  expect(probe).toHaveBeenCalledTimes(1)
  expect(client.offlineStatus().ocrReady).toBe(true)
})

it('正在检测本机预览时离开会终止请求，立即返回仍能检测到恢复的预览', async () => {
  const { client } = await cachedLocalPreview()
  let signal: AbortSignal | undefined
  const head = vi.fn((_input: unknown, options: RequestInit) => {
    if (signal) return Promise.resolve(new Response('ok'))
    signal = options.signal!
    return new Promise<Response>((_, reject) => {
      signal!.addEventListener('abort', () => reject(Error('已离开')), { once: true })
    })
  })
  vi.stubGlobal('fetch', head)
  const pending = client.checkUpdates()
  expect(signal?.aborted).toBe(false)
  windowEvents.dispatchEvent(new Event('beforeunload'))
  expect(signal?.aborted).toBe(true)
  windowEvents.dispatchEvent(new Event('pointerdown'))
  await pending
  await vi.waitFor(() => expect(client.offlineStatus().online).toBe(true))
  await vi.waitFor(() => expect(client.offlineStatus().checked).toBe(true))
  expect(head).toHaveBeenCalledTimes(2)
  expect(reload).not.toHaveBeenCalled()
})
