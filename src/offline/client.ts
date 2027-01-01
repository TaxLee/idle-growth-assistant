import { basePath } from '../base'
import { pageActivity } from './pageActivity'
import {
  download,
  inspect,
  preferredEngine,
  readPlan,
  type Engine,
  type Plan,
} from './resources'

interface OfflineState {
  ready: boolean
  update: boolean
  checking: boolean
  online: boolean
  ocrReady: boolean
  preparing: boolean
  engine: Engine
  pending: boolean
  standalone: boolean
  installable: boolean
  unavailable?: string
  baseError?: string
  updateError?: string
  ocrError?: string
  refreshError?: string
  reopen?: boolean
  waitingFor?: string
  checked?: boolean
}

const engine = preferredEngine()
let state: OfflineState = {
  ready: false,
  update: false,
  checking: false,
  online: true,
  ocrReady: false,
  preparing: false,
  engine,
  pending: false,
  standalone: false,
  installable: false,
}
const listeners = new Set<() => void>()
export const offlineStatus = () => state
export function subscribeOffline(notify: () => void) {
  listeners.add(notify)
  return () => {
    listeners.delete(notify)
  }
}

function set(changes: Partial<OfflineState>) {
  state = { ...state, ...changes }
  for (const notify of listeners) notify()
}

let plan: Plan | undefined
let fallbackFor: Plan | undefined
let warming: Promise<void> | undefined
let downloadStop: AbortController | undefined
let suspended = false
let controllerSeen: ServiceWorker | undefined
let started = false
let active: ServiceWorkerRegistration | undefined
let retry: ReturnType<typeof setTimeout> | undefined
const unavailable = '请在保存后重新打开助手，以启用离线功能。'
const notReady = '截图识别资源尚未就绪。请联网重试，或改用手填。'
const installFailure = '离线资源下载失败。请联网后检查更新，重新下载。'
const checkFailure = '无法检查更新。请检查网络后重试。'

export function localPreview() {
  return new URL(location.origin).hostname === '127.0.0.1'
}

// Losing Wi-Fi does not disconnect the local preview. Only probe this
// origin, and never let a stalled preview prevent checking cached files.
let probe: Promise<boolean> | undefined
let probeStop: AbortController | undefined
function checkPreview() {
  if (suspended) return Promise.resolve(false)
  if (probe) return probe
  const stop = new AbortController()
  probeStop = stop
  watchPreparation?.()
  const timer = setTimeout(() => stop.abort(), 2000)
  probe = fetch(basePath + '/offline.json', {
    method: 'HEAD',
    cache: 'no-store',
    credentials: 'omit',
    mode: 'same-origin',
    redirect: 'error',
    signal: stop.signal,
  })
    .then((response) => response.ok)
    .catch(() => false)
    .finally(() => {
      clearTimeout(timer)
      probe = undefined
      probeStop = undefined
      watchPreparation?.()
    })
  return probe
}

function local(worker: ServiceWorker | null): worker is ServiceWorker {
  return worker?.scriptURL === location.origin + basePath + '/sw.js'
}
function current() {
  const worker = navigator.serviceWorker?.controller
  return local(worker) ? worker : undefined
}

function ask(worker: ServiceWorker, message: object, timeout: number): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const { port1, port2 } = new MessageChannel()
    function close() {
      clearTimeout(timer)
      port1.close()
    }
    const timer = setTimeout(() => {
      close()
      reject(Error(unavailable))
    }, timeout)
    port1.onmessage = (event) => {
      close()
      resolve(event.data)
    }
    try {
      worker.postMessage(message, [port2])
    } catch (error) {
      close()
      reject(error)
    }
  })
}

let inspections = 0
let watchPreparation: (() => void) | undefined
export async function checkResources() {
  const group = plan
  if (!group) return
  inspections++
  watchPreparation?.()
  try {
    const selected = await inspect(group, engine)
    if (group === plan)
      set({ ocrReady: !!selected, engine: selected ?? engine, ocrError: undefined })
  } catch {
    if (group === plan) set({ ocrReady: false, ocrError: notReady })
  } finally {
    inspections--
    watchPreparation?.()
  }
}

function warm(group: Plan): Promise<void> {
  if (suspended || !state.ready || group !== plan) return Promise.reject(Error(notReady))
  if (warming) {
    if (!downloadStop?.signal.aborted) return warming
    // A page can resume before the cancelled inspection or download has
    // released the shared cache job. Wait for cleanup, then check again.
    const resume = () => warm(group)
    return warming.then(resume, resume)
  }
  const stop = new AbortController()
  downloadStop = stop
  const job = (async () => {
    await checkResources()
    stop.signal.throwIfAborted()
    if (group !== plan || (state.ocrReady && state.engine === engine)) return
    if (!state.online && localPreview()) {
      const online = await checkPreview()
      stop.signal.throwIfAborted()
      if (group !== plan) return
      set({ online: online || navigator.onLine })
    }
    if (!state.online) {
      if (!state.ocrReady) throw Error(notReady)
      return
    }
    set({ preparing: true, ocrError: undefined })
    const selected = await download(group, engine, stop.signal)
    stop.signal.throwIfAborted()
    if (group === plan) {
      fallbackFor = selected === engine ? undefined : group
      set({ engine: selected, ocrReady: true, ocrError: undefined })
    }
  })()
    .catch(() => {
      if (!stop.signal.aborted && group === plan && !state.ocrReady) set({ ocrError: notReady })
      throw Error(notReady)
    })
    .finally(() => {
      if (warming === job) {
        warming = undefined
        downloadStop = undefined
        set({ preparing: false })
      }
    })
  warming = job
  return job
}

function background(reconnected = false) {
  const group = plan
  const worker = current()
  if (suspended || !state.ready || !group || !worker || !state.online) return
  void warm(group).catch(() => {
    if (!reconnected || suspended || worker !== current() || !navigator.onLine) return
    clearTimeout(retry)
    retry = setTimeout(async () => {
      if (worker !== current() || !navigator.onLine || group !== plan) return
      await checkResources()
      if (!state.ocrReady && worker === current()) background()
    }, 750)
  })
}

function waitForPlan(): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = subscribeOffline(() => {
      if (!plan && !state.ready && !state.baseError && !state.unavailable) return
      close()
      if (plan && controllerSeen === current()) resolve()
      else reject(Error(notReady))
    })
    const timer = setTimeout(() => {
      close()
      reject(Error(notReady))
    }, 60000)
    function close() {
      clearTimeout(timer)
      stop()
    }
  })
}

// A verified download may finish under the next worker. Let it attest
// the same page's group instead of rejecting solely on controller identity.
async function confirmPlan(group: Plan) {
  const worker = current()
  if (!worker) throw Error(notReady)
  if (worker !== controllerSeen) await verify(worker, false)
  if (suspended || plan !== group || current() !== worker || controllerSeen !== worker)
    throw Error(notReady)
}

export async function prepareOcr(): Promise<void> {
  if (!import.meta.env.PROD) return
  startOffline()
  if (state.unavailable || (state.ready && !plan)) throw Error(state.ocrError ?? notReady)
  if (!plan) {
    if (state.baseError) throw Error(notReady)
    await waitForPlan()
  }
  const group = plan
  if (!group || suspended) throw Error(notReady)
  // The active worker can attest this page's recognition plan even if
  // unrelated assets such as an icon are missing from the main shell.
  await checkResources()
  await confirmPlan(group)
  if (state.ocrReady) {
    if (state.engine !== engine && fallbackFor !== group) background()
    return
  }
  if (!state.ready) throw Error(notReady)
  await warm(group)
  await confirmPlan(group)
  if (!state.ocrReady) throw Error(notReady)
}

let audit: { worker: ServiceWorker; repair: boolean; promise: Promise<boolean> } | undefined
async function verify(worker: ServiceWorker, repair: boolean): Promise<boolean> {
  if (audit?.worker === worker) {
    if (!repair || audit.repair) return audit.promise
    await audit.promise
    if (worker !== current()) return false
    return verify(worker, true)
  }
  const version = document.querySelector<HTMLMetaElement>(
    'meta[name="growth-release"]',
  )?.content
  const promise = ask(worker, { type: 'STATUS', version, repair }, 10000)
    .then((reply) => {
      if (current() !== worker) return false
      if (
        !reply ||
        typeof reply !== 'object' ||
        !('ready' in reply) ||
        !('update' in reply) ||
        !('version' in reply) ||
        typeof reply.version !== 'string' ||
        !/^[a-f0-9]{64}$/.test(reply.version)
      )
        throw Error(unavailable)
      const ready = reply.ready === true
      const next =
        'ocr' in reply ? readPlan(reply.ocr, import.meta.env.VITE_OCR_ROOT) : undefined
      const first = worker !== controllerSeen || !state.ready || !plan
      controllerSeen = worker
      if (next?.name !== plan?.name) {
        downloadStop?.abort()
        fallbackFor = undefined
        plan = next
        warming = undefined
        set({ ocrReady: false, preparing: false, ocrError: undefined })
      }
      const update = reply.update === true && reply.version !== version
      const opening = 'opening' in reply && reply.opening === true
      const reopen = !update && !ready && 'reopen' in reply && reply.reopen === true
      set({
        ready,
        update,
        reopen,
        baseError:
          ready || opening
            ? undefined
            : update
              ? '此页的离线资源不完整。新版已就绪，请刷新更新。'
              : reopen
                ? '无法核对此页版本。请先保存，再重新打开助手。'
                : installFailure,
      })
      if (ready && !plan)
        set({ ocrError: '识别资源与此页版本不一致。请先保存，再重新打开助手。' })
      if (plan && (first || (ready && repair && !state.ocrReady))) {
        if (ready && state.online) background()
        else void checkResources()
      }
      return ready || update
    })
    .catch(() => {
      if (current() === worker) {
        controllerSeen = undefined
        set({ ready: false, update: false, reopen: false, baseError: unavailable })
      }
      return false
    })
    .finally(() => {
      if (audit?.worker === worker) audit = undefined
    })
  audit = { worker, repair, promise }
  return promise
}

// Chromium can leave an installed worker waiting while a launch document
// is still controlled by the outgoing version. Ask only this site's worker
// to activate. Switching the controller never reloads the player's editor.
const requested = new WeakSet<ServiceWorker>()
function activateWaiting(
  registration: ServiceWorkerRegistration,
  worker = registration.waiting,
) {
  if (!local(worker) || worker.state !== 'installed' || requested.has(worker)) return
  requested.add(worker)
  const activate = () => void ask(worker, { type: 'ACTIVATE' }, 3000).catch(() => undefined)
  const waiting = () => registration.waiting === worker && worker.state === 'installed'
  activate()
  const retry = setTimeout(() => {
    if (waiting()) activate()
  }, 1200)
  const deadline = setTimeout(() => {
    requested.delete(worker)
    worker.removeEventListener('statechange', changed)
    const activating = worker.state === 'activating' && registration.active === worker
    if ((!waiting() && !activating) || current() === worker) return
    set({
      checking: false,
      updateError: '新版仍在等待启用。请保存后重新检查更新，或关闭其他助手页面再打开。',
      ...(!state.ready ? { baseError: '尚未完成离线准备。' } : {}),
    })
  }, 8000)
  const changed = () => {
    clearTimeout(retry)
    if (worker.state === 'activating') return
    clearTimeout(deadline)
    requested.delete(worker)
    worker.removeEventListener('statechange', changed)
  }
  worker.addEventListener('statechange', changed)
}

const watched = new WeakSet<ServiceWorkerRegistration>()
const delayed = new WeakSet<ServiceWorker>()
const waitingForDownload = '离线资源仍在下载。可稍后重新检查，无需关闭当前页。'
function observe(registration: ServiceWorkerRegistration) {
  activateWaiting(registration)
  if (watched.has(registration)) return
  watched.add(registration)
  const follow = () => {
    const installing = registration.installing
    if (!installing) return
    set({ checking: true, updateError: undefined })
    // The browser owns this download. Stop blocking the button without
    // cancelling installation or treating a slow transfer as a failure.
    const deadline = setTimeout(() => {
      if (registration.installing !== installing || installing.state !== 'installing') return
      delayed.add(installing)
      set({ checking: false, updateError: waitingForDownload })
    }, 60000)
    installing.addEventListener('statechange', () => {
      clearTimeout(deadline)
      delayed.delete(installing)
      if (installing.state === 'installed') {
        set({ checking: true, updateError: undefined })
        activateWaiting(registration, installing)
      }
      if (installing.state === 'redundant') {
        if (!registration.active && active === registration) active = undefined
        set({
          checking: false,
          ...(state.ready
            ? { updateError: '新版下载失败，当前版本仍可使用。请重新检查更新。' }
            : { baseError: installFailure }),
        })
      }
      if (installing.state === 'activated') set({ checking: false, updateError: undefined })
    })
  }
  registration.addEventListener('updatefound', follow)
  follow()
}

// WebKit can acknowledge clients.claim() before the new document has
// joined the registration. Only a local controller proves the claim worked.
let claiming: Promise<void> | undefined
async function claimWindow(registration: ServiceWorkerRegistration) {
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt) await new Promise((resolve) => setTimeout(resolve, 180))
    const worker = registration.active
    if (suspended || current() || !local(worker)) return
    await ask(worker, { type: 'CLAIM_WINDOW' }, 2000).catch(() => undefined)
    if (suspended || current()) return
  }
  set({ baseError: unavailable, checking: false })
}

// 'ready' can resolve while a registration promise is stalled. A page loaded
// during activation may miss clients.claim(). Request only a claim, never a reload.
async function resume(registration: ServiceWorkerRegistration) {
  const worker = registration.active
  if (!local(worker)) return
  active = registration
  observe(registration)
  if (!current()) {
    claiming ??= claimWindow(registration).finally(() => {
      claiming = undefined
    })
    await claiming
  }
  const now = current()
  if (now) await verify(now, state.online)
}

// A browser can leave registration or update unresolved. Release this
// check without letting the late result overwrite a newer one.
async function bounded<T>(operation: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error(checkFailure)), 12000)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

let updateRevision = 0
async function update() {
  if (suspended) return
  const revision = ++updateRevision
  const online =
    navigator.onLine || (localPreview() && ((await checkPreview()) || navigator.onLine))
  if (suspended || revision !== updateRevision) return
  set({ online, updateError: undefined })
  const worker = current()
  if (worker) void verify(worker, online)
  if (!online) {
    if (!worker && active && local(active.active)) await resume(active)
    else if (!worker) set({ baseError: unavailable })
    return
  }
  try {
    const previous = active
    const registration =
      previous ??
      (await bounded(
        navigator.serviceWorker.register(basePath + '/sw.js', {
          scope: basePath + '/',
          updateViaCache: 'none',
        }),
      ))
    if (revision !== updateRevision) return
    active = registration
    observe(registration)
    if (!current() && local(registration.active)) await resume(registration)
    if (suspended || revision !== updateRevision) return
    if (registration.installing && delayed.has(registration.installing)) {
      set({ checking: false, updateError: waitingForDownload })
      return
    }
    if ((worker || previous) && !registration.installing && !registration.waiting) {
      set({ checking: true })
      await bounded(registration.update())
    }
    if (revision === updateRevision) set({ checked: true })
  } catch {
    if (revision === updateRevision)
      set(current() ? { updateError: checkFailure } : { baseError: installFailure })
  } finally {
    if (revision === updateRevision && !active?.installing) set({ checking: false })
  }
}

let checking: Promise<void> | undefined
export async function checkUpdates() {
  if (!started) startOffline()
  if (state.unavailable) return
  if (!checking)
    checking = update().finally(() => {
      checking = undefined
    })
  return checking
}

let showInstall: (() => Promise<void>) | undefined
export async function installApp() {
  const prompt = showInstall
  showInstall = undefined
  set({ installable: false })
  await prompt?.().catch(() => undefined)
}

export function startOffline(): void {
  if (started || typeof window === 'undefined') return
  started = true
  if (!import.meta.env.PROD) {
    set({ unavailable: '开发预览不安装离线包。请打开生产版。' })
    return
  }
  const service = navigator.serviceWorker
  if (!service) {
    set({ unavailable: '浏览器未启用离线功能。请使用安全连接或本机地址打开。' })
    return
  }
  set({
    online: navigator.onLine,
    standalone:
      window.matchMedia?.('(display-mode: standalone)').matches ||
      ('standalone' in navigator && navigator.standalone === true),
  })
  window.addEventListener('beforeinstallprompt', (event) => {
    if (!('prompt' in event) || typeof event.prompt !== 'function') return
    event.preventDefault()
    const prompt = event.prompt.bind(event)
    showInstall = async () => {
      await prompt()
    }
    set({ installable: true })
  })
  window.addEventListener('appinstalled', () => {
    showInstall = undefined
    set({ standalone: true, installable: false })
  })
  service.addEventListener('controllerchange', () => {
    clearTimeout(retry)
    const worker = current()
    if (worker) {
      set({ checking: false, updateError: undefined })
      void verify(worker, state.online)
    } else set({ ready: false, update: false, reopen: false, baseError: unavailable })
  })
  window.addEventListener('offline', () => {
    clearTimeout(retry)
    downloadStop?.abort()
    set({ online: false })
    if (!suspended && !state.ocrReady && localPreview()) void checkUpdates()
  })
  window.addEventListener('online', () => {
    set({ online: true })
    void checkUpdates()
    background(true)
  })
  // Even a fully cached page can have a delayed update or loopback
  // probe left over from launch. Cover the entire pending interval.
  let opening = !!current() && document.readyState !== 'complete'
  let pending: ReturnType<typeof setTimeout> | undefined
  const afterLoad = () => {
    pending = setTimeout(() => {
      opening = false
      void checkUpdates()
      watchPreparation?.()
    }, 250)
  }
  const page = pageActivity(
    () => {
      suspended = true
      window.removeEventListener('load', afterLoad)
      clearTimeout(pending)
      opening = false
      if (probeStop) {
        updateRevision++
        probeStop.abort()
      }
      clearTimeout(retry)
      downloadStop?.abort()
    },
    () => {
      suspended = false
      if (probeStop?.signal.aborted) {
        void (checking ?? probe)?.then(() => checkUpdates())
      } else void checkUpdates()
      if (downloadStop?.signal.aborted) background()
    },
  )
  watchPreparation = () =>
    page.watch(opening || !!probeStop || !state.ocrReady || inspections > 0 || !!downloadStop)
  watchPreparation()
  subscribeOffline(watchPreparation)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void checkUpdates()
  })
  void service.ready.then(resume).catch(() => {
    if (!current()) set({ baseError: unavailable })
  })
  // A launch link and a normal navigation can both receive the next
  // publication from the outgoing worker. Let it finish serving the first
  // requests before asking for activation. Local checks above stay immediate.
  if (opening) {
    window.addEventListener('load', afterLoad, { once: true })
  } else {
    // A blocked first registration must not block a later explicit check.
    void update()
  }
}

const locks = new Map<symbol, string>()
let ticket = 0
export function cancelRefresh() {
  ticket++
  set({ pending: false, waitingFor: undefined })
}

function continueRefresh() {
  if (!state.pending) return
  const waitingFor = locks.values().next().value
  set({ waitingFor })
  if (locks.size) return
  const turn = ++ticket
  // Let confirmation callbacks enqueue their follow-up draft writes first.
  setTimeout(async () => {
    const worker = current()
    if (turn !== ticket || locks.size || !state.pending) return
    const verified = worker && (await verify(worker, false))
    if (turn !== ticket || locks.size || !state.pending) return
    if (verified && current() === worker && state.update) location.reload()
    else {
      cancelRefresh()
      set({ refreshError: '新版暂未就绪，请重新检查更新。' })
    }
  }, 0)
}

export function requestRefresh() {
  if (!state.update || state.pending) return
  set({ pending: true, refreshError: undefined })
  continueRefresh()
}

export function protect(label = '当前操作'): (success?: boolean) => void {
  const token = Symbol()
  locks.set(token, label)
  if (state.pending) continueRefresh()
  return (success = true) => {
    if (!locks.delete(token) || !state.pending) return
    if (!success) {
      cancelRefresh()
      set({ refreshError: '本次保存未完成，已取消刷新。请核对输入后重试。' })
    } else continueRefresh()
  }
}
