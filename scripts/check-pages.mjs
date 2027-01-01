import { chromium } from '@playwright/test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { extname } from 'node:path'
import { loadPublication } from './preview.mjs'

// Exercise Pages-style directory entries and the real service worker without
// contacting a deployed site, including during OCR resource preparation.
const origin = 'https://example.github.io'
const prefix = '/idle-growth-assistant'
const folder = 'dist-pages'
const { files, version } = loadPublication(folder, prefix)
const routes = ['calculator', 'overview', 'records', 'forecast', 'guides', 'settings']
for (const name of [
  ...routes.map((route) => '/' + route + '/index.html'),
  '/offline-entry.txt',
]) {
  const bytes = readFileSync(folder + name)
  assert.deepEqual(bytes, files.get('/index.html'))
  files.set(name, bytes)
}
const types = {
  '.html': 'text/html;charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain;charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
}
const browser = await chromium.launch({
  args: ['--host-resolver-rules=MAP * ~NOTFOUND', '--no-proxy-server'],
})
try {
  const context = await browser.newContext({
    baseURL: origin,
    locale: 'zh-CN',
    viewport: { width: 360, height: 800 },
  })
  const errors = []
  let offline = false
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.origin !== origin || !url.pathname.startsWith(prefix + '/')) {
      errors.push(url.pathname)
      return route.abort()
    }
    if (offline) return route.abort('internetdisconnected')
    const path = url.pathname.slice(prefix.length).replace(/\/$/, '/index.html')
    const body = files.get(path)
    if (!body) return route.fulfill({ status: 404, body: '' })
    return route.fulfill({
      status: 200,
      body,
      contentType: types[extname(path)] || 'application/octet-stream',
    })
  })
  const page = await context.newPage()
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(prefix + '/settings/?source=test#offline')
  await page.getByText('截图识别可离线使用。', { exact: true }).waitFor({ timeout: 25000 })
  assert.equal(page.url(), origin + prefix + '/settings?source=test#offline')
  assert.equal(
    await page.evaluate(async () => (await navigator.serviceWorker.ready).scope),
    origin + prefix + '/',
  )
  await page.close()
  offline = true
  await context.setOffline(true)
  const next = await context.newPage()
  next.on('pageerror', (error) => errors.push(error.message))
  for (const route of routes) {
    const response = await next.goto(prefix + '/' + route)
    assert.ok(response.fromServiceWorker(), route)
    await next.locator('main h1').first().waitFor({ timeout: 8000 })
    assert.equal(
      await next.locator('meta[name=growth-release]').getAttribute('content'),
      version,
    )
    assert.equal(new URL(next.url()).pathname, prefix + '/' + route)
  }
  assert.deepEqual(errors, [])
  console.log('Pages 离线重开与识别资源就绪，已检查 ' + routes.length + ' 个入口。')
} finally {
  await browser.close()
}
