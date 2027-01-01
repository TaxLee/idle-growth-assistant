import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const pages = process.argv.includes('--pages')
const directory = pages ? 'dist-pages' : 'dist'
if (pages) {
  const base = '/idle-growth-assistant'
  const path = join(directory, 'manifest.webmanifest')
  const manifest = JSON.parse(readFileSync('public/manifest.webmanifest', 'utf8'))
  for (const key of ['id', 'start_url', 'scope']) manifest[key] = base + manifest[key]
  for (const icon of manifest.icons) icon.src = base + icon.src
  writeFileSync(path, JSON.stringify(manifest) + '\n')
}
const template = readFileSync(new URL('service-worker.js', import.meta.url), 'utf8')
const indexPath = join(directory, 'index.html')
const entry = readFileSync(indexPath, 'utf8').replace(
  /<meta name="growth-release" content="[a-f0-9]{64}">/,
  '',
)
if (!entry.includes('</head>')) throw Error('入口页缺少 head 结束标签')

function sha256(data) {
  return createHash('sha256').update(data).digest('hex')
}

function collect(base = '') {
  const paths = []
  for (const item of readdirSync(join(directory, base), { withFileTypes: true })) {
    if (item.name.startsWith('.')) continue
    const path = base + '/' + item.name
    if (['/sw.js', '/offline.json', '/_headers', '/_redirects'].includes(path)) continue
    if (item.isDirectory()) paths.push(...collect(path))
    else if (item.isFile() && /^[a-zA-Z0-9_./-]+$/.test(path)) paths.push(path)
    else throw Error('发布目录含不支持的资源路径 ' + path)
  }
  return paths
}

function describe(path, bytes) {
  if (!bytes.byteLength) throw Error('发布资源为空 ' + path)
  return { path, sha256: sha256(bytes), bytes: bytes.byteLength }
}

const paths = collect().sort()
const models = paths.filter((path) => path.startsWith('/assets/ocr/'))
const ocrRoot = models[0]?.slice(0, models[0].lastIndexOf('/'))
if (!ocrRoot || !/^\/assets\/ocr\/[\w-]+$/.test(ocrRoot)) throw Error('缺少本机识别资源目录')
const modelsRequired = [
  'chi_sim.traineddata',
  'tesseract-core-lstm.wasm.js',
  'tesseract-core-simd-lstm.wasm.js',
  'worker.min.js',
]
for (const path of [
  '/icon.svg',
  '/icon-192.png',
  '/icon-512.png',
  '/manifest.webmanifest',
  ...modelsRequired.map((file) => ocrRoot + '/' + file),
]) {
  if (!paths.includes(path)) throw Error('发布资源缺失 ' + path)
}
if (models.length !== modelsRequired.length) throw Error('发布目录含非本版识别资源')
const assets = paths.map((path) =>
  describe(
    path,
    path === '/index.html' ? Buffer.from(entry) : readFileSync(join(directory, path)),
  ),
)

// Hash the unmarked HTML and worker template once to avoid a circular digest.
const version = sha256(JSON.stringify([sha256(template), assets]))
const html = entry.replace(
  '</head>',
  '<meta name="growth-release" content="' + version + '"></head>',
)
assets[paths.indexOf('/index.html')] = describe('/index.html', Buffer.from(html))
const release = { version, ocrRoot, assets }
const marker = "'__BUILD_MANIFEST__'"
if (!template.includes(marker)) throw Error('工作线程缺少资源清单标记')
const worker = template.replace(marker, () => JSON.stringify(release))
writeFileSync(indexPath, html)
writeFileSync(join(directory, 'sw.js'), worker)
writeFileSync(
  join(directory, 'offline.json'),
  JSON.stringify({ ...release, worker: sha256(worker) }) + '\n',
)
