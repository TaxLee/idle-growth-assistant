import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { posix, resolve } from 'node:path'
import { loadPublication, getPort } from './preview.mjs'

const pages = process.argv.includes('--pages')
const directory = pages ? 'dist-pages' : 'dist'
const prefix = pages ? '/idle-growth-assistant' : ''
export const build = loadPublication(resolve(directory), prefix)
const read = (path) => {
  const bytes = build.files.get(path)
  assert.ok(bytes?.length, '发布文件缺失 ' + path)
  return bytes.toString('utf8')
}
const launcher = readFileSync('Start.command', 'utf8')
const stamp = launcher.match(/^launcher_version='(\d{4}-\d\d-\d\d\.\d+)'$/m)?.[1]
assert.ok(stamp, '缺少启动版本')
if (process.platform !== 'win32')
  assert.ok((statSync('Start.command').mode & 0o111) !== 0, '启动器没有执行权限')
assert.equal(getPort(), 5183)
assert.throws(() => getPort('5173'))
const html = read('/index.html')
assert.ok(html.includes('name="launcher-version" content="' + stamp + '"'))
assert.ok(!html.includes('%VITE_') && !html.includes('/@vite/client'))
assert.ok(html.includes('lang="zh-CN"'))
const app = JSON.parse(read('/manifest.webmanifest'))
assert.equal(app.start_url, prefix + '/calculator')
assert.equal(app.scope, prefix + '/')
assert.equal(app.display, 'standalone')
for (const { src, sizes } of app.icons) {
  assert.ok(src.startsWith(prefix + '/'))
  const icon = build.files.get(src.slice(prefix.length))
  assert.ok(icon?.length, '缺少安装图标')
  if (src.endsWith('.png'))
    assert.equal(icon.readUInt32BE(16) + 'x' + icon.readUInt32BE(20), sizes)
}
const { worker, ...inventory } = JSON.parse(read('/offline.json'))
const template = readFileSync('scripts/service-worker.js', 'utf8')
assert.ok(worker)
assert.equal(
  read('/sw.js'),
  template.replace("'__BUILD_MANIFEST__'", () => JSON.stringify(inventory)),
  '工作线程清单与构建不符',
)
// The inventory proves consistency, not that a file was meant for publication.
// Vite copies public/ verbatim, including any mistakenly saved local files.
assert.match(inventory.ocrRoot, /^\/assets\/ocr\/[a-f0-9]{18}$/)
const fixed = new Set([
  '/index.html',
  '/manifest.webmanifest',
  '/sw.js',
  '/offline.json',
  '/icon.svg',
  '/icon-192.png',
  '/icon-512.png',
  '/THIRD-PARTY-LICENSES.md',
  '/notices/language-data.txt',
  '/notices/ocr-core.txt',
  '/notices/ocr-worker.txt',
  '/notices/tesseract.txt',
  '/notices/echarts.txt',
  '/notices/bootstrap-icons.txt',
  '/ridges.jpg',
  inventory.ocrRoot + '/worker.min.js',
  inventory.ocrRoot + '/chi_sim.traineddata',
  inventory.ocrRoot + '/tesseract-core-lstm.wasm.js',
  inventory.ocrRoot + '/tesseract-core-simd-lstm.wasm.js',
])
for (const path of fixed) assert.ok(build.files.get(path)?.length, '发布文件缺失 ' + path)
const paths = Array.from(build.files.keys()).sort()
const onDisk = readdirSync(directory, { recursive: true, withFileTypes: true })
  .filter((d) => d.isFile() && !d.name.startsWith('.'))
  .map(
    (d) => '/' + posix.relative(directory, d.parentPath.replaceAll('\\', '/') + '/' + d.name),
  )
  .sort()
assert.deepEqual(paths, onDisk, '发布目录出现不在清单内的文件')
for (const path of paths) {
  if (fixed.has(path)) continue
  const chunk = /^\/assets\/[\w.-]+-[\w-]{8}\.(?:css|js)$/.test(path)
  const font = /^\/assets\/bootstrap-icons-[\w-]{8}\.woff2?$/.test(path)
  assert.ok((chunk || font) && !existsSync('public' + path), '非发布资源 ' + path)
  if (path.endsWith('.js')) {
    const script = read(path)
    // Every reference to an emitted chunk must survive a release swap.
    for (const entry of script.matchAll(
      /(?:\bfrom|\bimport)\s*(?:\(\s*)?["'](\.\/[\w.-]+\.js)["']/g,
    ))
      assert.ok(
        build.files.has(posix.resolve(posix.dirname(path), entry[1])),
        '缺失模块 ' + entry[1],
      )
    assert.ok(
      !script.includes('/Users/') && !script.includes('/private/tmp/'),
      '发布文件包含本机绝对路径',
    )
  }
}
for (const [, url] of html.matchAll(/ (?:href|src)="([^"]+)"/g)) {
  assert.ok(
    url.startsWith(prefix + '/') && build.files.has(url.slice(prefix.length)),
    '入口所需文件无效 ' + url,
  )
}
const sum = (list) => list.reduce((n, x) => n + x.bytes, 0)
const ocr = inventory.assets.filter((f) => f.path.startsWith(inventory.ocrRoot + '/'))
const base = sum(inventory.assets) - sum(ocr)
const sha256 = createHash('sha256').update(build.files.get('/offline.json')).digest('hex')
console.log(
  JSON.stringify({
    launcher: stamp,
    release: build.version,
    sha256,
    files: paths.length,
    baseBytes: base,
    recognitionBytes: sum(ocr),
  }),
)
