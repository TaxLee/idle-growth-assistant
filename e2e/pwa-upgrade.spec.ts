import { expect, test, type Page } from '@playwright/test'
import { createServer } from 'node:http'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { build } from 'vite'

async function backup(page: Page) {
  const downloaded = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出 JSON 备份' }).click()
  return JSON.parse(await readFile((await (await downloaded).path())!, 'utf8'))
}

test('启动入口打开最新生产页面，同时保留现有离线页面', async ({
  page,
  context,
}) => {
  await page.goto('/settings')
  await expect(page.getByText(/^离线已就绪/)).toBeVisible()
  await page.evaluate(async () => {
    const entry = '/index.html'
    const key = (await caches.keys()).find((name) =>
      name.startsWith('idle-growth-assistant:shell:'),
    )
    if (!key) throw new Error('缺少离线缓存')
    const cache = await caches.open(key)
    const old = await cache.match(entry)
    if (!old) throw new Error('缺少离线入口')
    const html = (await old.text()).replace(
      '<html ',
      '<html data-cached="true" ',
    )
    await cache.put(entry, new Response(html, { headers: old.headers }))
  })

  const offlinePage = await context.newPage()
  await offlinePage.goto('/overview')
  await expect(offlinePage.locator('html')).toHaveAttribute(
    'data-cached',
    'true',
  )

  const launched = await context.newPage()
  await launched.goto('/__idle-growth-start__.html')
  await expect(launched).toHaveURL(/\/calculator$/)
  expect(await launched.locator('html').getAttribute('data-cached')).toBeNull()
  await expect(offlinePage.locator('html')).toHaveAttribute(
    'data-cached',
    'true',
  )
})

test('安装中断后可重试；新版等待所有旧页关闭并保留旧库数据 @chromium', async ({
  page,
  context,
  baseURL,
}) => {
  const dir = await mkdtemp(join(tmpdir(), 'idle-growth-upgrade-'))
  // Serve two real production builds from a single origin, as on a deployment.
  let release: 'first' | 'second' = 'first'
  let incomplete = true
  const server = createServer(async (req, res) => {
    try {
      const path = new URL(req.url!, 'http://localhost').pathname
      res.setHeader('Cache-Control', 'no-store')
      if (
        path === '/legacy.html' ||
        (incomplete && path === '/icons/growth-512.png')
      ) {
        // A misconfigured host may return a successful HTML fallback for a missing asset.
        res.setHeader('Content-Type', 'text/html')
        res.end('<!doctype html><title>历史版本</title>')
      } else if (release === 'first') {
        const upstream = await fetch(new URL(path, baseURL))
        res.statusCode = upstream.status
        res.setHeader(
          'Content-Type',
          upstream.headers.get('content-type') ?? '',
        )
        res.end(Buffer.from(await upstream.arrayBuffer()))
      } else {
        const file = path.includes('.') ? path.slice(1) : 'index.html'
        const types: Record<string, string> = {
          js: 'application/javascript',
          css: 'text/css',
          html: 'text/html',
          png: 'image/png',
          webmanifest: 'application/manifest+json',
        }
        res.setHeader(
          'Content-Type',
          types[file.split('.').pop()!] ?? 'application/octet-stream',
        )
        res.end(await readFile(join(dir, file)))
      }
    } catch {
      res.writeHead(404).end()
    }
  })
  try {
    await build({
      build: { outDir: dir, emptyOutDir: false },
      logLevel: 'silent',
      plugins: [
        {
          name: 'second-release-marker',
          transformIndexHtml: (html) =>
            html.replace('<html ', '<html data-release="second" '),
        },
      ],
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const addr = server.address()
    if (!addr || typeof addr === 'string') throw new Error('测试站点未监听端口')
    const origin = 'http://127.0.0.1:' + addr.port

    await page.goto(origin + '/legacy.html')
    // Dexie v1 uses native IDB version 10. Seed before any current app JS runs.
    await page.evaluate(async () => {
      await caches.open('other-application')
      await new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('idle-growth-assistant', 10)
        open.onupgradeneeded = () => {
          const db = open.result
          const rows = db.createObjectStore('observations', { keyPath: 'id' })
          rows.createIndex('sourceFileId', 'sourceFileId')
          rows.createIndex('time.timestamp', 'time.timestamp')
          rows.add({
            id: 'old-level',
            level: '987654',
            source: 'manual',
            sequence: 0,
            time: {
              precision: 'minute',
              timestamp: Date.UTC(2026, 0, 1),
              timeZone: 'UTC',
            },
          })
          db.createObjectStore('events', { keyPath: 'id' }).createIndex(
            'type',
            'type',
          )
          db.createObjectStore('sources', { keyPath: 'id' })
          db.createObjectStore('metadata', { keyPath: 'id' }).add({
            id: 'state',
            revision: 1,
            settings: { timeZone: 'UTC' },
          })
        }
        open.onsuccess = () => {
          open.result.close()
          resolve()
        }
        open.onerror = () => reject(open.error)
      })
    })
    await page.goto(origin + '/settings')
    await expect(page.getByText(/^离线资源下载失败/)).toBeVisible()
    expect(await page.evaluate(() => caches.keys())).toEqual([
      'other-application',
    ])
    incomplete = false
    await page.getByRole('button', { name: '重新下载离线资源' }).click()
    await expect(page.getByText(/^离线已就绪/)).toBeVisible()
    const protocol = await context.newCDPSession(page)
    const manifest = await protocol.send('Page.getAppManifest')
    expect(manifest.errors).toEqual([])
    expect(JSON.parse(manifest.data!)).toMatchObject({
      start_url: '/calculator',
      scope: '/',
      display: 'standalone',
    })
    expect(
      (await protocol.send('Page.getInstallabilityErrors'))
        .installabilityErrors,
    ).toEqual([])
    await protocol.detach()
    const originalKeys = await page.evaluate(() => caches.keys())
    const saved = await backup(page)
    expect(saved.observations).toMatchObject([
      { id: 'old-level', level: '987654' },
    ])
    expect(saved.settings.timeZone).toBe('UTC')

    const secondTab = await context.newPage()
    await secondTab.goto(origin + '/settings')
    await expect(secondTab.getByText(/^离线已就绪/)).toBeVisible()
    release = 'second'
    incomplete = true
    const update = page.getByRole('button', { name: '检查更新' })
    await update.click()
    await expect(page.getByText(/^新版下载失败/)).toBeVisible()
    expect(await page.evaluate(() => caches.keys())).toEqual(originalKeys)

    incomplete = false
    await update.click()
    await expect(page.getByText(/^新版已下载/)).toBeVisible()
    const waitingKeys = await page.evaluate(() => caches.keys())
    expect(waitingKeys).toHaveLength(originalKeys.length + 1)
    await context.setOffline(true)
    await page.reload()
    expect(await page.locator('html').getAttribute('data-release')).toBeNull()
    await expect(page.getByText(/^新版已下载/)).toBeVisible()
    await page.close()
    await secondTab.reload()
    expect(
      await secondTab.locator('html').getAttribute('data-release'),
    ).toBeNull()
    await expect(secondTab.getByText(/^新版已下载/)).toBeVisible()
    const waitingState = await secondTab.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready
      return registration.waiting?.state
    })
    expect(waitingState).toBe('installed')
    await secondTab.close()

    const reopened = await context.newPage()
    await reopened.goto(origin + '/settings')
    await expect(reopened.locator('html')).toHaveAttribute(
      'data-release',
      'second',
    )
    await expect(reopened.getByText(/^离线已就绪/)).toBeVisible()
    expect(await backup(reopened)).toEqual(saved)
    const activeKeys = await reopened.evaluate(() => caches.keys())
    expect(activeKeys).toContain('other-application')
    expect(activeKeys).toHaveLength(2)
    expect(activeKeys).not.toEqual(originalKeys)
  } finally {
    server.closeAllConnections()
    if (server.listening)
      await new Promise<void>((resolve) => server.close(() => resolve()))
    await rm(dir, { recursive: true, force: true })
  }
})
