// Disposable browser contexts only. No installed player profile is opened.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium, webkit } from '@playwright/test'
import { getPort, loadPublication, preview } from './preview.mjs'

function positive(text, limit) {
  const n = Number(text)
  if (!Number.isInteger(n) || n < 1 || n > limit)
    throw Error('请指定 1 到 ' + limit + ' 的整数。')
  return n
}
function fixture(count) {
  const timeZone = 'Asia/Shanghai'
  const last = Date.parse('2026-10-26T17:00:00+08:00')
  const observations = []
  const varied = process.env.VARIED === '1'
  let level = 1
  let random = 31776
  // Keep cycle boundaries and sample counts identical for direct comparison.
  // Vary increments deterministically so no two paths simply overlap.
  for (let i = 0; i < count; i++) {
    const timestamp = last - 1800000 * (count - 1 - i)
    random = (Math.imul(1664525, random) + 1013904223) >>> 0
    level = i % 100 === 0 ? 1 : level + (varied ? 30000 + (random % 180000) : 120000)
    observations.push({
      id: 'synth-' + i,
      level: String(level),
      firstKnownAt: timestamp,
      source: 'manual',
      sequence: 0,
      time: { timestamp, timeZone, precision: 'minute' },
    })
  }
  return {
    schemaVersion: 7,
    observations,
    events: [],
    balances: [],
    sources: [],
    deletions: [],
    workspace: [],
    settings: { timeZone },
  }
}
const frame = (page) =>
  page.evaluate(
    () =>
      new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(() => done(true))),
      ),
  )
async function duration(page, work) {
  const start = performance.now()
  await work()
  await frame(page)
  return Math.round(performance.now() - start)
}
// The optional comparison goes beyond the first plot. Selectors cover both
// versions. Each timing stops after the requested state and two paint frames.
async function compareCurves(page, power, rows) {
  const timings = {}
  const details = power.locator('details').filter({
    has: page.locator('summary').filter({ hasText: '原始观测（' + rows.length + '）' }),
  })
  timings.details = await duration(page, async () => {
    await details.locator('summary').click()
    await details.locator('li').first().waitFor()
  })
  assert.equal(await details.locator('li').count(), Math.min(20, rows.length))
  assert.ok(
    (await details.locator('li').first().innerText()).includes(
      '原始神力 ' + (BigInt(rows.at(-1).level) ** 3n).toString(),
    ),
  )
  await details.locator('summary').click()
  const tabs = page.locator('.curves-tabs, .curve-tabs')
  for (const [metric, name] of Object.entries({ level: '等级', rate: '增速', power: '神力' })) {
    timings[metric] = await duration(page, async () => {
      await tabs.getByRole('button', { name, exact: true }).click()
      await page
        .locator('[data-metric=' + metric + '] canvas')
        .first()
        .waitFor()
    })
  }
  const sync = page.getByLabel('按转生后小时对齐', { exact: true }).first()
  const compare = page.locator('#round-hour-comparison, .curves-compare')
  timings.aligned = await duration(page, async () => {
    await sync.check()
    await compare.waitFor()
    await power.locator('canvas').first().waitFor()
  })
  const hourly = compare.getByLabel('按 1 小时查看拟合数据')
  timings.compare = await duration(page, async () => {
    await hourly.check()
    await compare.getByRole('table').waitFor()
  })
  timings.hour = await duration(page, async () => {
    await compare.getByLabel('比较轮龄（小时）').fill('13')
    await compare.getByText(/转生后 13 h/).waitFor()
  })
  const rounds = Math.ceil(rows.length / 100)
  const picker = compare.locator('details').filter({ hasText: '选择轮次' }).first()
  const title = picker.locator('summary')
  const item = picker.locator('input[type=checkbox]').first()
  timings.picker = await duration(page, async () => {
    await title.click()
    await item.waitFor()
  })
  const selection = (n) => title.filter({ hasText: '（' + n + '/' + rounds + '）' }).waitFor()
  timings.choice = await duration(page, async () => {
    await item.uncheck()
    await selection(rounds - 1)
  })
  await item.check()
  await selection(rounds)
  await title.click()
  await hourly.uncheck()
  await sync.uncheck()
  return timings
}
async function measure(browser, origin, file, rows) {
  const context = await browser.newContext({
    baseURL: origin,
    isMobile: true,
    hasTouch: true,
    viewport: { width: 390, height: 844 },
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    reducedMotion: 'reduce',
  })
  try {
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.setDefaultTimeout(60000)
    const button = (name) => page.getByRole('button', { name, exact: true })
    await page.goto('/settings')
    await page
      .getByText(/^离线已就绪/)
      .first()
      .waitFor()
    await context.setOffline(true)
    const preview = await duration(page, async () => {
      await page.getByLabel('选择备份文件').setInputFiles(file)
      await page.waitForFunction(
        () => document.querySelector('#restore-preview, #preview-heading') !== null,
      )
      assert.ok(await button('确认恢复').isEnabled())
    })
    const commit = await duration(page, async () => {
      await button('确认恢复').click()
      await page.waitForFunction(() =>
        [...document.querySelectorAll('.toast, .settings-feedback')].some((el) =>
          el.textContent.includes('恢复完成'),
        ),
      )
    })
    const chart = page.locator('[data-metric=power]').first()
    const plot = () =>
      page.waitForFunction(
        () => document.querySelector('[data-metric=power] canvas')?.clientWidth > 0,
      )
    const first = await duration(page, async () => {
      await page.getByRole('link', { name: '概览', exact: true }).first().click()
      await plot()
    })
    const number = rows.length
    const switchTo = async (label, total) => {
      // New builds share one range control. Legacy builds keep it inside each plot.
      const scope = page.getByRole('group', { name: '周期范围', exact: true })
      const item = ((await scope.count()) ? scope.first() : chart).getByRole('button', {
        name: label,
        exact: true,
      })
      await item.click()
      await page.waitForFunction(
        ({ total, label }) => {
          const plot = document.querySelector('[data-metric=power]')
          return (
            [...plot.querySelectorAll('summary')].some((s) =>
              s.textContent.includes('原始观测（' + total + '）'),
            ) &&
            [
              ...(plot.closest('.curves-main') ?? plot).querySelectorAll(
                'button[aria-pressed=true]',
              ),
            ].some((el) => el.textContent.trim() === label)
          )
        },
        { total, label },
      )
      await plot()
    }
    const all = await duration(page, () => switchTo('全部周期', number))
    const charts =
      process.env.CURVES === '1' && number > 100 ? await compareCurves(page, chart, rows) : {}
    await switchTo('本轮', ((number - 1) % 100) + 1)
    await page.goto('/settings')
    await button('导出 JSON 备份').waitFor()
    const reopen = await duration(page, async () => {
      await page.goto('/overview#curves')
      await plot()
    })
    await page.goto('/settings')
    const exportButton = button('导出 JSON 备份')
    await exportButton.waitFor()
    let download
    const started = performance.now()
    const backup = await duration(page, async () => {
      const saved = page.waitForEvent('download')
      await exportButton.click()
      download = await (await saved).path()
    })
    await page
      .getByText(/内容已通过恢复校验/)
      .first()
      .waitFor()
    const backupComplete = Math.round(performance.now() - started)
    const data = JSON.parse(await readFile(download, 'utf8'))
    assert.equal(data.observations.length, number)
    const expected = new Map(rows.map((r) => [r.id, r]))
    for (const row of data.observations) {
      assert.deepEqual(row, expected.get(row.id))
      expected.delete(row.id)
    }
    assert.equal(expected.size, 0)
    assert.deepEqual(errors, [])
    return { preview, commit, first, all, ...charts, reopen, backup, backupComplete }
  } finally {
    await context.close()
  }
}
async function run() {
  const sizes = (process.env.ROWS ?? '10000,50000,100000')
    .split(',')
    .map((s) => positive(s, 500000))
  const runs = positive(process.env.REPEAT ?? '3', 30)
  const engine = process.env.ENGINE ?? 'chromium'
  if (!['chromium', 'webkit'].includes(engine)) throw Error('请选择 chromium 或 webkit。')
  const port = process.env.REFERENCE_PORT ? getPort(process.env.REFERENCE_PORT) : undefined
  if (port === 5183) throw Error('不可使用个人预览端口。')
  const root = resolve('dist')
  const server = preview(root, 0, loadPublication(root))
  const scratch = await mkdtemp(join(tmpdir(), 'journal-size-'))
  let browser
  try {
    server.listen({ host: '127.0.0.1', port: 0 })
    await once(server, 'listening')
    const address = 'http://127.0.0.1:'
    const options = { next: address + server.address().port }
    if (port) options.reference = address + port
    browser = await (engine === 'webkit' ? webkit : chromium).launch()
    const medians = []
    for (const count of sizes) {
      const data = fixture(count)
      const file = join(scratch, 'rows-' + count + '.json')
      await writeFile(file, JSON.stringify(data))
      const samples = {}
      for (let i = 0; i < runs; i++) {
        const order = Object.entries(options)
        if (i % 2 === 0) order.reverse()
        for (const [name, origin] of order) {
          const times = await measure(browser, origin, file, data.observations)
          ;(samples[name] ??= []).push(times)
          console.log(
            JSON.stringify({
              engine,
              name,
              count,
              varied: process.env.VARIED === '1',
              run: i + 1,
              ...times,
            }),
          )
        }
      }
      for (const [name, group] of Object.entries(samples)) {
        const entry = { name, count, runs }
        for (const k of Object.keys(group[0])) {
          const sorted = group.map((r) => r[k]).sort((a, b) => a - b)
          entry[k] = (sorted[Math.floor(runs / 2)] + sorted[Math.floor((runs - 1) / 2)]) / 2
        }
        medians.push(entry)
      }
    }
    console.log(JSON.stringify({ medians }))
  } finally {
    await browser?.close()
    server.close()
    server.closeAllConnections()
    await rm(scratch, { recursive: true, force: true })
  }
}
await run()
