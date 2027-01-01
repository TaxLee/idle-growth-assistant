// Standalone production worker. The build step inserts an immutable local inventory.
const release = {"version":"cab69b71d41d74b6186e124735b8ceadf3d616ba6a8628058ad4c736d2bf5e22","ocrRoot":"/assets/ocr/00eaba8b51c4f8ea52","assets":[{"path":"/THIRD-PARTY-LICENSES.md","sha256":"4af9367fccc1c1fb714e375d16676fbd76ff585b10e7ae02f16f7a500db8a72b","bytes":32432},{"path":"/assets/CheckPanel-DebCZxu9.css","sha256":"92785643a8ad8f7f562789e14a5b638f9171836a594c02ef3d17a90a89a7a7a1","bytes":3157},{"path":"/assets/CheckPanel-lynlbKOz.js","sha256":"8fa7dba18abe15d2e712b3e42de376d06185d4a5972deadf327cdb22f7bec720","bytes":4325},{"path":"/assets/GrowthReport-2bGJ_0wc.css","sha256":"149557f2f847732fa6ec283bfbb973fdd1f5b37370f0ced5f54997b76d8fb973","bytes":1153},{"path":"/assets/GrowthReport-DyA8U3ZX.js","sha256":"318dfa2da18105367335ecf29f7a75c05396c331e0d4c93a5a41da639e8af3f1","bytes":29758},{"path":"/assets/backup.worker-CQ7U7QLW.js","sha256":"bca22e6012bbad1120ceeb64d461aa7645b2f0e7b3015b9bc45eacda652f5b43","bytes":118735},{"path":"/assets/bootstrap-icons-BHUGvtHM.woff","sha256":"24929e8a44da027588f833d4e82240ee734bd65bf962b08b0545af58a9ce80fa","bytes":180288},{"path":"/assets/bootstrap-icons-DJdhg9lH.woff2","sha256":"2b7689746f87e0beeae25338bc021dd2515c2f6f003f3d3d064d878d380b2150","bytes":134012},{"path":"/assets/canvas-CS5tRZFI.js","sha256":"7b633b2d0a9b594222c951021ee3b416c1314b472996279d6b38fab7bacbf7f1","bytes":4276},{"path":"/assets/curves-Cm1mn2w5.js","sha256":"3011dbc1f07412370939cc748613199d2dcf167562bc05b501e3b0063427e2f1","bytes":3515},{"path":"/assets/curves-engine-C-RucM7n.js","sha256":"553ee0f8f28e8202a57013c36ddd4d2dda618a1e44e40761f6b9c8c490b96d20","bytes":474812},{"path":"/assets/example-DDSTulSS.js","sha256":"6e6b79c81086480a78948ac5da4b70d40bbedc3b1a24ddaa6f916deb1af32401","bytes":6948},{"path":"/assets/forecast-DX7UeAGk.js","sha256":"8edba36a0955c51fe6ae811aec6690d40c435c49fc16038255b8186f792b6662","bytes":18386},{"path":"/assets/full.esm-BGkYuDGW.js","sha256":"2167b107fec8933b8b7793bea74138c485a2531353e040118efc250623687388","bytes":73734},{"path":"/assets/guides-Btcyxp-U.css","sha256":"f1bd0ef5bcc17eab1b145a88990afefb5c8b162b4fadd6c6794b92432798fd22","bytes":3550},{"path":"/assets/guides-BwhjM-tc.js","sha256":"cc8632eb160e0c76f350d4dab52a85232710ee8ef06468dadaa9420a1bc78df8","bytes":9449},{"path":"/assets/index-CYR4uP66.css","sha256":"9422a691810d3b0d4eb018776e2c4a274f2214906d67dba057418d8eb5fa1634","bytes":119909},{"path":"/assets/index-w_arCvSB.js","sha256":"b2f2e808feff5c5f0a33cf302a06fd823257933071e725c78d96f0c820dbc76f","bytes":680899},{"path":"/assets/jsx-runtime-BpP6AShq.js","sha256":"14e21809953bf8c39dfb4ee4cc355ce518867f2f28b36b670b2fb6f4142a78a9","bytes":4109},{"path":"/assets/ocr/00eaba8b51c4f8ea52/chi_sim.traineddata","sha256":"9784f7c917c546424b690fcde708ce1f604a4393d08bb51ddab146d7d7c794e6","bytes":2471033},{"path":"/assets/ocr/00eaba8b51c4f8ea52/tesseract-core-lstm.wasm.js","sha256":"eef5f8b2f8e20e150680b20adaec4a60babafee3adbe8a94583c81fee46e8680","bytes":3896484},{"path":"/assets/ocr/00eaba8b51c4f8ea52/tesseract-core-simd-lstm.wasm.js","sha256":"c58b46a4c796c0b8afccf77591d5b875b6896b45d402bbce8caa6f5362447b38","bytes":3899472},{"path":"/assets/ocr/00eaba8b51c4f8ea52/worker.min.js","sha256":"576b7df7e3393e137e51849357c9adb53fe7ac1bb69bfa06cf3d61520f182c6d","bytes":111307},{"path":"/assets/overview-CorRFoa7.css","sha256":"4738cf4b1f629d5230fba98c4fefa7fa4de19003779827569eb2b2dc02327bc4","bytes":5743},{"path":"/assets/overview-XsTg38kk.js","sha256":"d4456e897941fb0eba632d8e99783586a115b4418fbf67c4bff31e98ca60fba5","bytes":52001},{"path":"/assets/planning-C-sAQnGf.css","sha256":"d8b417e1aecad4de3ad9bbef701ef12e99c9cda9f3ca3beafa43b00c2827ffc2","bytes":5989},{"path":"/assets/planning-CLV9khuf.js","sha256":"eda5d0957b65bde8d2f053bf258ce02adf8143a1106c3954f2a4666e3ca68d6e","bytes":58640},{"path":"/assets/plans-D4muZw26.js","sha256":"f520e1b6e9b89130049eaa599c89695377c54b921a52d61b9d99007d037826ca","bytes":58986},{"path":"/assets/react-B8SKf8RM.js","sha256":"91d135f3e5cf65458b1a8e0d290fc9a14f604c24c9958cd96c7c5422d6ef8db6","bytes":7876},{"path":"/assets/records-BAfK9tnW.js","sha256":"f9dde987748d727246f054e94c69d9ea5e90ba51910fa7f46128b8c11634eec6","bytes":59388},{"path":"/assets/records-CKlhYfWu.css","sha256":"9e2c2c21dd6b80dc3621b143c0bd9091e34be76125541bdf5af8ce938ca02a75","bytes":6437},{"path":"/assets/rolldown-runtime-COiEfhsA.js","sha256":"174e7e98105b02138bee9b4c62dfc8a01980db395f9e6c916db999c091115562","bytes":1116},{"path":"/assets/rounds-DIVLA_aV.js","sha256":"2291b575db5c1835ff9a4cc515af34a4b1758a6b908ea2391be994f7eb66d7e3","bytes":5179},{"path":"/assets/settings-NuLcYe4W.css","sha256":"c6db5a3a1ac6d3db37d887aa9d4a5278f86f3bcf2f0bc49e5bb042d4732bb3ca","bytes":5586},{"path":"/assets/settings-tyRxcGi8.js","sha256":"2a9ca1d0e4ddf2b6ef6123a5bdd092158e23aa867eb200a26a8b21399a5eb764","bytes":56723},{"path":"/assets/text-C0PETzUC.js","sha256":"c00cf3c32c9597ff2beb92845291bb6bf80ef795f4bb1905ef952a5df94dd9d2","bytes":6322},{"path":"/assets/time-XXCUR_TY.js","sha256":"c7cf24d47bc084990a4a93b9aa6291eba40f011dcd5359d2c88fd0c9cdead304","bytes":6631},{"path":"/assets/timeline-D7bk101v.js","sha256":"a18a4adee38c2cdcd802a096a0f27ab007946bbdb5e6aeaf493da66584db8516","bytes":9002},{"path":"/assets/tour-DViDd3_d.js","sha256":"2e5a7e0a15871aed9832e1626a3294d32c21bec268d0917ef9ac3c9cf762fb26","bytes":7286},{"path":"/assets/tutorial-CEaacl6D.js","sha256":"50ae407e0ae85ca0a90b0bedbbe6d141c827b2a8b0e8067ae63895540f1079b9","bytes":6428},{"path":"/assets/validation.worker-Bmn6EFjs.js","sha256":"6930c441ed2a98bbb1e81db9078c11757fd9f0b77dafe83cebdc2e62c4df3fa8","bytes":58200},{"path":"/icon-192.png","sha256":"1f475d1dd106d36f3a091fcd965795b53cf797af3846d5a24f2bc73a77be535b","bytes":7219},{"path":"/icon-512.png","sha256":"f840d3d66bce43edafd0bdf5da81bb5161a7133e1da03a4d060932e263fda2f2","bytes":21649},{"path":"/icon.svg","sha256":"291cc79698063affa823c6cbbdf4c392f63006665bfa1ae6cccfd6f1e577e024","bytes":430},{"path":"/index.html","sha256":"5f9430e4a591b00d0b43677aa710a161953c6c396d894c9261b8fac874dc08b6","bytes":1796},{"path":"/manifest.webmanifest","sha256":"b464758bfc3298cc66ecff968d3c95e9e75731313567cf57074b2674178d0b87","bytes":645},{"path":"/notices/bootstrap-icons.txt","sha256":"0fb3e11bd57e896c5a512afd64864d28a37de45d19835016c87ca1ad19ead969","bytes":1093},{"path":"/notices/echarts.txt","sha256":"d491d358344f842685c1b1585970999db65fe30ecf7ef3867af8814f4016c016","bytes":168},{"path":"/notices/language-data.txt","sha256":"f076d5d42e63afd4ec68e1d30d48150fefe14f31a62e6204d3b1fbd5836e3899","bytes":1401},{"path":"/notices/ocr-core.txt","sha256":"c6596eb7be8581c18be736c846fb9173b69eccf6ef94c5135893ec56bd92ba08","bytes":11358},{"path":"/notices/ocr-worker.txt","sha256":"45f54171aeaa1d10c0c1a66f374b7bba1f02472b1487fbe892eec04f840002ac","bytes":466},{"path":"/notices/tesseract.txt","sha256":"b40930bbcf80744c86c46a12bc9da056641d722716c378f5659b9e555ef833e1","bytes":11357},{"path":"/ridges.jpg","sha256":"ed0518aa9a0d4b9a75e2285095633e6605f2e8249116e279262cee37473153f7","bytes":268499}]}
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
