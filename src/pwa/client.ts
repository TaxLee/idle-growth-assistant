type InstallPrompt = Event & { prompt(): Promise<unknown> }
type Readiness = 'preparing' | 'ready' | 'failed' | 'unsupported' | 'dev'

interface OfflineState {
  readiness: Readiness
  update: string
  installNotice?: string
  busy: boolean
  installable: boolean
  standalone: boolean
}

let state: OfflineState = {
  readiness: import.meta.env.PROD ? 'preparing' : 'dev',
  update: '',
  busy: false,
  installable: false,
  standalone: false,
}

const listeners = new Set<() => void>()
let registration: ServiceWorkerRegistration | undefined
let installPrompt: InstallPrompt | undefined

export const getOfflineState = () => state
export function subscribeOffline(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
function publish(patch: Partial<OfflineState>) {
  state = { ...state, ...patch }
  listeners.forEach((listener) => listener())
}

function syncWorker() {
  const ready = !!navigator.serviceWorker.controller
  const installing = registration?.installing
  const waiting = registration?.waiting
  publish({
    readiness: ready ? 'ready' : 'preparing',
    busy: !!installing,
    update:
      waiting && ready
        ? '新版已下载。关闭此应用的所有窗口和标签页，再次打开即可使用新版。'
        : installing && ready
          ? '正在下载新版，当前页面可继续使用。'
          : '',
  })
}

function watchInstallation() {
  const worker = registration?.installing
  if (!worker) return
  syncWorker()
  const changed = () => {
    if (worker.state === 'redundant') {
      const ready = !!navigator.serviceWorker.controller
      publish({
        readiness: ready ? 'ready' : 'failed',
        update: ready ? '新版下载失败，当前离线版仍可使用。联网后可重试。' : '',
        busy: false,
      })
    } else {
      syncWorker()
    }
    if (worker.state === 'redundant' || worker.state === 'activated')
      worker.removeEventListener('statechange', changed)
  }
  worker.addEventListener('statechange', changed)
}

async function register() {
  publish({ busy: true })
  try {
    registration = await navigator.serviceWorker.register('/sw.js', {
      updateViaCache: 'none',
    })
    registration.addEventListener('updatefound', watchInstallation)
    syncWorker()
    watchInstallation()
    if (
      !registration.active &&
      !registration.waiting &&
      !registration.installing
    )
      publish({ readiness: 'failed', busy: false })
  } catch {
    const ready = !!navigator.serviceWorker.controller
    publish({
      readiness: ready ? 'ready' : 'failed',
      busy: false,
      update: ready ? '无法检查更新，请联网后重试。' : '',
    })
  }
}

export function startOfflineSupport() {
  if (!import.meta.env.PROD) return
  if (!window.isSecureContext || !('serviceWorker' in navigator)) {
    publish({ readiness: 'unsupported' })
    return
  }
  publish({
    standalone: window.matchMedia('(display-mode: standalone)').matches,
  })
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault()
    installPrompt = event as InstallPrompt
    publish({ installable: true })
  })
  window.addEventListener('appinstalled', () => {
    installPrompt = undefined
    publish({ installable: false, standalone: true })
  })
  navigator.serviceWorker.addEventListener('controllerchange', syncWorker)
  const networkChanged = () => {
    if (!state.busy && !registration?.waiting && !registration?.installing)
      publish({ update: '' })
  }
  window.addEventListener('online', networkChanged)
  window.addEventListener('offline', networkChanged)
  if (document.readyState === 'complete') void register()
  else window.addEventListener('load', () => void register(), { once: true })
}

// An early file selection can happen before the first worker claims this tab.
export async function waitForOfflineSetup() {
  if (state.readiness !== 'preparing') return
  await new Promise<void>((resolve) => {
    const stop = subscribeOffline(() => {
      if (state.readiness !== 'preparing') {
        stop()
        resolve()
      }
    })
  })
}

export async function checkOfflineUpdate() {
  if (state.busy) return
  if (!navigator.onLine) {
    if (registration?.waiting) syncWorker()
    else publish({ update: '当前离线，请联网后检查更新。' })
    return
  }
  // Browsers discard the registration after an unsuccessful first installation.
  if (!registration?.active && !registration?.waiting) return register()
  publish({ busy: true, update: '正在检查更新…' })
  try {
    await registration.update()
    syncWorker()
    if (
      state.readiness === 'ready' &&
      !registration.installing &&
      !registration.waiting
    )
      publish({ update: '当前已是最新版本。' })
  } catch {
    publish({ busy: false, update: '无法检查更新，请联网后重试。' })
  }
}

export async function installApp() {
  if (!installPrompt) return
  const prompt = installPrompt
  installPrompt = undefined
  publish({ installable: false })
  try {
    await prompt.prompt()
  } catch {
    publish({ installNotice: '可从浏览器菜单安装应用。' })
  }
}
