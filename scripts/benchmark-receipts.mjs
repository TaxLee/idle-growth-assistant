// Timings for cumulative predictions, distinct from the plain observation benchmark.
// Every run uses generated records in a fresh browser context on an ephemeral port.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { once } from 'node:events'
import { chromium, webkit, expect } from '@playwright/test'
import { importDomain } from './import-domain.mjs'
import { preview, loadPublication, getPort } from './preview.mjs'
import { receiptFixture } from './receipt-fixture.mjs'
const { decodeBackup } = await importDomain('archive')
const counts = [350, 1000]
const rounds = Number(process.env.REPEAT ?? 3)
assert.ok(
  Number.isInteger(rounds) && rounds > 0 && rounds <= 30,
  '请指定 1 到 30 之间的整数作为重复次数。',
)
const engine = process.env.ENGINE ?? 'chromium'
assert.ok(['chromium', 'webkit'].includes(engine), '请选择 chromium 或 webkit。')
assert.ok(process.argv.length <= 3, '可指定一个首发版目录作为对照。')
const sites = {}
const directories = { next: resolve('dist') }
if (process.argv[2]) directories.previous = resolve(process.argv[2], 'dist')
const versions = Object.keys(directories)
if (process.env.REFERENCE_PORT) {
  const port = getPort(process.env.REFERENCE_PORT)
  if (port === 5183) throw Error('不可使用个人预览端口。')
  sites.reference = { baseURL: 'http://127.0.0.1:' + port }
  versions.push('reference')
}
const folder = mkdtempSync(join(tmpdir(), 'growth-inputs-'))
async function measure(browser, engine, key, count, run) {
  const { baseURL } = sites[key]
  const reference = key === 'reference'
  const file = join(folder, count + '.json')
  const c = await browser.newContext({
    baseURL,
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    reducedMotion: 'reduce',
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
  })
  const errors = []
  try {
    c.setDefaultTimeout(60000)
    const p = await c.newPage()
    p.on('pageerror', (err) => errors.push(err.message))
    const button = (name) => p.getByRole('button', { name, exact: true })
    const link = (name) => p.getByRole('link', { name, exact: true }).click()
    const field = (name) => p.getByLabel(name, { exact: true })
    await p.goto('/settings')
    await p.getByText('截图识别可离线使用。', { exact: true }).waitFor()
    const version = reference
      ? await p.locator('script[type=module][src]').first().getAttribute('src')
      : await p.locator('meta[name=growth-release]').getAttribute('content')
    if (reference) assert.match(version, /^\/assets\/app-[\w-]+\.js$/)
    else assert.equal(version, sites[key].version)
    await c.setOffline(true)
    const times = {}
    const elapsed = async (label, action) => {
      await p.evaluate(() => {
        window.framesSeen = []
        window.stamp = performance.now()
        window.loop = setInterval(() => {
          const t = performance.now()
          window.framesSeen.push(t - window.stamp)
          window.stamp = t
        }, 16)
      })
      const start = performance.now()
      await action()
      const longest = await p.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() =>
              requestAnimationFrame(() => {
                clearInterval(window.loop)
                resolve(Math.max(...window.framesSeen, performance.now() - window.stamp))
              }),
            ),
          ),
      )
      times[label] = Math.round(performance.now() - start)
      times[label + 'MaxGap'] = Math.round(longest)
    }
    await elapsed('preview', async () => {
      await field('选择备份文件').setInputFiles(file)
      await p.waitForFunction(
        () => document.querySelector('#preview-heading, #restore-preview') !== null,
      )
      assert.ok(await button('确认恢复').isEnabled())
    })
    await elapsed('commit', async () => {
      await button('确认恢复').click()
      await p.waitForFunction(() =>
        Array.from(document.querySelectorAll('.toast, .settings-feedback')).some((el) =>
          el.textContent.includes('恢复完成'),
        ),
      )
    })
    await link('计算器')
    await field('观测等级').fill('5000000')
    await field('观测时间（北京时间）').fill('2026-12-06T09:00:00')
    await elapsed('append', async () => {
      await button('保存本次记录').click()
      await p.waitForFunction(() =>
        Array.from(document.querySelectorAll('[role=status]')).some((el) =>
          el.textContent.includes('本次实测已保存。'),
        ),
      )
      await expect(reference ? p.getByRole('banner') : p.locator('.account')).toContainText(
        count + 1 + ' 条记录',
      )
    })
    await link('设置')
    let downloaded
    await elapsed('backup', async () => {
      const wait = p.waitForEvent('download')
      await button('导出 JSON 备份').click()
      downloaded = await (await wait).path()
      await p.waitForFunction(() => document.body.textContent.includes('内容已通过恢复校验'))
      await expect(button('导出 JSON 备份')).toBeEnabled({ timeout: 30000 })
    })
    const actual = JSON.parse(readFileSync(downloaded, 'utf8'))
    const original = JSON.parse(readFileSync(file, 'utf8'))
    assert.deepEqual(actual.observations.slice(0, count), original.observations)
    assert.deepEqual(actual.validationRuns.slice(0, count), original.validationRuns)
    assert.equal(actual.validationRuns.length, count + Number(reference))
    assert.equal(actual.observations.at(-1).level, '5000000')
    if (!reference) assert.equal(actual.entries.length, 1)
    assert.deepEqual(errors, [])
    console.log(JSON.stringify({ engine, key, run, count, version, ...times }))
  } finally {
    await c.close()
  }
}

try {
  for (const count of counts) {
    const content = receiptFixture(count)
    const journal = await decodeBackup(content)
    assert.equal(journal.validationRuns.length, count)
    writeFileSync(join(folder, count + '.json'), content, { flag: 'wx' })
  }
  for (const [key, dir] of Object.entries(directories)) {
    const current = loadPublication(dir)
    const server = preview(dir, 0, current)
    server.listen({ port: 0, host: '127.0.0.1', exclusive: true })
    await once(server, 'listening')
    sites[key] = {
      server,
      baseURL: 'http://127.0.0.1:' + server.address().port,
      version: current.version,
    }
  }
  const browser = await (engine === 'chromium' ? chromium : webkit).launch()
  try {
    for (const count of counts)
      for (let run = 1; run <= rounds; run++) {
        // Rotate the starting build so three-version runs visit all positions.
        const offset = run % versions.length
        const order = versions.slice(offset).concat(versions.slice(0, offset))
        for (const key of order) await measure(browser, engine, key, count, run)
      }
  } finally {
    await browser.close()
  }
} finally {
  for (const { server } of Object.values(sites)) {
    server?.close()
    server?.closeAllConnections()
  }
  rmSync(folder, { recursive: true, force: true })
}
