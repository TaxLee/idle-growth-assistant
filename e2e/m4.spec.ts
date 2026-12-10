import { fillWorkbook } from './workbook.js'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test, type Page } from '@playwright/test'

const fixture = fileURLToPath(
  new URL('../fixtures/level_history_2026.txt', import.meta.url),
)
const cutoff = new Date('2026-12-08T10:02:00+08:00')

async function prepareOffline(page: Page) {
  await page.goto('/')
  await expect(
    page.getByRole('heading', { name: '神力属性计算器' }),
  ).toBeVisible()
  await expect
    .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller))
    .toBe(true)
}

async function openOffline(page: Page, route: string) {
  const response = await page.goto(route)
  expect(response?.fromServiceWorker()).toBe(true)
  expect(await page.evaluate(() => navigator.onLine)).toBe(false)
}

test('准备离线资源时确认恢复按钮保持原位', async ({ page }, info) => {
  await page.addInitScript(() => {
    const register = navigator.serviceWorker.register.bind(
      navigator.serviceWorker,
    )
    const release = new Promise<void>((resolve) => {
      window.addEventListener('begin-offline-install', () => resolve(), {
        once: true,
      })
    })
    navigator.serviceWorker.register = async (...args) => {
      await release
      return register(...args)
    }
  })
  await page.goto('/settings')
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出 JSON 备份' }).click()
  const path = info.outputPath('empty-backup.json')
  await (await download).saveAs(path)
  await page.getByLabel('选择备份文件').setInputFiles(path)
  const confirm = page.getByRole('button', { name: '确认恢复' })
  await expect(confirm).toBeEnabled()
  await expect(page.getByText(/^正在准备离线资源/)).toBeVisible()
  const buttonTop = () =>
    confirm.evaluate((el) => el.getBoundingClientRect().top + window.scrollY)
  const originalTop = await buttonTop()
  await page.evaluate(() =>
    window.dispatchEvent(new Event('begin-offline-install')),
  )
  await expect(page.getByText(/^离线已就绪/)).toBeVisible()
  expect(Math.abs((await buttonTop()) - originalTop)).toBeLessThan(1)
  await confirm.click()
  await expect(page.getByText(/恢复完成/)).toBeVisible()
})

test('E2E-07 断网冷启动、完整历史导入、预测、录入与空库恢复', async ({
  browser,
  baseURL,
}, info) => {
  const source = await readFile(fixture, 'utf8')
  const importedCount = source
    .split(/\r?\n/)
    .filter((line) => /^\d\d:\d\d\s+\d+级?\s*$/.test(line)).length
  const profile = await mkdtemp(join(tmpdir(), 'idle-growth-offline-'))
  const options = {
    baseURL,
    viewport: info.project.use.viewport,
    timezoneId: 'America/New_York',
  }
  const launch = () =>
    browser.browserType().launchPersistentContext(profile, options)
  let player = await launch()
  try {
    await prepareOffline(await player.newPage())
    await player.close()

    player = await launch()
    await player.setOffline(true)
    const page = await player.newPage()
    await page.clock.setFixedTime(cutoff)
    await openOffline(page, '/records#import')
    await page.getByLabel('选择历史文件').setInputFiles(fixture)
    await expect(
      page.getByText('附上我的历史说明', { exact: false }),
    ).toHaveCount(0)
    await page.getByRole('button', { name: '预览导入' }).click()
    await expect(page.getByRole('heading', { name: '导入预览' })).toBeVisible()
    await page.getByRole('button', { name: '确认导入' }).click()
    await expect(page.getByRole('status')).toContainText('导入完成')
    await page.getByRole('link', { name: '查看本地历史' }).click()
    const summary = page.getByRole('region', { name: '本地历史' })
    await expect(summary).toContainText(importedCount + ' 条等级记录')
    await expect(summary).toContainText('上次记录 12,904,900 级')

    await openOffline(page, '/overview')
    const chart = page.getByRole('region', { name: '理论神力曲线' })
    await expect(chart.locator('canvas')).toBeVisible()
    await expect(chart).toContainText('14 条等级记录')
    await chart.getByRole('button', { name: '全部周期' }).click()
    await expect(chart).toContainText('335 条等级记录')
    await openOffline(page, '/forecast')
    await expect(page.getByLabel('预测目标等级')).toHaveValue('')
    await expect(page.getByText('等待目标等级')).toBeVisible()
    await page.getByLabel('预测目标等级').fill('14000000')
    const result = page.getByRole('region', { name: '历史预测结果' })
    await expect(result).toContainText('约 37.8 小时')
    await expect(result).toContainText('预计到达时间 2026-12-09 23 时左右')
    await page.getByRole('link', { name: '计算器', exact: true }).click()
    await fillWorkbook(page)
    await expect(page.getByText('13.573 天', { exact: true })).toBeVisible()
    await page.getByLabel('每分钟经验收益').fill('114.86')
    await expect(page.getByText('6.786 天', { exact: true })).toBeVisible()
    await openOffline(page, '/guides')
    await page.getByLabel('搜索攻略').fill('AA')
    await page.getByText('等级与理论神力', { exact: true }).click()
    await expect(page.getByText(/1,000,000 级对应 1 AA 理论神力/)).toBeVisible()

    await openOffline(page, '/overview')
    await page.getByRole('link', { name: '记录等级', exact: true }).click()
    await page.getByLabel('等级', { exact: true }).fill('13000000')
    await page.getByRole('button', { name: '保存等级' }).click()
    await expect(page.getByRole('region', { name: '最后观测' })).toContainText(
      '13,000,000',
    )
    await openOffline(page, '/settings')
    const backup = info.outputPath('offline-history.json')
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: '导出 JSON 备份' }).click()
    await (await download).saveAs(backup)
    const original = JSON.parse(await readFile(backup, 'utf8'))
    expect(original.sources[0].rawText).toBe(source)
    expect(original.observations).toHaveLength(importedCount + 1)
    expect(original.events).toEqual([])

    const fresh = await browser.newContext(options)
    try {
      const restored = await fresh.newPage()
      await prepareOffline(restored)
      await fresh.setOffline(true)
      await restored.clock.setFixedTime(cutoff)
      await openOffline(restored, '/settings')
      await restored.getByLabel('选择备份文件').setInputFiles(backup)
      await restored.getByRole('button', { name: '确认恢复' }).click()
      await expect(restored.getByText(/恢复完成/)).toBeVisible()
      const exportAgain = restored.waitForEvent('download')
      await restored.getByRole('button', { name: '导出 JSON 备份' }).click()
      const saved = await (await exportAgain).path()
      expect(JSON.parse(await readFile(saved!, 'utf8'))).toEqual(original)
      await openOffline(restored, '/overview')
      await expect(
        restored.getByRole('region', { name: '最后观测' }),
      ).toContainText('13,000,000')
      await openOffline(restored, '/forecast?view=workbook')
      await expect(
        restored.getByText('6.786 天', { exact: true }),
      ).toBeVisible()
    } finally {
      await fresh.close()
    }
  } finally {
    await player.close()
    await rm(profile, { recursive: true, force: true })
  }
})
