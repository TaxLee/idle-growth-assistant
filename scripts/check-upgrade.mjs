// Use a real, previously published Next build and an empty browser profile.
// No files in either application are written, and no player origin is opened.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { chromium, webkit, expect } from '@playwright/test'
import { preview, loadPublication, health } from './preview.mjs'

if (process.argv.length < 3 || process.argv.length > 4)
  throw Error('请指定上次新版的项目目录，也可以再指定待验证的项目目录。')
const current = resolve(process.argv[3] ?? '.', 'dist')
const initial = loadPublication(resolve(process.argv[2], 'dist'))
const desired = loadPublication(current)
assert.notEqual(initial.version, desired.version, '两份构建的版本相同，无法验证升级。')
const field = (p, name) => p.getByLabel(name, { exact: true })
const link = (p, name) => p.getByRole('link', { name, exact: true }).click()
const button = (p, name) => p.getByRole('button', { name, exact: true })
const version = (p) => p.locator('meta[name=growth-release]').getAttribute('content')
async function ready(page) {
  await expect(page.getByText(/^离线已就绪/).first()).toBeVisible({ timeout: 25000 })
  await expect(page.getByText('截图识别可离线使用。', { exact: true })).toBeVisible({
    timeout: 20000,
  })
}
async function take(p) {
  const wait = p.waitForEvent('download')
  await button(p, '导出 JSON 备份').click()
  const data = JSON.parse(readFileSync(await (await wait).path(), 'utf8'))
  await expect(p.getByText(/内容已通过恢复校验/).first()).toBeVisible()
  return data
}
for (const engine of [chromium, webkit]) {
  // The preview keeps serving the old publication until the explicit
  // health request, exactly as it would on a second launch in place.
  const server = preview(current, 0, initial)
  let browser
  try {
    server.listen({ host: '127.0.0.1', port: 0, exclusive: true })
    await once(server, 'listening')
    const baseURL = 'http://127.0.0.1:' + server.address().port
    browser = await engine.launch()
    const c = await browser.newContext({
      baseURL,
      viewport: { width: 390, height: 844 },
      locale: 'zh-CN',
      timezoneId: 'Asia/Shanghai',
      hasTouch: true,
      isMobile: true,
    })
    const errors = [],
      hosts = new Set()
    c.on('weberror', (err) => errors.push(err.error().message))
    c.on('request', (r) => {
      const u = new URL(r.url())
      if (['http:', 'https:'].includes(u.protocol)) hosts.add(u.origin)
    })
    c.setDefaultTimeout(12000)
    const a = await c.newPage()
    await a.clock.setFixedTime(new Date('2026-12-10T11:00:00+08:00'))
    await a.goto('/settings')
    await ready(a)
    assert.equal(await version(a), initial.version)
    await link(a, '计算器')
    await field(a, '观测等级').fill('123456')
    await field(a, '目标等级').fill('7000000')
    await field(a, '观测时间（北京时间）').fill('2026-12-06T08:00:00')
    await button(a, '保存本次记录').click()
    await expect(a.getByText('本次实测已保存。', { exact: true })).toBeVisible()
    await link(a, '设置')
    const before = await take(a)
    assert.equal(before.observations.length, 1)
    assert.equal(before.observations[0].level, '123456')
    const peer = await c.newPage()
    await peer.goto('/calculator')
    await expect(field(peer, '目标等级')).toHaveValue('7000000')
    assert.equal((await (await fetch(baseURL + health)).json()).version, desired.version)
    await button(a, '检查更新').click()
    await expect(button(a, '刷新更新')).toBeVisible({ timeout: 25000 })
    await expect(button(peer, '刷新更新')).toBeVisible({ timeout: 25000 })
    assert.equal(await version(peer), initial.version)
    await c.setOffline(true)
    await link(peer, '攻略')
    await expect(peer.locator('main h1').first()).toBeVisible()
    await button(a, '刷新更新').click()
    await expect.poll(() => version(a), { timeout: 25000 }).toEqual(desired.version)
    await ready(a)
    assert.deepEqual(await take(a), before)
    await link(peer, '记录')
    await expect(peer.locator('main h1').first()).toBeVisible()
    await expect(peer.locator('main')).toContainText('123,456')
    assert.equal(await version(peer), initial.version)
    await peer.reload()
    await expect.poll(() => version(peer), { timeout: 18000 }).toEqual(desired.version)
    await link(peer, '计算器')
    await expect(field(peer, '目标等级')).toHaveValue('7000000')
    await button(peer, '记当前等级').click()
    await field(peer, '观测等级').fill('234567')
    await field(peer, '观测时间（北京时间）').fill('2026-12-06T09:00:00')
    await button(peer, '保存本次记录').click()
    await expect(peer.getByText('本次实测已保存。', { exact: true })).toBeVisible()
    await expect(a.locator('.account')).toContainText('2 条记录')
    const after = await take(a)
    assert.deepEqual(
      after.observations.map((o) => o.level),
      ['123456', '234567'],
    )
    assert.deepEqual(after.observations[0], before.observations[0])
    assert.deepEqual(after.entries.slice(0, before.entries.length), before.entries)
    await peer.close()
    await a.reload()
    await ready(a)
    assert.deepEqual(await take(a), after)
    assert.deepEqual(errors, [])
    assert.deepEqual([...hosts], [baseURL])
    console.log(
      JSON.stringify({
        engine: engine.name(),
        from: initial.version,
        to: desired.version,
        offlineUpgrade: true,
        oldLazyRouteWhileUpdated: true,
        originalExportUnchanged: true,
        preservedGoal: true,
        crossTabAppend: true,
        offlineReread: true,
        errors,
        externalHosts: 0,
      }),
    )
    await c.close()
  } finally {
    await browser?.close()
    server.close()
    server.closeAllConnections()
  }
}
