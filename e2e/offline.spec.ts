import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { cpSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Page, TestInfo } from '@playwright/test'
import { health, loadPublication, preview } from '../scripts/preview.mjs'
import { test, expect, field, at, record, button, link, region, ready, backup } from './tools'

const name = 'growth-ledger:shell:'
const version = (page: Page) =>
  page.locator('meta[name="growth-release"]').getAttribute('content')
const ocr = (page: Page) => region(page, '安装与离线')
const waitForPackage = async (page: Page) => {
  await expect(ocr(page)).toContainText('离线已就绪', { timeout: 18000 })
  await expect(ocr(page)).toContainText('截图识别可离线使用', { timeout: 25000 })
}
async function site(info: TestInfo) {
  const folder = info.outputPath('two-releases')
  const build = join(folder, 'dist')
  cpSync('dist', build, { recursive: true })
  const index = join(build, 'index.html')
  const finalHtml = readFileSync(index, 'utf8')
  const target = finalHtml.match(/src="(\/assets\/index-[\w-]+\.js)"/)?.[1]
  if (!target) throw Error('未找到构建入口')
  // The first release wraps the entry, leaving Vite's cross-chunk imports valid.
  const entry = '/assets/first.js'
  const first = finalHtml.replace(target, entry)
  writeFileSync(join(build, entry), 'import ' + JSON.stringify(target))
  writeFileSync(index, first)
  execFileSync(process.execPath, [resolve('scripts/offline.mjs')], { cwd: folder })
  const publication = loadPublication(build)
  const server = preview(build, 0, publication)
  server.listen({ host: '127.0.0.1', port: 0, exclusive: true })
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('测试端口未绑定')
  const origin = 'http://127.0.0.1:' + address.port
  return {
    origin,
    old: publication.version,
    entry,
    async publish() {
      renameSync(join(build, entry), join(folder, 'retired.js'))
      writeFileSync(index, finalHtml)
      // A launch during publication must not install part of a build.
      expect((await fetch(origin + health)).status).toBe(503)
      expect(await (await fetch(origin + '/calculator')).text()).toEqual(
        publication.files.get('/index.html')?.toString(),
      )
      execFileSync(process.execPath, [resolve('scripts/offline.mjs')], { cwd: folder })
      const update = loadPublication(build)
      const response = await fetch(origin + health)
      expect(response.ok).toBeTruthy()
      expect(await response.json()).toMatchObject({ version: update.version })
      expect(update.version).not.toEqual(publication.version)
      return update.version
    },
    close() {
      server.close()
      server.closeAllConnections()
    },
  }
}

test('离线清除识别模型仍可手填，恢复连接后可补全识别包', async ({ page, context }) => {
  await ready(page, true)
  await context.setOffline(true)
  expect(
    await page.evaluate(async () => {
      const id = (await caches.keys()).find((key) => key.startsWith('growth-ledger:ocr:'))
      if (!id) return false
      const cache = await caches.open(id)
      const file = (await cache.keys()).find((item) =>
        item.url.endsWith('/chi_sim.traineddata'),
      )
      return !!file && cache.delete(file)
    }),
  ).toBeTruthy()
  await button(page, '检查识别资源').click()
  await expect(ocr(page)).not.toContainText('截图识别可离线使用')
  await expect(ocr(page)).toContainText('离线已就绪')
  await link(page, '计算器').click()
  await record(page, '345', at('12:10'))
  await link(page, '设置').click()
  await page.reload()
  await expect(ocr(page)).toContainText('离线已就绪')
  await expect(ocr(page)).not.toContainText('截图识别可离线使用')
  await context.setOffline(false)
  await waitForPackage(page)
  expect((await backup(page)).observations.map((o) => o.level)).toEqual(['345'])
})

test('新版本完整后才替换，旧页面离线切页和确认中的事务都能完成', async ({
  page,
  context,
}, info) => {
  test.setTimeout(75000)
  const app = await site(info)
  try {
    await page.goto(app.origin + '/settings')
    await waitForPackage(page)
    expect(await version(page)).toEqual(app.old)
    const peer = await context.newPage()
    await peer.goto(app.origin + '/calculator')
    await expect(field(peer, '观测等级')).toBeEnabled()
    const next = await app.publish()
    await button(page, '检查更新').click()
    await expect(button(page, '刷新更新')).toBeVisible({ timeout: 22000 })
    await expect(button(peer, '刷新更新')).toBeVisible({ timeout: 16000 })
    expect(await version(peer)).toEqual(app.old)
    await context.setOffline(true)
    await link(peer, '攻略').click()
    await expect(peer.locator('main h1')).toBeVisible()
    await link(page, '计算器').click()
    await field(page, '目标等级').fill('99999')
    await field(page, '观测等级').fill('17')
    await field(page, '观测时间（北京时间）').fill(at('10:00'))
    // Two clicks without yielding to a draft timer or IndexedDB callback.
    await expect(button(page, '保存本次记录')).toBeEnabled()
    const save = await button(page, '保存本次记录').elementHandle()
    const update = await button(page, '刷新更新').elementHandle()
    await page.evaluate(
      ([save, update]) => {
        if (!(save instanceof HTMLButtonElement) || !(update instanceof HTMLButtonElement))
          throw Error('按钮不可用')
        save.click()
        update.click()
      },
      [save, update],
    )
    await expect.poll(() => version(page), { timeout: 16000 }).toEqual(next)
    await expect(field(page, '目标等级')).toHaveValue('99999')
    await link(page, '设置').click()
    await waitForPackage(page)
    expect((await backup(page)).observations.map((r) => r.level)).toEqual(['17'])
    await peer.reload()
    await expect.poll(() => version(peer)).toEqual(next)
    await expect(peer.locator('.account')).toContainText('1 条记录')
    await peer.close()
  } finally {
    app.close()
  }
})

for (const launch of [false, true]) {
  test(
    (launch ? '启动器' : '收藏链接') +
      '旧入口丢失时仅使用完整的发布版本，保留历史并可断网再次启动',
    async ({ page, context }, info) => {
      test.setTimeout(75000)
      const app = await site(info)
      try {
        await page.goto(app.origin + '/settings')
        await waitForPackage(page)
        await link(page, '计算器').click()
        await record(page, '220', at('10:20'))
        const next = await app.publish()
        expect(
          await page.evaluate(
            async ({ cache, path }) => (await caches.open(cache)).delete(path),
            {
              cache: name + app.old,
              path: app.entry,
            },
          ),
        ).toBeTruthy()
        await page.goto(app.origin + '/calculator' + (launch ? '?launch=' + next : ''))
        await expect.poll(() => version(page), { timeout: 18000 }).toEqual(next)
        await expect(page.locator('.account')).toContainText('1 条记录')
        await link(page, '设置').click()
        await waitForPackage(page)
        await context.setOffline(true)
        await page.reload()
        await waitForPackage(page)
        expect(await version(page)).toBe(next)
        expect((await backup(page)).observations.map((r) => r.level)).toEqual(['220'])
      } finally {
        app.close()
      }
    },
  )
}

test('关闭旧窗口后从启动器升级，可回收不再使用的基础包', async ({ page, context }, info) => {
  test.setTimeout(65000)
  const app = await site(info)
  try {
    await page.goto(app.origin + '/settings')
    await waitForPackage(page)
    await link(page, '计算器').click()
    await record(page, '365', at('11:04'))
    const next = await app.publish()
    await page.close()
    const opening = await context.newPage()
    await opening.goto(app.origin + '/calculator?launch=' + next)
    await expect(opening.locator('.account')).toContainText('1 条记录')
    await link(opening, '设置').click()
    await waitForPackage(opening)
    await expect
      .poll(
        () =>
          opening.evaluate(async () =>
            (await caches.keys()).filter((k) => k.startsWith('growth-ledger:shell:')),
          ),
        { timeout: 15000 },
      )
      .toEqual([name + next])
    await context.setOffline(true)
    await opening.reload()
    await waitForPackage(opening)
    expect((await backup(opening)).observations.map((r) => r.level)).toEqual(['365'])
    await opening.close()
  } finally {
    app.close()
  }
})
