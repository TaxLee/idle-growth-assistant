import { createHash } from 'node:crypto'
import { readFileSync, realpathSync } from 'node:fs'
import { join, sep, extname } from 'node:path'
import { createServer } from 'node:http'

const hash = (b) => createHash('sha256').update(b).digest('hex')
const routes = new Set([
  '/',
  '/calculator',
  '/overview',
  '/records',
  '/forecast',
  '/guides',
  '/settings',
])
const types = {
  '.html': 'text/html;charset=utf-8',
  '.js': 'text/javascript;charset=utf-8',
  '.css': 'text/css;charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webmanifest': 'application/manifest+json',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain;charset=utf-8',
  '.md': 'text/markdown;charset=utf-8',
}
export function getPort(value = '5183') {
  const port = Number(value)
  if (!Number.isInteger(port) || port < 1024 || port > 65535 || port === 5173)
    throw Error('预览端口无效。5173 专供原版使用。')
  return port
}
export function loadPublication(dir, prefix = '') {
  const root = realpathSync(dir)
  const files = new Map()
  function load(path, expected) {
    if (!/^\/[a-zA-Z0-9_/.-]+$/.test(path) || path.includes('..') || files.has(path))
      throw Error('资源清单路径无效。')
    const file = realpathSync(join(root, path))
    if (!file.startsWith(root + sep)) throw Error('资源路径越界。')
    const data = readFileSync(file)
    if (path !== '/offline.json' && hash(data) !== expected)
      throw Error('资源校验失败，请重新构建。' + path)
    files.set(path, data)
    return data
  }
  const manifest = JSON.parse(load('/offline.json').toString())
  const { version, assets, worker } = manifest
  if (!/^[a-f0-9]{64}$/.test(version) || !Array.isArray(assets)) throw Error('离线版本无效。')
  const script = load('/sw.js', worker)
  const embedded = { version, ocrRoot: manifest.ocrRoot, assets }
  if (!script.includes('const release = ' + JSON.stringify(embedded) + '\n'))
    throw Error('发布清单和离线程序不一致。请重新构建。')
  for (const { path, sha256, bytes } of assets) {
    if (load(path, sha256).length !== bytes) throw Error('资源长度校验失败。')
  }
  const entry = files.get('/index.html')?.toString()
  if (!entry?.includes('name="growth-release" content="' + version + '"'))
    throw Error('入口版本不一致。')
  let executable = false
  for (const [tag, kind] of entry.matchAll(/<(script|link)\b[^>]*>/gi)) {
    const isScript = kind.toLowerCase() === 'script'
    if (!isScript && !/\srel=["'](?:stylesheet|modulepreload)["']/i.test(tag)) continue
    const src = (isScript ? /\ssrc=["']([^"']+)["']/i : /\shref=["']([^"']+)["']/i).exec(
      tag,
    )?.[1]
    if (!src?.startsWith(prefix + '/') || !files.has(src.slice(prefix.length)))
      throw Error('缺少入口依赖，请重新构建。')
    if (isScript) executable = true
  }
  if (!executable) throw Error('缺少入口脚本。')
  return { version, files, tag: hash(root) }
}

function route(url) {
  const path = url.split('?')[0]
  return routes.has(path.replace(/\/$/, '') || '/') ? '/index.html' : path
}
export function resolveRequest(url, publication) {
  return publication.files.get(route(url))
}
export const appName = 'idle-growth-assistant'
export const health = '/_' + appName
export function preview(root, port, initial) {
  let current = initial
  return createServer((req, res) => {
    const host = '127.0.0.1:' + (port || req.socket.localPort)
    if (req.headers.host !== host || !['GET', 'HEAD'].includes(req.method)) {
      res.writeHead(403).end()
      return
    }
    const url = req.url ?? '/'
    if (url === health) {
      // A launch can follow an in-place upgrade. Swap the complete, verified
      // in-memory publication at once. An incomplete build can't replace it.
      try {
        current = loadPublication(root)
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
        res.end(JSON.stringify({ app: appName, version: current.version, tag: current.tag }))
      } catch {
        res.writeHead(503).end()
      }
      return
    }
    const data = resolveRequest(url, current)
    if (!data) {
      res.writeHead(404, { 'Cache-Control': 'no-store' }).end()
      return
    }
    res.writeHead(200, {
      'Content-Type': types[extname(route(url))] ?? 'application/octet-stream',
      'Content-Length': data.length,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy':
        "default-src 'self'; base-uri 'none'; frame-src 'none'; object-src 'none'; form-action 'none'; connect-src 'self' blob:; worker-src 'self' blob:; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'wasm-unsafe-eval'; font-src 'self' data:",
    })
    res.end(req.method === 'HEAD' ? undefined : data)
  })
}
