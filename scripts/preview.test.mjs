import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { getPort, loadPublication, resolveRequest } from './preview.mjs'
const digest = (text) => createHash('sha256').update(text).digest('hex')
const version = digest('one')
const index =
  '<meta name="growth-release" content="' +
  version +
  '"><script type="module" src="/app.js"></script><link rel="stylesheet" href="/app.css">'
const bytes = (path, text) => ({ path, sha256: digest(text), bytes: Buffer.byteLength(text) })
test('reserves the original origin even for alternate test launches', () => {
  assert.equal(getPort(), 5183)
  for (const port of ['5173', '80', '90000', 'abc', '1.5']) assert.throws(() => getPort(port))
})
test('only verified publication files and approved routes are reachable', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'journal-server-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const { worker } = publicationFixture(dir)
  const publication = loadPublication(dir)
  assert.equal(publication.version, version)
  assert.equal(resolveRequest('/forecast?view=rounds', publication).toString(), index)
  assert.equal(resolveRequest('/sw.js?v=2', publication).toString(), worker)
  for (const url of [
    '/src/main.tsx',
    '/Start.command',
    '/private.json',
    '/.git',
    '/docs/PRD.md',
    '/assets/unknown.js',
    '/fixtures/level_history_2026.txt',
  ])
    assert.equal(resolveRequest(url, publication), undefined)
  writeFileSync(join(dir, 'index.html'), 'different')
  assert.throws(() => loadPublication(dir), /校验/)
  assert.equal(resolveRequest('/calculator', publication).toString(), index)
})

function publicationFixture(dir) {
  const contents = [
    ['/index.html', index],
    ['/app.js', 'app'],
    ['/app.css', 'style'],
  ]
  for (const [path, content] of contents) writeFileSync(join(dir, path), content)
  const record = {
    version,
    ocrRoot: '/assets/ocr/fixture',
    assets: contents.map(([path, content]) => bytes(path, content)),
  }
  const worker = declare(dir, record)
  return { worker, record }
}
function declare(dir, record) {
  const worker = 'const release = ' + JSON.stringify(record) + '\n'
  writeFileSync(join(dir, 'sw.js'), worker)
  writeFileSync(
    join(dir, 'offline.json'),
    JSON.stringify({ ...record, worker: digest(worker) }),
  )
  return worker
}
test('a partial manifest cannot replace the working publication even if its version tag matches', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'journal-partial-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const { worker, record } = publicationFixture(dir)
  const before = loadPublication(dir)
  const missing = { ...record, assets: record.assets.filter((x) => x.path !== '/app.js') }
  writeFileSync(
    join(dir, 'offline.json'),
    JSON.stringify({ ...missing, worker: digest(worker) }),
  )
  assert.throws(() => loadPublication(dir), /清单/)
  assert.equal(resolveRequest('/app.js', before).toString(), 'app')
  for (const path of ['/app.js', '/app.css']) {
    declare(dir, { ...record, assets: record.assets.filter((x) => x.path !== path) })
    assert.throws(() => loadPublication(dir), /入口/)
  }
})
