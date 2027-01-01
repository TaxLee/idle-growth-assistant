import { execFileSync } from 'node:child_process'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { beforeEach, afterEach, expect, it } from 'vitest'
import { hash, origin, Site } from './testing'

let folder: string
let dist: string
let site: Site
const build = () =>
  execFileSync(process.execPath, [resolve('scripts/offline.mjs')], {
    cwd: folder,
    stdio: 'pipe',
  })
const read = (path: string) => readFileSync(join(dist, path), 'utf8')
const shared = [
  'worker.min.js',
  'tesseract-core-lstm.wasm.js',
  'tesseract-core-simd-lstm.wasm.js',
  'chi_sim.traineddata',
].map((file) => '/assets/ocr/0123456789ab/' + file)
const shell = [
  '/icon.svg',
  '/icon-192.png',
  '/icon-512.png',
  '/manifest.webmanifest',
  '/assets/lazy.js',
]
function deploy(tag: string, models = shared) {
  const html =
    '<html><head><script type="module" src="/assets/' +
    tag +
    '.js"></script>' +
    '<link rel="modulepreload" href="/assets/pre-' +
    tag +
    '.js">' +
    '<link rel="stylesheet" href="/assets/' +
    tag +
    '.css"></head></html>'
  writeFileSync(join(dist, '/index.html'), html)
  writeFileSync(join(dist, '/assets/' + tag + '.js'), tag)
  const extras = ['/assets/pre-' + tag + '.js', '/assets/' + tag + '.css']
  for (const path of extras) writeFileSync(join(dist, path), tag)
  build()
  for (const path of [
    ...shell,
    ...models,
    ...extras,
    '/index.html',
    '/assets/' + tag + '.js',
  ]) {
    site.files.set(path, read(path))
  }
  site.files.set('/offline.json', read('/offline.json'))
  const version = read('/index.html').match(
    /name="growth-release" content="([a-f0-9]{64})"/,
  )?.[1]
  if (!version) throw Error('入口未标记构建摘要')
  return { version, script: read('/sw.js') }
}

beforeEach(() => {
  site = new Site()
  folder = mkdtempSync(join(import.meta.dirname, '.fixture-'))
  dist = join(folder, 'dist')
  mkdirSync(join(dist, 'assets/ocr/0123456789ab'), { recursive: true })
  for (const path of [...shared, ...shell]) writeFileSync(join(dist, path), 'file-' + path)
})
afterEach(() => rmSync(folder, { recursive: true, force: true }))

function worker(script: string, clients: string[] = ['a'], registration: object = {}) {
  const listeners = new Map<string, (event: object) => void>()
  let claims = 0
  const source = (id: string) => ({ id, url: origin + '/settings', type: 'window' })
  runInNewContext(script, {
    location: new URL('/sw.js', origin),
    registration,
    caches: site.storage,
    fetch: site.network,
    Request,
    Response,
    Headers,
    URL,
    crypto,
    btoa,
    clients: {
      matchAll: async () => clients.map(source),
      claim: async () => {
        claims++
      },
    },
    skipWaiting: async () => {},
    addEventListener: (name: string, listener: (event: object) => void) =>
      listeners.set(name, listener),
  })
  async function emit(name: string, values: object = {}) {
    const jobs: Promise<unknown>[] = []
    listeners.get(name)?.({ ...values, waitUntil: (job: Promise<unknown>) => jobs.push(job) })
    await Promise.all(jobs)
  }
  return {
    install: () => emit('install'),
    activate: () => emit('activate'),
    claims: () => claims,
    async inspect(version: string, id = 'a', repair = false) {
      let reply: unknown
      await emit('message', {
        origin,
        source: source(id),
        data: { type: 'STATUS', version, repair },
        ports: [
          {
            postMessage: (value: unknown) => {
              reply = value
            },
          },
        ],
      })
      return reply
    },
    async get(
      path: string,
      id = 'a',
      mode = 'same-origin',
      method = 'GET',
      target = 'new-document',
    ) {
      let response: Promise<Response> | undefined
      const request = { url: new URL(path, origin).href, mode, method, headers: new Headers() }
      await emit('fetch', {
        request,
        clientId: id,
        resultingClientId: mode === 'navigate' ? target : '',
        respondWith: (job: Promise<Response>) => {
          response = job
        },
      })
      return response
    },
  }
}

it('同一批文件反复构建逐字节一致，内容等长替换会更新版本与摘要', () => {
  const first = deploy('a')
  const manifest = read('/offline.json')
  const html = read('/index.html')
  build()
  expect(read('/index.html')).toBe(html)
  expect(read('/sw.js')).toBe(first.script)
  expect(read('/offline.json')).toBe(manifest)
  expect(manifest).toContain(hash(html))
  expect(manifest).toContain(hash(first.script))
  expect(manifest).not.toContain(folder)
  writeFileSync(join(dist, 'assets/lazy.js'), 'File-/assets/lazy.js')
  build()
  expect(read('/index.html')).not.toContain(first.version)
  expect(read('/sw.js')).not.toBe(first.script)
})
it('构建拒绝缺少字库的发行包', () => {
  rmSync(join(dist, shared[3]))
  expect(() => deploy('a')).toThrow(/chi_sim/)
})
it('核对后基础包独立接管，断网刷新所有入口，忽略外站、无关路径和非 GET', async () => {
  const a = deploy('a')
  const app = worker(a.script)
  await app.install()
  expect(site.downloads).toEqual(expect.arrayContaining(shell))
  expect(site.downloads.some((path) => shared.includes(path))).toBe(false)
  await app.activate()
  expect(app.claims()).toBe(1)
  expect(await app.inspect(a.version)).toMatchObject({
    version: a.version,
    ready: true,
    update: false,
  })
  site.online = false
  for (const path of [
    '/',
    '/records',
    '/calculator?launch=x',
    '/overview',
    '/forecast?view=query',
    '/guides',
    '/settings',
  ]) {
    expect(await (await app.get(path, 'a', 'navigate'))?.text()).toContain(a.version)
  }
  expect(await (await app.get('/assets/lazy.js'))?.text()).toBe(read('/assets/lazy.js'))
  expect(await app.get('https://other.invalid/assets/lazy.js')).toBeUndefined()
  expect(await app.get('/private', 'a', 'navigate')).toBeUndefined()
  expect(await app.get('/assets/lazy.js', 'a', 'same-origin', 'POST')).toBeUndefined()
  site.online = true
  const b = deploy('b')
  expect(
    await (await app.get('/calculator?launch=current', 'a', 'navigate'))?.text(),
  ).toContain(b.version)
  expect(await (await app.get('/calculator', 'a', 'navigate'))?.text()).toContain(a.version)
})
it('检出被驱逐或损坏的文件，仅修复损坏项，下载校验失败时不宣告就绪', async () => {
  const a = deploy('a')
  const app = worker(a.script)
  await app.install()
  await app.activate()
  const cache = await site.storage.open('growth-ledger:shell:' + a.version)
  await cache.delete('/assets/lazy.js')
  await cache.put('/icon.svg', new Response('bad'))
  site.downloads = []
  expect(await app.inspect(a.version)).toMatchObject({ ready: false })
  expect(site.downloads).toEqual([])
  site.files.set('/icon.svg', 'also bad')
  expect(await app.inspect(a.version, 'a', true)).toMatchObject({ ready: false })
  site.files.set('/icon.svg', read('/icon.svg'))
  site.downloads = []
  expect(await app.inspect(a.version, 'a', true)).toMatchObject({ ready: true })
  expect(site.downloads.sort()).toEqual(['/assets/lazy.js', '/icon.svg'])
})
it('拒绝坏版本，连续升级保留旧标签，回退安装失败及清理均不影响他站缓存', async () => {
  const other = await site.storage.open('another-app')
  await other.put('/assets/a.js', new Response('wrong'))
  const a = deploy('a')
  const old = worker(a.script)
  await old.install()
  await old.activate()
  await old.inspect(a.version)
  rmSync(join(dist, 'assets/a.js'))
  const b = deploy('b')
  site.files.set('/assets/b.js', 'bad')
  await expect(worker(b.script).install()).rejects.toThrow()
  expect(await site.storage.keys()).not.toContain('growth-ledger:shell:' + b.version)
  site.files.set('/assets/b.js', 'b')
  const next = worker(b.script)
  await next.install()
  await next.activate()
  expect(await next.inspect(a.version)).toMatchObject({ update: true, ready: true })
  expect(await next.inspect(b.version, 'b')).toMatchObject({ update: false, ready: true })
  site.online = false
  await expect(old.install()).rejects.toThrow()
  expect(await (await next.get('/assets/a.js'))?.text()).toBe('a')
  site.online = true
  const third = worker(deploy('c').script, ['a', 'b'])
  await third.install()
  await third.activate()
  site.online = false
  expect(await (await third.get('/assets/a.js'))?.text()).toBe('a')
  site.online = true
  const fourth = worker(deploy('d').script, ['b'])
  await fourth.install()
  await fourth.activate()
  const names = await site.storage.keys()
  expect(names).not.toContain('growth-ledger:shell:' + a.version)
  expect(names).toContain('growth-ledger:shell:' + b.version)
  expect(names).toContain('another-app')
})
it('首次启动较新页面时，旧线程不会宣称新页面已离线就绪', async () => {
  const first = deploy('a')
  const app = worker(first.script)
  await app.install()
  await app.activate()
  const next = deploy('b')
  expect(await app.inspect(next.version)).toMatchObject({ ready: false, update: false })
})
it('静态资源的版本查询不改变真实摘要，断网时复用清单地址', async () => {
  const first = deploy('a')
  const app = worker(first.script)
  await app.install()
  await app.activate()
  site.online = false
  expect(await (await app.get('/assets/lazy.js?v=1'))?.text()).toBe(read('/assets/lazy.js'))
  expect(await (await app.get('/icon.svg?new=1'))?.text()).toBe(read('/icon.svg'))
})
it('入口被清理且服务器已换版时允许联网恢复，拒绝不匹配的网络入口', async () => {
  const a = deploy('a')
  const app = worker(a.script)
  await app.install()
  await app.activate()
  const cache = await site.storage.open('growth-ledger:shell:' + a.version)
  await cache.delete('/index.html')
  const b = deploy('b')
  site.files.set('/offline.json', read('/offline.json'))
  expect(await (await app.get('/records', 'a', 'navigate'))?.text()).toContain(b.version)
  site.files.set('/index.html', 'different site')
  expect((await app.get('/records', 'a', 'navigate'))?.status).toBe(503)
  expect((await app.get('/calculator?launch=x', 'a', 'navigate'))?.status).toBe(503)
})
it.each([false, true])(
  '识别包换代时只复用同一旧包中摘要仍逐项一致的完整引擎组，字库变更 %s',
  async (changed) => {
    const a = deploy('a')
    const first = worker(a.script)
    await first.install()
    await first.activate()
    await first.inspect(a.version)
    const old = await site.storage.open('growth-ledger:ocr:0123456789ab')
    const scalar = [shared[0], shared[1], shared[3]]
    for (const path of scalar) await old.put(path, new Response(read(path)))
    const renamed = shared.map((path) => path.replace('0123456789ab', '91abcdef3456'))
    renameSync(join(dist, 'assets/ocr/0123456789ab'), join(dist, 'assets/ocr/91abcdef3456'))
    writeFileSync(join(dist, renamed[2]), 'different SIMD')
    if (changed) writeFileSync(join(dist, renamed[3]), 'different language')
    const b = deploy('b', renamed)
    const next = worker(b.script)
    await next.install()
    site.online = false
    site.downloads = []
    await next.activate()
    const current = await site.storage.open('growth-ledger:ocr:91abcdef3456')
    expect((await current.keys()).length).toBe(changed ? 0 : 3)
    expect(site.downloads).toHaveLength(0)
    for (const path of scalar)
      expect(await (await next.get(path, 'a'))?.text()).toBe('file-' + path)
  },
)
it.each(['main', 'preload', 'style'])(
  '关键资源被回收且服务器已换版，应验证新入口及依赖，失效时提供可恢复提示 %s',
  async (missed) => {
    const a = deploy('a')
    const app = worker(a.script)
    await app.install()
    await app.activate()
    const cache = await site.storage.open('growth-ledger:shell:' + a.version)
    const path =
      missed === 'main'
        ? '/assets/a.js'
        : missed === 'preload'
          ? '/assets/pre-a.js'
          : '/assets/a.css'
    await cache.delete(path)
    site.files.delete(path)
    const b = deploy('b')
    const opened = await app.get('/records', 'a', 'navigate')
    expect(await opened?.text()).toContain(b.version)
    site.online = false
    expect(await (await app.get('/assets/b.js', 'new-document'))?.text()).toBe('b')
    site.online = true
    site.files.set('/assets/b.js', 'invalid')
    const failed = await app.get('/records', 'a', 'navigate')
    expect(failed?.status).toBe(503)
    expect(await failed?.text()).toMatch(/联网.*重新打开/)
  },
)
it('仅图标被清理时，断网依然能进入应用并独立核对识别包', async () => {
  const a = deploy('a')
  const app = worker(a.script)
  await app.install()
  await app.activate()
  await (await site.storage.open('growth-ledger:shell:' + a.version)).delete('/icon.svg')
  site.online = false
  expect(await (await app.get('/settings', 'a', 'navigate'))?.text()).toContain(a.version)
  expect(await app.inspect(a.version)).toMatchObject({
    ready: false,
    ocr: expect.arrayContaining([expect.objectContaining({ path: shared[0] })]),
  })
})
it.each(['/offline.json', '/assets/lazy.js'])(
  '新版就绪独立于旧标签资源是否完整 %s',
  async (path) => {
    const a = deploy('a')
    const old = worker(a.script)
    await old.install()
    await old.activate()
    await old.inspect(a.version)
    const b = deploy('b')
    const next = worker(b.script)
    await next.install()
    await next.activate()
    await (await site.storage.open('growth-ledger:shell:' + a.version)).delete(path)
    site.online = false
    expect(await next.inspect(a.version, 'a', true)).toMatchObject({
      ready: false,
      update: true,
    })
    expect(await next.inspect(b.version, 'b', false)).toMatchObject({
      ready: true,
      update: false,
    })
    await (await site.storage.open('growth-ledger:shell:' + b.version)).delete('/assets/b.js')
    expect(await next.inspect(a.version)).toMatchObject({ ready: false, update: false })
  },
)
it('启动器打开新版时旧线程不会因发现空的安装缓存而提示回退', async () => {
  const a = deploy('a')
  const app = worker(a.script)
  await app.install()
  await app.activate()
  const b = deploy('b')
  expect(await (await app.get('/calculator?launch=b', 'a', 'navigate'))?.text()).toContain(
    b.version,
  )
  await site.storage.open('growth-ledger:shell:' + b.version)
  expect(await app.inspect(b.version, 'new-document')).toMatchObject({
    ready: false,
    update: false,
    opening: true,
  })
})

it.each([true, false])('旧版基础包和窗口标记都被回收，激活时见过旧窗 %s', async (known) => {
  const a = deploy('a')
  const previous = worker(a.script)
  await previous.install()
  await previous.activate()
  await previous.inspect(a.version)
  const b = deploy('b')
  const current = worker(b.script)
  await current.install()
  if (known) await current.activate()
  await site.storage.delete('growth-ledger:shell:' + a.version)
  await site.storage.delete('growth-ledger:windows')
  if (!known) await current.activate()
  site.online = false
  expect(await current.inspect(a.version)).toMatchObject({
    ready: false,
    update: known,
    reopen: !known,
  })
  expect(await current.inspect(a.version, 'unrelated')).toMatchObject({
    ready: false,
    update: false,
    reopen: true,
  })
  expect(await current.inspect(b.version)).toMatchObject({ ready: true, update: false })
})

it('同版反复导航时清除失效窗口，保留同步打开的窗口和其他缓存键', async () => {
  const a = deploy('a')
  const clients = ['live']
  const app = worker(a.script, clients)
  await app.install()
  await app.activate()
  await app.inspect(a.version, 'live')
  const owners = await site.storage.open('growth-ledger:windows')
  await owners.put('/other', new Response('unrelated'))
  for (let index = 0; index < 100; index++) {
    clients[1] = 'tab-' + index
    await app.inspect(a.version, clients[1])
  }
  expect((await owners.keys()).length).toBeLessThan(24)
  clients.push('peer', 'second')
  await Promise.all(clients.map((id) => app.inspect(a.version, id)))
  for (const id of clients) expect(await owners.match('/__growth_window__/' + id)).toBeDefined()
  expect(await owners.match('/other')).toBeDefined()
})
it('新旧窗口共存后旧窗才关闭，后续检查回收旧包，安装中的包不受影响', async () => {
  const a = deploy('a')
  const original = worker(a.script)
  await original.install()
  await original.activate()
  await original.inspect(a.version)
  const b = deploy('b')
  const clients = ['a', 'b']
  const current = worker(b.script, clients)
  await current.install()
  await current.activate()
  await current.inspect(b.version, 'b')
  const previous = 'growth-ledger:shell:' + a.version
  expect(await site.storage.has(previous)).toBe(true)
  clients.shift()
  const future = 'growth-ledger:shell:' + hash('not-yet-active')
  await site.storage.open(future)
  await current.inspect(b.version, 'b')
  expect(await site.storage.has(previous)).toBe(false)
  expect(await site.storage.has(future)).toBe(true)
  const owners = await site.storage.open('growth-ledger:windows')
  expect(await owners.match('/__growth_window__/a')).toBeUndefined()
  expect(await owners.match('/__growth_window__/b')).toBeDefined()
})
it.each(['install', 'navigate', 'activate'])(
  '核对窗口时发生 %s，停止本次回收',
  async (action) => {
    const a = deploy('a')
    const original = worker(a.script)
    await original.install()
    await original.activate()
    await original.inspect(a.version)
    const b = deploy('b')
    const clients = ['a', 'b']
    const registration: { installing?: object; active: object } = { active: {} }
    const current = worker(b.script, clients, registration)
    await current.install()
    await current.activate()
    await current.inspect(b.version, 'b')
    clients.shift()
    const owners = await site.storage.open('growth-ledger:windows')
    const keys = owners.keys.bind(owners)
    owners.keys = async () => {
      if (action === 'install') registration.installing = {}
      if (action === 'navigate') await current.get('/records', 'b', 'navigate')
      if (action === 'activate') registration.active = {}
      return keys()
    }
    await current.inspect(b.version, 'b')
    expect(await site.storage.has('growth-ledger:shell:' + a.version)).toBe(true)
    expect(await owners.match('/__growth_window__/a')).toBeDefined()
    owners.keys = keys
    registration.installing = undefined
    await current.inspect(b.version, 'b')
    expect(await site.storage.has('growth-ledger:shell:' + a.version)).toBe(
      action === 'activate',
    )
  },
)

it('连续从启动器打开新构建时，窗口登记完成后回收已关闭版本的资源与窗口记录', async () => {
  let previous: ReturnType<typeof worker> | undefined
  for (let n = 0; n < 4; n++) {
    const release = deploy('r' + n)
    const id = 'tab-' + n
    if (previous) {
      expect(
        await (await previous.get('/calculator?launch=' + n, id, 'navigate'))?.text(),
      ).toContain(release.version)
      expect(await previous.inspect(release.version, 'new-document')).toMatchObject({
        ready: false,
        update: false,
      })
    }
    const current = worker(release.script, [id])
    await current.install()
    await current.activate()
    await current.inspect(release.version, id)
    expect(
      (await site.storage.keys()).filter((key) => key.startsWith('growth-ledger:shell:')),
    ).toEqual(['growth-ledger:shell:' + release.version])
    const owners = await site.storage.open('growth-ledger:windows')
    expect((await owners.keys()).map((request) => new URL(request.url).pathname)).toEqual([
      '/__growth_window__/' + id,
    ])
    previous = current
  }
})
it('延后回收仍保护未知窗口、在用旧版与之后才开始安装的构建', async () => {
  const first = deploy('old')
  const a = worker(first.script, ['keep', 'closed'])
  await a.install()
  await a.activate()
  await a.inspect(first.version, 'keep')
  await a.inspect(first.version, 'closed')
  const next = deploy('active')
  const b = worker(next.script, ['keep', 'opening', 'other'])
  await b.install()
  await b.activate()
  const future = 'growth-ledger:shell:' + hash('installing')
  await site.storage.open(future)
  await b.inspect(next.version, 'opening')
  const owners = await site.storage.open('growth-ledger:windows')
  expect(await owners.match('/__growth_window__/closed')).toBeDefined()
  await b.inspect(next.version, 'other')
  expect(await owners.match('/__growth_window__/closed')).toBeUndefined()
  expect(await site.storage.keys()).toContain(future)
  site.online = false
  expect(await (await b.get('/assets/old.js', 'keep'))?.text()).toBe('old')
})

it('两个窗口交错换版后断网，分别保留各自校验过的入口和预加载项', async () => {
  const a = deploy('a')
  const app = worker(a.script)
  await app.install()
  await app.activate()
  const b = deploy('b')
  for (const id of ['first', 'second']) {
    const opened = await app.get('/calculator?launch=x', 'a', 'navigate', 'GET', id)
    expect(await opened?.text()).toContain(b.version)
  }
  site.online = false
  for (const path of ['/assets/b.js', '/assets/pre-b.js', '/assets/b.css']) {
    for (const id of ['first', 'second'])
      expect(await (await app.get(path, id))?.text()).toBe('b')
  }
  for (const id of ['first', 'second'])
    expect(await app.inspect(b.version, id)).toMatchObject({ opening: true, ready: false })
  await expect(app.get('/assets/b.js', 'stranger')).rejects.toThrow()
  await expect(app.get('/assets/b.js', 'first')).rejects.toThrow()
})
