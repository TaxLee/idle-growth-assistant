// Standalone production worker. The build step inserts an immutable local inventory.
const release = '__BUILD_MANIFEST__'
const sw = globalThis
const site = sw.location.origin
// Keep the verified inventory relative to the application, including on Pages.
const base = sw.location.pathname?.match(/^(.*)\/sw\.js$/)?.[1] || ''
const logical = (path) => (path.startsWith(base + '/') ? path.slice(base.length) : '')
const shellPrefix = base + 'growth-ledger:shell:'
const ocrPrefix = base + 'growth-ledger:ocr:'
const owners = base + 'growth-ledger:windows'
const shellName = (version) => shellPrefix + version
const ocrName = (plan) => ocrPrefix + plan.ocrRoot.split('/').pop()
const model = (item) => item.path.startsWith('/assets/ocr/')
const shell = release.assets.filter((item) => !model(item))
const versionId = /^[a-f0-9]{64}$/
const routes = /^\/(?:calculator|records|overview|forecast|guides|settings|index\.html)?\/?$/

// On Netlify the public HTML may include host widgets. Offline navigation
// uses the original build bytes, subject to the same size and SHA-256 checks.
const hosted = Boolean(base) || sw.location.hostname.endsWith('.netlify.app')
function source(path) {
  return hosted && path === '/index.html' ? '/offline-entry.txt' : path
}

function resource(item) {
  const bytes = item.sha256.match(/../g).map((part) => parseInt(part, 16))
  return new Request(site + base + source(item.path), {
    cache: 'no-store',
    credentials: 'omit',
    mode: 'same-origin',
    redirect: 'error',
    integrity: 'sha256-' + sw.btoa(String.fromCharCode(...bytes)),
  })
}

async function valid(response, item) {
  if (!response || response.status !== 200 || response.redirected) return false
  if (response.url && new URL(response.url).origin !== site) return false
  const bytes = await response.clone().arrayBuffer()
  if (bytes.byteLength !== item.bytes) return false
  const digest = new Uint8Array(await sw.crypto.subtle.digest('SHA-256', bytes))
  return (
    Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('') === item.sha256
  )
}

async function entryResponse(response, item) {
  if (!(await valid(response, item))) throw Error('入口校验失败')
  if (!hosted) return response
  return new Response(response.body, {
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  })
}

async function cacheFiles(cache, files) {
  const entry = hosted && files.find((file) => file.path === '/index.html')
  if (!entry) return cache.addAll(files.map(resource))
  const response = await entryResponse(await sw.fetch(resource(entry)), entry)
  await cache.addAll(files.filter((file) => file !== entry).map(resource))
  await cache.put(base + entry.path, response)
}

async function inventory(cache, files = shell) {
  const checks = await Promise.all(
    files.map(async (item) =>
      (await valid(await cache.match(base + item.path), item)) ? null : item,
    ),
  )
  return checks.filter(Boolean)
}

async function remember(cache) {
  await cache.put(base + '/offline.json', new Response(JSON.stringify(release)))
}

async function install() {
  const name = shellName(release.version)
  const previous = await sw.caches.has(name)
  const cache = await sw.caches.open(name)
  try {
    // addAll with per-request integrity commits all assets or none. A failed
    // downgrade must never remove an existing shell still owned by a window.
    await cacheFiles(cache, shell)
    if ((await inventory(cache)).length) throw Error('发布资源校验失败')
    await remember(cache)
    await sw.skipWaiting()
  } catch (error) {
    if (!previous) await sw.caches.delete(name)
    throw error
  }
}

let audit
function checkShell(repair) {
  if (audit)
    return repair && !audit.repair ? audit.promise.then(() => checkShell(true)) : audit.promise
  const promise = (async () => {
    const cache = await sw.caches.open(shellName(release.version))
    const missing = await inventory(cache)
    if (!missing.length) {
      if (!(await cache.match(base + '/offline.json'))) await remember(cache)
      return true
    }
    if (!repair) return false
    await cacheFiles(cache, missing)
    await remember(cache)
    return !(await inventory(await sw.caches.open(shellName(release.version)))).length
  })()
    .catch(() => false)
    .finally(() => {
      audit = undefined
    })
  audit = { repair, promise }
  return promise
}

async function saved(version) {
  if (version === release.version) return release
  if (!versionId.test(version) || !(await sw.caches.has(shellName(version)))) return
  const cache = await sw.caches.open(shellName(version))
  const record = await cache.match(base + '/offline.json')
  if (!record) return
  const plan = await record.json().catch(() => undefined)
  if (
    plan?.version === version &&
    /^\/assets\/ocr\/[\w-]+$/.test(plan.ocrRoot) &&
    Array.isArray(plan.assets) &&
    plan.assets.every(
      (item) =>
        /^\/[a-zA-Z0-9_./-]+$/.test(item.path) &&
        !item.path.startsWith('//') &&
        !item.path.includes('..') &&
        versionId.test(item.sha256),
    )
  )
    return plan
}

const windowPrefix = base + '/__growth_window__/'
const windowKey = (id) => windowPrefix + encodeURIComponent(id)

async function owner(id) {
  if (!id) return
  const cache = await sw.caches.open(owners)
  return (await cache.match(windowKey(id)))?.text()
}

// A change to just the fast engine also changes the OCR directory. Prefer
// an intact compatible local engine to a network wait. Do not mix releases.
async function reuseRecognition() {
  const current = ocrName(release)
  if (await sw.caches.has(current)) return
  for (const name of await sw.caches.keys()) {
    if (!name.startsWith(ocrPrefix) || !/^[a-f0-9]{12,64}$/.test(name.slice(ocrPrefix.length)))
      continue
    const previous = await sw.caches.open(name)
    const compatible = []
    for (const item of release.assets.filter(model)) {
      const path = item.path.replace(
        release.ocrRoot,
        '/assets/ocr/' + name.slice(ocrPrefix.length),
      )
      const response = await previous.match(base + path)
      if (await valid(response, item)) compatible.push({ item, response })
    }
    if (
      compatible.length < 3 ||
      !compatible.some(({ item }) => item.path.endsWith('/worker.min.js')) ||
      !compatible.some(({ item }) => item.path.endsWith('/chi_sim.traineddata'))
    )
      continue
    const target = await sw.caches.open(current)
    for (const { item, response } of compatible) {
      // A synthetic response avoids inheriting the old worker's base URL.
      const type = item.path.endsWith('.js') ? 'text/javascript' : 'application/octet-stream'
      await target.put(
        base + item.path,
        new Response(response.body, { headers: { 'Content-Type': type } }),
      )
    }
    return
  }
}

// Only retired resources present at activation are cleanup candidates.
// Keep them on the list while a window is using them. The ownership
// directory can also be pruned between activations and after a worker restart.
let pendingCleanup
let cleanupWorker
const retiredWindows = new Map()
let cleanupJob = Promise.resolve()
let activity = 0
function cleanWhenKnown(id) {
  const snapshot = activity
  cleanupJob = cleanupJob.then(() => collect(snapshot, id)).catch(() => undefined)
  return cleanupJob
}
async function startCleanup() {
  cleanupWorker = sw.registration?.active
  pendingCleanup = new Set(
    (await sw.caches.keys()).filter(
      (name) =>
        (name.startsWith(shellPrefix) &&
          versionId.test(name.slice(shellPrefix.length)) &&
          name !== shellName(release.version)) ||
        (name.startsWith(ocrPrefix) &&
          /^[a-f0-9]{12,64}$/.test(name.slice(ocrPrefix.length)) &&
          name !== ocrName(release)),
    ),
  )
  await cleanWhenKnown()
}
async function collect(snapshot, id) {
  const changed = () =>
    snapshot !== activity ||
    (cleanupWorker && cleanupWorker !== sw.registration?.active) ||
    sw.registration?.installing ||
    sw.registration?.waiting
  if (changed()) return
  const cache = await sw.caches.open(owners)
  const keys = (await cache.keys()).filter((key) => {
    const url = new URL(key.url)
    return url.origin === site && url.pathname.startsWith(windowPrefix)
  })
  if (!pendingCleanup && keys.length <= 16) return
  // Snapshot keys before clients. A navigation or another declaration
  // during either read invalidates this pass and will trigger another.
  const windows = await sw.clients.matchAll({ type: 'window', includeUncontrolled: true })
  const live = new Set(windows.map((client) => client.id))
  if (id) live.add(id)
  if (changed()) return
  for (const key of retiredWindows.keys()) {
    if (!live.has(key)) retiredWindows.delete(key)
  }
  const used = new Set()
  let known = true
  if (pendingCleanup) {
    for (const clientId of live) {
      const plan = await saved(await owner(clientId))
      if (!plan) {
        known = false
        continue
      }
      // Remember only a live window tied to a verified retired inventory.
      // Older pages understand the update flag but not the reopen advice.
      if (pendingCleanup.has(shellName(plan.version)))
        retiredWindows.set(clientId, plan.version)
      used.add(shellName(plan.version))
      used.add(ocrName(plan))
    }
  }
  if (!known && keys.length <= 16) return
  const keep = new Set(Array.from(live, windowKey))
  for (const key of keys) {
    if (changed()) return
    if (!keep.has(new URL(key.url).pathname)) await cache.delete(key)
  }
  if (!known || !pendingCleanup) return
  for (const name of pendingCleanup) {
    if (used.has(name)) continue
    if (changed()) return
    await sw.caches.delete(name)
    pendingCleanup.delete(name)
  }
  if (!pendingCleanup.size) pendingCleanup = undefined
}

sw.addEventListener('install', (event) => event.waitUntil(install()))
sw.addEventListener('activate', (event) =>
  event.waitUntil(
    (async () => {
      await reuseRecognition().catch(() => undefined)
      await startCleanup().catch(() => undefined)
      await sw.clients.claim()
    })(),
  ),
)

async function retained(client, version) {
  if (retiredWindows.get(client.id) === version) return true
  if ((await owner(client.id)) === version) return true
  const name = shellName(version)
  if (!(await sw.caches.has(name))) return false
  const entry = await (await sw.caches.open(name)).match(base + '/index.html')
  return (
    !!entry &&
    (await entry.text()).includes('<meta name="growth-release" content="' + version + '">')
  )
}

async function status(client, data) {
  if (data.type === 'ACTIVATE') {
    await sw.skipWaiting()
    return { activated: true }
  }
  if (data.type === 'CLAIM_WINDOW') {
    await sw.clients.claim()
    return { claimed: true }
  }
  activity++
  if (opening(client.id)?.version === data.version && data.version) {
    return { version: release.version, ready: false, update: false, opening: true }
  }
  const page = await saved(data.version)
  if (page) {
    const windows = await sw.caches.open(owners)
    await windows.put(windowKey(client.id), new Response(page.version)).catch(() => undefined)
    await cleanWhenKnown(client.id)
  }
  // The active shell is the reload destination. A retained document can
  // lose its own lazy chunks or metadata without losing that destination.
  const destination = await checkShell(data.repair === true)
  const previous = versionId.test(data.version) && data.version !== release.version
  const known = !!page || (previous && (await retained(client, data.version)))
  let ready = destination && !!page
  if (ready && previous) {
    const cache = await sw.caches.open(shellName(page.version))
    ready = await inventory(
      cache,
      page.assets.filter((item) => !model(item)),
    )
      .then((gap) => gap.length === 0)
      .catch(() => false)
  }
  return {
    version: release.version,
    ready,
    update: previous && known && destination,
    // A version digest cannot order releases. Without evidence this was
    // an older tab, offer a manual reopen, never a one-click downgrade.
    reopen: previous && !known && destination,
    ocr: page?.assets.filter(model),
  }
}

sw.addEventListener('message', (event) => {
  const port = event.ports[0]
  if (
    !port ||
    event.origin !== site ||
    event.source?.type !== 'window' ||
    new URL(event.source.url).origin !== site ||
    !['STATUS', 'CLAIM_WINDOW', 'ACTIVATE'].includes(event.data?.type)
  )
    return
  event.waitUntil(
    status(event.source, event.data)
      .then((reply) => port.postMessage(reply))
      .catch(() => port.postMessage({ ready: false, version: release.version, update: false })),
  )
})

async function selectPlan(id, path) {
  const page = await saved(await owner(id))
  if (page?.assets.some((item) => item.path === path)) return page
  if (release.assets.some((item) => item.path === path)) return release
  // Worker requests can arrive without a window id. Only content-addressed
  // assets from this application's retained inventories are eligible.
  for (const name of await sw.caches.keys()) {
    if (!name.startsWith(shellPrefix)) continue
    const other = await saved(name.slice(shellPrefix.length))
    if (other?.assets.some((item) => item.path === path)) return other
  }
}

// Launching twice must not take the first window's verified entry away.
// Keep at most eight short-lived sets and consume each dependency once.
const handoffs = new Map()
function opening(id) {
  const entry = handoffs.get(id)
  if (!entry || entry.expires > Date.now()) return entry
  handoffs.delete(id)
}
function handOver(id, version, files) {
  if (!id) return
  for (const key of handoffs.keys()) opening(key)
  handoffs.delete(id)
  if (handoffs.size >= 8) handoffs.delete(handoffs.keys().next().value)
  handoffs.set(id, { version, files, expires: Date.now() + 60000 })
}
async function serve(event, path, navigation) {
  const handoff = !navigation && opening(event.clientId)
  if (handoff && handoff.files.has(path)) {
    const file = handoff.files.get(path)
    handoff.files.delete(path)
    return file
  }
  const plan = navigation ? release : await selectPlan(event.clientId, path)
  if (!plan) return sw.fetch(event.request)
  const item = plan.assets.find((candidate) => candidate.path === path)
  const name = model(item) ? ocrName(plan) : shellName(plan.version)
  const cache = await sw.caches.open(name)
  const response = await cache.match(base + path)
  if (await valid(response, item)) return response
  const fetched = await sw.fetch(resource(item))
  const fresh = navigation && hosted ? await entryResponse(fetched, item) : fetched
  if (!(await valid(fresh, item))) throw Error('资源与当前版本不符')
  await cache.put(base + path, fresh.clone()).catch(() => undefined)
  return fresh
}

// Vite emits every initial module import as a script or modulepreload.
// Optional icons and route chunks should not prevent the app from starting.
async function dependencies(entry, plan) {
  const html = await entry.clone().text()
  if (!html.includes('<meta name="growth-release" content="' + plan.version + '">'))
    throw Error('入口版本不符')
  const required = new Map()
  let executable = false
  for (const [tag, kind] of html.matchAll(/<(script|link)\b[^>]*>/gi)) {
    const script = kind.toLowerCase() === 'script'
    if (!script && !/\srel=["'](?:stylesheet|modulepreload)["']/i.test(tag)) continue
    const source = (script ? /\ssrc=["']([^"']+)["']/i : /\shref=["']([^"']+)["']/i).exec(
      tag,
    )?.[1]
    if (!source) continue
    const { origin, pathname: urlPath } = new URL(source, site)
    const pathname = logical(urlPath)
    const file = plan.assets.find((item) => item.path === pathname)
    if (origin !== site || !file || model(file) || !versionId.test(file.sha256))
      throw Error('入口依赖不符')
    required.set(pathname, file)
    if (script) executable = true
  }
  if (!executable) throw Error('缺少入口脚本')
  return Array.from(required.values())
}

async function installedEntry(event) {
  const entry = await serve(event, '/index.html', true)
  const files = await dependencies(entry, release)
  const cache = await sw.caches.open(shellName(release.version))
  const missing = await inventory(cache, files)
  if (missing.length) {
    await cacheFiles(cache, missing)
    if ((await inventory(cache, missing)).length) throw Error('入口依赖缺失')
  }
  return entry
}

// When the executable entry was evicted, its digest may no longer match
// the server. Check the current publication together, leaving the installed
// shell untouched until the browser installs its matching worker.
async function publishedEntry(event) {
  const options = {
    cache: 'no-store',
    credentials: 'omit',
    mode: 'same-origin',
    redirect: 'error',
  }
  const [response, manifest] = await Promise.all([
    sw.fetch(site + base + source('/index.html'), options),
    sw.fetch(site + base + '/offline.json', options),
  ])
  if (!manifest.ok) throw Error('缺少离线清单')
  const latest = await manifest.json()
  const descriptor = latest.assets.find((item) => item.path === '/index.html')
  if (!versionId.test(latest.version) || !descriptor) throw Error('入口校验失败')
  const entry = await entryResponse(response, descriptor)
  if (latest.version === release.version) return installedEntry(event)
  const files = await dependencies(entry, latest)
  const verified = await Promise.all(
    files.map(async (item) => {
      const response = await sw.fetch(resource(item))
      if (!(await valid(response, item))) throw Error('新入口依赖缺失')
      return [item.path, response]
    }),
  )
  handOver(event.resultingClientId, latest.version, new Map(verified))
  return entry
}

async function navigate(event, url) {
  const launch = url.searchParams.has('launch')
  const local = () => installedEntry(event)
  const published = () => publishedEntry(event)
  const first = launch ? published : local
  const fallback = launch ? local : published
  try {
    return await first().catch(fallback)
  } catch {
    return new Response('离线资源不完整。请联网后重新打开成长助手。', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    })
  }
}

sw.addEventListener('fetch', (event) => {
  const request = event.request
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== site || request.headers.has('Range')) return
  const path = logical(url.pathname)
  if (!path) return
  if (request.mode === 'navigate') {
    if (routes.test(path)) {
      activity++
      event.respondWith(navigate(event, url))
    }
    return
  }
  if (request.headers.has('X-Growth-Prepare')) return
  if (path.startsWith('/assets/') || shell.some((item) => item.path === path)) {
    event.respondWith(serve(event, path, false))
  }
})
