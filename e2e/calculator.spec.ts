import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'

test('收益表样例可复算，修改输入后更新情景和校验提示', async ({ page }) => {
  await page.goto('/forecast')
  await page.getByRole('link', { name: '收益计算器' }).click()
  await expect(
    page.getByRole('heading', { name: '示例计算结果' }),
  ).toBeVisible()
  await expect(page.getByText('13.573 天', { exact: true })).toBeVisible()
  await expect(page.getByText('18,540,110', { exact: true })).toBeVisible()
  await page.getByLabel('每分钟经验收益').fill('114.86')
  await expect(page.getByText('6.786 天', { exact: true })).toBeVisible()
  await page.getByLabel('暴击伤害目标').fill('18000')
  await expect(page.getByLabel('经验目标')).toHaveValue('23400')
  await page.getByLabel('观测等级').fill('0')
  await expect(page.getByText('等级必须为正整数。')).toBeVisible()
  await page.getByRole('button', { name: '使用示例数据' }).click()
  await expect(page.getByText('13.573 天', { exact: true })).toBeVisible()
  await page.getByText('查看五项消耗与原始值').click()
  await expect(page.getByText('6372896659440000000000')).toBeVisible()
})

test('手填经验和等级目标参与复算，刷新与回到公式后都保留正确数值', async ({
  page,
  context,
}) => {
  await page.goto('/forecast?view=workbook')
  await expect(page.getByText(/22,250–26,700/)).toBeVisible()
  await page.getByLabel('经验目标', { exact: true }).fill('22250.25')
  await page.getByLabel('暴击伤害目标').fill('18000')
  await page.getByLabel('目标等级', { exact: true }).fill('20000000')
  await expect(page.getByText('8.000 BB', { exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByLabel('经验目标', { exact: true })).toHaveValue(
    '22250.25',
  )
  await expect(page.getByLabel('目标等级', { exact: true })).toHaveValue(
    '20000000',
  )
  const second = await context.newPage()
  await second.goto('/forecast?view=workbook')
  await second.getByLabel('攻击力原值').fill('16201')
  await expect(page.getByLabel('攻击力原值')).toHaveValue('16201')
  await second.close()
  await page.getByRole('button', { name: '跟随暴击伤害目标' }).click()
  await expect(page.getByLabel('经验目标', { exact: true })).toHaveValue(
    '23400',
  )
  await page.getByRole('button', { name: '改用属性目标' }).click()
  await page.getByLabel('经验目标', { exact: true }).fill('')
  await page.reload()
  await expect(page.getByLabel('经验目标', { exact: true })).toHaveValue('')
  await expect(page.getByRole('status')).toContainText('经验目标')
  await page.getByRole('button', { name: '使用示例数据' }).click()
  await page.reload()
  await expect(page.getByText('13.573 天', { exact: true })).toBeVisible()
})

test('关闭浏览器后重新打开同一配置可续填各页，并能在新配置恢复情景与草稿', async ({
  browser,
  baseURL,
}, info) => {
  const profile = await mkdtemp(join(tmpdir(), 'idle-growth-profile-'))
  const open = () =>
    browser.browserType().launchPersistentContext(profile, {
      baseURL,
      viewport: info.project.use.viewport,
      timezoneId: 'America/New_York',
    })
  let player = await open()
  try {
    let page = await player.newPage()
    await page.goto('/records')
    await page.getByLabel('等级', { exact: true }).fill('3200')
    await page.getByLabel('秘境名（可选）').selectOption('混沌次元')
    await page.getByLabel('记录时间', { exact: true }).fill('2026-12-08T08:15')
    await page.getByLabel('历史文本').fill('2026.12.08\n10:02 9000')
    await page.getByLabel('按类型筛选').selectOption('realm')
    await page.goto('/guides')
    await page.getByLabel('搜索攻略').fill('三维')
    await page.getByRole('combobox', { name: /分类/ }).selectOption('属性配点')
    await page.goto('/settings')
    await page.getByLabel('恢复方式').selectOption('merge')
    await page.goto('/forecast?view=workbook')
    await page.getByLabel('每分钟经验收益').fill('114.86')
    await page.getByLabel('经验目标', { exact: true }).fill('22250')
    await expect(page.getByText('你的输入已保存在本机')).toBeVisible()
    await player.close()
    player = await open()
    page = await player.newPage()
    await page.goto('/forecast?view=workbook')
    await expect(page.getByLabel('经验目标', { exact: true })).toHaveValue(
      '22250',
    )
    await expect(page.getByLabel('每分钟经验收益')).toHaveValue('114.86')
    await page.goto('/guides')
    await expect(page.getByLabel('搜索攻略')).toHaveValue('三维')
    await expect(page.getByRole('combobox', { name: /分类/ })).toHaveValue(
      '属性配点',
    )
    await page.goto('/settings')
    await expect(page.getByLabel('恢复方式')).toHaveValue('merge')
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: '导出 JSON 备份' }).click()
    const path = info.outputPath('player.json')
    await (await download).saveAs(path)
    const fresh = await browser.newContext({ baseURL })
    try {
      const restored = await fresh.newPage()
      await restored.goto('/settings')
      await restored.getByLabel('选择备份文件').setInputFiles(path)
      await restored.getByRole('button', { name: '确认恢复' }).click()
      await expect(restored.getByText(/恢复完成/)).toBeVisible()
      await restored.goto('/forecast?view=workbook')
      await expect(
        restored.getByLabel('经验目标', { exact: true }),
      ).toHaveValue('22250')
      await restored.goto('/records')
      await expect(restored.getByLabel('等级', { exact: true })).toHaveValue(
        '3200',
      )
    } finally {
      await fresh.close()
    }
    await page.goto('/records')
    await expect(page.getByLabel('等级', { exact: true })).toHaveValue('3200')
    await expect(page.getByLabel('秘境名（可选）')).toHaveValue('混沌次元')
    await expect(page.getByLabel('记录时间', { exact: true })).toHaveValue(
      '2026-12-08T08:15',
    )
    await expect(page.getByLabel('按类型筛选')).toHaveValue('realm')
    await expect(page.getByLabel('历史文本')).toHaveValue(
      '2026.12.08\n10:02 9000',
    )
    await expect(page.getByRole('article')).toHaveCount(0)
    await page.getByRole('button', { name: '保存等级' }).click()
    await expect(
      page.getByRole('article', { name: '等级记录 3,200 级' }),
    ).toBeVisible()
    await page.reload()
    await expect(page.getByLabel('等级', { exact: true })).toHaveValue('')
  } finally {
    await player.close()
    await rm(profile, { recursive: true, force: true })
  }
})

test('修订草稿可重开续填，历史在确认保存时更新', async ({ page }) => {
  await page.goto('/records')
  const level = page.getByLabel('等级', { exact: true })
  await level.fill('123')
  await page.getByRole('button', { name: '保存等级' }).click()
  const original = page.getByRole('article', { name: '等级记录 123 级' })
  await original.getByRole('button', { name: '编辑' }).click()
  await level.fill('234')
  await page.reload()
  await expect(level).toHaveValue('234')
  await expect(original).toBeVisible()
  await page.getByRole('button', { name: '保存修改' }).click()
  await expect(
    page.getByRole('article', { name: '等级记录 234 级' }),
  ).toBeVisible()
  await page.reload()
  await expect(level).toHaveValue('')
})

test('修改每分钟收益和手填等级后与桌面 Excel 回算显示相同', async ({
  page,
}) => {
  await page.goto('/forecast?view=workbook')
  await page.getByLabel('观测等级', { exact: true }).fill('12904900')
  await page.getByLabel('每分钟经验收益').fill('89.7')
  await page
    .getByLabel('观测时间（北京时间）', { exact: true })
    .fill('2026-12-08T10:02')
  // fixtures/workbook_excel_cases.json · 改变收益 · C8 and C12:C14.
  await expect(page.getByText('8.443 天', { exact: true })).toBeVisible()
  for (const rate of ['356.744', '500.250', '440.494'])
    await expect(page.getByText(rate + ' AA/天', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '使用示例数据' }).click()
  await page.getByRole('combobox', { name: /经验单位/ }).selectOption('BB')
  await page.getByLabel('每分钟经验收益').fill('65000')
  await page.getByLabel('目标等级', { exact: true }).fill('15000000')
  await expect(page.getByText('3.374 天', { exact: true })).toBeVisible()
  await expect(page.getByText('407.273 AA/天', { exact: true })).toBeVisible()
})
