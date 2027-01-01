import { readFileSync } from 'node:fs'
import { at, button, expect, field, link, noOverflow, region, test } from './tools'

test('秘境筛选包含手动实测，核对导入后仍可下载完全相同的来源原文', async ({ page }) => {
  await page.goto('/records')
  await field(page, '等级').fill('10')
  await field(page, '记录时间').fill(at('10:00'))
  await page.getByText('战斗信息与秘境（选填）', { exact: true }).click()
  await page.getByRole('combobox', { name: '秘境', exact: true }).selectOption('遗忘次元')
  await page.getByRole('combobox', { name: '遗忘次元阶段' }).selectOption('异能 IV')
  await button(page, '保存等级').click()
  const rows = region(page, '本地历史').getByRole('article')
  await expect(rows).toContainText('遗忘次元 · 异能 IV')
  await link(page, '导入与导出').click()
  const original = '2026.12.10\r\n10:00 10\r\n10:30 12'
  await field(page, '选择历史文件').setInputFiles({
    name: '实测.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from(original),
  })
  await expect(field(page, '历史文本')).toHaveValue(original.replaceAll('\r\n', '\n'))
  await button(page, '预览导入').click()
  await page.getByRole('combobox', { name: /第 2 行 .*10 级/ }).selectOption({ index: 1 })
  const warning = field(page, '已核对提醒，仍要导入')
  if (await warning.count()) await warning.check()
  await button(page, '确认导入').click()
  await expect(link(page, '查看概览')).toBeVisible()
  await page.goto('/records')
  await expect(rows).toHaveCount(2)
  await link(page, '全部历史').click()
  await page.getByText('筛选', { exact: true }).click()
  await page.getByRole('combobox', { name: '按类型筛选' }).selectOption('realm')
  await expect(rows).toHaveCount(1)
  await rows.getByText('详情与修订', { exact: true }).click()
  await expect(rows).toContainText('来源 · 手动记录')
  await expect(rows).toContainText('对应原文 · 实测.txt · 第 2 行')
  const download = page.waitForEvent('download')
  await rows.getByRole('button', { name: /下载原文/ }).click()
  expect(readFileSync(await (await download).path(), 'utf8')).toBe(original)
  await noOverflow(page)
})

test('从预测核对交易，编辑和保存返回原历史列表，保留搜索与来源', async ({ page }) => {
  await page.goto('/records?transaction=rebirth#ledger')
  await field(page, '转生时间 · Asia/Shanghai').fill(at('10:00'))
  await field(page, '转生前等级').fill('800')
  await button(page, '保存转生').click()
  await expect(link(page, '记转生')).toBeVisible()
  const history = '/records?from=forecast&view=custom#history'
  await page.goto(history)
  await expect(field(page, '等级')).toHaveCount(0)
  const search = field(page, '搜索记录')
  await search.fill('转生')
  const row = region(page, '本地历史').getByRole('article')
  await row.getByRole('link', { name: '编辑' }).click()
  await expect(link(page, '返回全部历史')).toHaveAttribute('href', history)
  await field(page, '交易备注').fill('保存后回历史')
  await button(page, '保存修改').click()
  await expect(page).toHaveURL(history)
  await expect(search).toHaveValue('转生')
  await expect(row).toContainText('保存后回历史')
  await expect(link(page, '返回预测')).toHaveAttribute('href', '/forecast?view=custom')
  await noOverflow(page)
})
