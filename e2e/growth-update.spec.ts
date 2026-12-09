import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'

test('快捷录入按次元选阶段并以所选时区保存，周期筛选重新进入默认全部', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-08T12:00:00+08:00'))
  await page.goto('/records')
  await expect(page.getByLabel('记录类型')).toHaveCount(0)
  await expect(page.getByLabel('记录时间', { exact: true })).toBeVisible()
  await expect(page.getByLabel('记录时区')).toBeHidden()
  await page.getByText('选择时区', { exact: true }).click()
  await page.getByLabel('记录时区').selectOption('Asia/Tokyo')
  await page.getByLabel('记录时间', { exact: true }).fill('2026-12-07T15:00')
  await page.getByLabel('等级', { exact: true }).fill('1')
  await page.getByLabel('秘境名').selectOption('遗忘次元')
  const stage = page.getByLabel('遗忘次元阶段')
  await expect(stage.locator('option')).toHaveCount(11)
  await stage.selectOption('虚无 V')
  await page.getByRole('button', { name: '保存等级' }).click()
  const first = page.getByRole('article', { name: '等级记录 1 级' })
  await expect(first).toContainText('遗忘次元 · 虚无 V')
  await expect(first).toContainText('2026-12-07 14:00')
  await page.getByLabel('等级', { exact: true }).fill('1')
  await page.getByRole('button', { name: '保存等级' }).click()
  const cycle = page.getByLabel('按周期筛选')
  await expect(cycle.locator('option')).toHaveText([
    '全部周期',
    '第 2 轮',
    '第 1 轮',
  ])
  await cycle.selectOption({ label: '第 2 轮' })
  await page.reload()
  await expect(cycle).toHaveValue('all')
  await page.getByLabel('按类型筛选').selectOption('realm')
  await expect(page.getByRole('article')).toHaveCount(1)
  await expect(first).toContainText('虚无 V')
  await page.goto('/overview')
  await expect(page.locator('.realm-card')).toContainText('遗忘次元 · 虚无 V')
  await expect(page.locator('.realm-card img')).toBeVisible()
})

test('TXT 和 CSV 模板都能复制、下载并导入预览 @chromium', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('/records')
  const trigger = page.getByRole('button', { name: '文件格式模板' })
  for (const format of ['txt', 'csv']) {
    await trigger.click()
    const dialog = page.getByRole('dialog', { name: '文件格式模板' })
    await dialog.getByLabel('模板格式').selectOption(format)
    const text = (await dialog.locator('pre').textContent())!
    await dialog.getByRole('button', { name: '复制模板' }).click()
    await expect(dialog.getByRole('status')).toContainText('已复制')
    expect(
      (await page.evaluate(() => navigator.clipboard.readText())).replaceAll(
        '\r\n',
        '\n',
      ),
    ).toBe(text.replaceAll('\r\n', '\n'))
    const downloaded = page.waitForEvent('download')
    await dialog.getByRole('button', { name: '下载模板' }).click()
    const file = await downloaded
    const bytes = await readFile((await file.path())!)
    expect(bytes.toString().replaceAll('\r\n', '\n')).toBe(
      text.replaceAll('\r\n', '\n'),
    )
    await dialog.getByRole('button', { name: '关闭' }).click()
    await expect(trigger).toBeFocused()
    await page.getByLabel('选择历史文件').setInputFiles({
      name: file.suggestedFilename(),
      mimeType: 'text/plain',
      buffer: bytes,
    })
    await page.getByRole('button', { name: '预览导入' }).click()
    await expect(page.getByRole('region', { name: '导入预览' })).toContainText(
      '可导入 3 条等级记录',
    )
  }
})

test('计算器实测按轮保存，六档虚线与跨轮预测可从各自入口查看', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-08T20:00:00+08:00'))
  await page.goto('/forecast?view=workbook')
  await expect(page).toHaveURL('/calculator')
  const save = page.getByRole('button', { name: '保存本次实测' })
  await expect(save).toBeDisabled()
  for (const day of ['06', '08']) {
    await page
      .getByLabel('转生时间（北京时间）')
      .fill('2026-12-' + day + 'T00:00')
    for (const [hour, level] of [
      ['06', '1000000'],
      ['18', '2000000'],
    ]) {
      await page
        .getByLabel('观测时间（北京时间）')
        .fill('2026-12-' + day + 'T' + hour + ':00')
      await page.getByLabel('观测等级').fill(level)
      await page.getByLabel(/我已逐项核对/).check()
      await page.getByLabel('将本次实测保存用于等级和神力预测').check()
      await save.click()
      await expect(
        page.getByText('实测等级与转生时间已保存，可在记录页查看。'),
      ).toBeVisible()
    }
  }
  const table = page
    .getByRole('region', { name: '下一轮成长预测' })
    .getByRole('table')
  await expect(table.getByRole('row').nth(1)).toContainText('1,000,000')
  await expect(table.getByRole('row').nth(2)).toContainText('1,650,963')
  await expect(table.getByRole('row').nth(3)).toContainText('样本不足')
  await page.goto('/records')
  await page.getByLabel('按类型筛选').selectOption('calculator')
  await expect(page.getByRole('article')).toHaveCount(4)
  await page.goto('/overview')
  const chart = page.getByRole('region', { name: '理论神力曲线' })
  await expect(chart.locator('canvas')).toBeVisible()
  const forecast = page.getByRole('region', { name: '增长效率与目标预测' })
  expect((await forecast.boundingBox())!.y).toBeLessThan(
    (await chart.boundingBox())!.y,
  )
  for (const card of await forecast.locator('.projection-grid section').all())
    await expect(card).toHaveCSS('background-image', /gradient/)
  const now = await chart.getByText(/当前预测 ·/).textContent()
  const values = new Set<string | null>()
  for (const name of [
    '6 小时',
    '12 小时',
    '24 小时',
    '2 天',
    '5 天',
    '10 天',
  ]) {
    const choice = chart.getByRole('button', { name, exact: true })
    await choice.click()
    await expect(choice).toHaveAttribute('aria-pressed', 'true')
    await expect(chart.getByText(/当前预测 ·/)).toHaveText(now!)
    values.add(await chart.getByText(/时段末预测 ·/).textContent())
  }
  expect(values.size).toBe(6)
})

test('导入无秘境历史后首次给等级注明秘境，概览重开仍有预测和最新两点间的小时读数', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-09T12:16:12+08:00'))
  await page.goto('/records')
  await page.getByLabel('历史文本').fill('2026.12.08\n10:02 12904900')
  await page.getByRole('button', { name: '预览导入' }).click()
  await page.getByRole('button', { name: '确认导入' }).click()
  await expect(page.getByText(/导入完成/)).toBeVisible()
  await page.getByLabel('等级', { exact: true }).fill('13673090')
  await page.getByLabel('秘境名').selectOption('遗忘次元')
  await page.getByLabel('遗忘次元阶段').selectOption('异能 V')
  await page.getByLabel('记录时间', { exact: true }).fill('2026-12-09T11:32')
  await page.getByRole('button', { name: '保存等级' }).click()
  await expect(
    page.getByRole('article', { name: '等级记录 13,673,090 级' }),
  ).toBeVisible()
  await page.goto('/overview')
  await page.reload()
  const cards = page.getByRole('region', { name: '增长效率与目标预测' })
  for (const label of ['当前预测', '24 小时后预测']) {
    const level = cards
      .getByRole('heading', { name: label, exact: true })
      .locator('..')
      .locator('dd')
      .first()
    await expect(level).toHaveText(/^\d{2},\d{3},\d{3}$/)
  }
  const chart = page.getByRole('region', { name: '理论神力曲线' })
  await chart.getByRole('checkbox').check()
  const plot = chart.getByRole('group', { name: /理论神力绘图区/ })
  await plot.press('Home')
  await plot.press('ArrowRight')
  const reading = chart.locator('output')
  await expect(reading).toContainText('11:02')
  await expect(reading).toContainText('段内拟合')
})
