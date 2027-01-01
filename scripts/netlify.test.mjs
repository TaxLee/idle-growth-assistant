import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { runInNewContext } from 'node:vm'

const entry = '<html>离线测试</html>'
const item = {
  path: '/index.html',
  bytes: Buffer.byteLength(entry),
  sha256: createHash('sha256').update(entry).digest('hex'),
}
const source = readFileSync('scripts/service-worker.js', 'utf8').replace(
  "'__BUILD_MANIFEST__'",
  JSON.stringify({ assets: [item] }),
)

function runner(body, origin = 'https://test.netlify.app') {
  const saved = new Map()
  const requests = []
  const cache = {
    async put(k, r) {
      saved.set(k, r)
    },
    async addAll(files) {
      requests.push(...files)
    },
  }
  const cacheFiles = runInNewContext(source + '\ncacheFiles', {
    location: new URL(origin),
    crypto,
    Request,
    Response,
    URL,
    btoa,
    addEventListener() {},
    async fetch(req) {
      requests.push(req)
      return new Response(body, { headers: { 'Content-Type': 'text/plain' } })
    },
  })
  return { prepare: () => cacheFiles(cache, [item]), requests, saved }
}

test('托管页有额外内容时，仅缓存已校验的构建入口，拒绝同长度误码', async () => {
  const ok = runner(entry)
  await ok.prepare()
  assert.equal(ok.requests[0].url, 'https://test.netlify.app/offline-entry.txt')
  assert.match(ok.requests[0].integrity, /^sha256-/)
  const response = ok.saved.get('/index.html')
  assert.match(response.headers.get('content-type'), /^text\/html/)
  assert.equal(await response.text(), entry)
  const wrong = runner(entry.replace('测试', '错误'))
  await assert.rejects(wrong.prepare(), /入口校验失败/)
  assert.equal(wrong.saved.size, 0)
  const local = runner(entry, 'http://127.0.0.1:5183')
  await local.prepare()
  assert.equal(local.requests[0].url, 'http://127.0.0.1:5183/index.html')
})
