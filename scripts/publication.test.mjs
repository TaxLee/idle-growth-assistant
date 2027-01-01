import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

test('静态打包在创建目标目录前拒绝混入清单的存档、截图和非发布资源', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'growth-release-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const dist = join(cwd, 'dist')
  const ocr = 'assets/ocr/001122334455667788'
  mkdirSync(join(cwd, 'scripts'))
  for (const file of [
    'check-release.mjs',
    'preview.mjs',
    'offline.mjs',
    'service-worker.js',
    'netlify.mjs',
  ]) {
    copyFileSync('scripts/' + file, join(cwd, 'scripts', file))
  }
  writeFileSync(join(cwd, 'Start.command'), "launcher_version='2027-01-01.1'\n", {
    mode: 0o755,
  })
  const put = (name, data = 'dummy') => writeFileSync(join(dist, name), data)
  for (const dir of ['notices', ocr]) mkdirSync(join(dist, dir), { recursive: true })
  put(
    'index.html',
    '<html lang="zh-CN"><head><meta name="launcher-version" content="2027-01-01.1"><script src="/assets/index-Cabc_42-.js"></script></head></html>',
  )
  put(
    'manifest.webmanifest',
    JSON.stringify({ start_url: '/calculator', scope: '/', display: 'standalone', icons: [] }),
  )
  for (const file of [
    'assets/index-Cabc_42-.js',
    'assets/full.esm-BGkYuDGW.js',
    'assets/bootstrap-icons-DJdhg9lH.woff2',
    'assets/CheckPanel-DebCZxu9.css',
    'icon.svg',
    'icon-192.png',
    'icon-512.png',
    'ridges.jpg',
    'THIRD-PARTY-LICENSES.md',
  ])
    put(file)
  for (const name of [
    'bootstrap-icons',
    'echarts',
    'tesseract',
    'ocr-worker',
    'ocr-core',
    'language-data',
  ])
    put('notices/' + name + '.txt')
  for (const file of [
    'worker.min.js',
    'chi_sim.traineddata',
    'tesseract-core-lstm.wasm.js',
    'tesseract-core-simd-lstm.wasm.js',
  ])
    put(ocr + '/' + file)
  function pack(folder) {
    const run = (...args) => spawnSync(process.execPath, args, { cwd, encoding: 'utf8' })
    const collect = run('scripts/offline.mjs')
    assert.equal(collect.status, 0, collect.stderr)
    return run('scripts/netlify.mjs', folder)
  }
  const ok = pack('valid')
  assert.equal(ok.status, 0, ok.stderr)
  const published = (file) => readFileSync(join(cwd, 'valid', file), 'utf8')
  assert.equal(published('offline-entry.txt'), published('index.html'))
  assert.match(published('_headers'), /\/offline-entry\.txt\n {2}Content-Type: text\/plain/)
  const routes = published('_redirects').trim().split('\n')
  assert.equal(routes.length, 6)
  for (const route of ['calculator', 'records', 'overview', 'forecast', 'guides', 'settings']) {
    assert.ok(routes.includes('/' + route + ' /index.html 200'))
  }
  mkdirSync(join(cwd, 'public', 'assets'), { recursive: true })
  writeFileSync(join(cwd, 'public', 'assets', 'slot-20270101.js'), 'dummy')
  for (const name of [
    'assets/slot-1.json',
    'assets/level.png',
    'notices/archive-2027.json',
    'notices/private.txt',
    'assets/test.js',
    'icon-copy.jpg',
    'assets/slot-20270101.js',
  ]) {
    put(name)
    const attempt = pack('denied')
    assert.notEqual(attempt.status, 0, name)
    assert.match(attempt.stderr, /非发布资源/)
    assert.equal(existsSync(join(cwd, 'denied')), false)
    rmSync(join(dist, name))
  }
})
