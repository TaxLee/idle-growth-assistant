import { mergeLegacyRealm } from './legacyRealm.js'
import { expect, test, type Page } from '@playwright/test'

async function importLevels(page: Page, text: string) {
  await page.goto('/records')
  await page.getByLabel('历史文本').fill(text)
  await page.getByRole('button', { name: '预览导入' }).click()
  await page.getByRole('button', { name: '确认导入' }).click()
  await expect(page.getByText('导入完成', { exact: false })).toBeVisible()
}

test('断网一键保存两种24小时预测，重开按各自目标对账，显示实测、插值与换境', async ({
  page,
  context,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-01T13:15:37.414+08:00'))
  await page.goto('/settings')
  await expect(page.getByText(/^离线已就绪/)).toBeVisible()
  await context.setOffline(true)
  await importLevels(page, '2026.12.01\n00:00 100\n06:00 200\n12:00 300')
  await page.goto('/overview')
  const card = page
    .locator('.projection-grid section')
    .filter({ has: page.getByRole('heading', { name: '24 小时后预测' }) })
  const level = await card.locator('dd').first().innerText()
  await card.getByRole('button', { name: '保存这次预测' }).click()
  await expect(card.getByRole('button', { name: '已保存预测' })).toBeDisabled()
  const list = page.getByRole('region', { name: '预测对账' })
  await expect(list).toContainText('等待目标时刻')
  await page.goto('/forecast')
  await page.getByRole('button', { name: '保存这次预测' }).click()
  await expect(
    list.getByRole('button', { name: '查看全部 2 份对账' }),
  ).toBeVisible()
  await page.clock.setFixedTime(new Date('2026-12-02T15:30:00+08:00'))
  await importLevels(page, '2026.12.02\n11:00 400\n13:15 600')
  await page.goto('/overview')
  await page.reload()
  await list.getByRole('button', { name: '查看全部 2 份对账' }).click()
  const exact = list
    .getByRole('article')
    .filter({ hasText: '对账时刻 · 2026-12-02 13:15' })
  await expect(exact).toContainText('600 级')
  await expect(exact).toContainText(level + ' 级')
  const delta = 600 - Number(level.replaceAll(',', ''))
  await expect(exact).toContainText(
    '实测比预测' + (delta > 0 ? '高 ' : '低 ') + Math.abs(delta) + ' 级',
  )
  const estimated = list
    .getByRole('article')
    .filter({ hasText: '对账时刻 · 2026-12-02 12:00' })
  await expect(estimated).toContainText('插值比预测')
  await expect(estimated).toContainText('约')
  expect(await list.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true)
  await mergeLegacyRealm(page, '次元II', '2026-12-02T11:30')
  await page.goto('/overview')
  await list.getByRole('button', { name: '查看全部 2 份对账' }).click()
  await expect(exact).toContainText('秘境变化')
  await expect(estimated).toContainText('无法插值')
})
