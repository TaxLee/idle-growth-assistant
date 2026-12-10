import { mergeLegacyRealm } from './legacyRealm.js'
import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'

test('录入等级按所选时区保存，周期筛选重新进入默认全部，旧档保留秘境', async ({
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
  await expect(page.getByLabel('秘境名')).toHaveCount(0)
  await page.getByRole('button', { name: '保存等级' }).click()
  await page.getByRole('button', { name: '跳过', exact: true }).click()
  await expect(page.getByText(/转生已记录/)).toBeVisible()
  const first = page.getByRole('article', { name: '等级记录 1 级' })
  await expect(first).toContainText('2026-12-07 14:00')
  await page.getByLabel('等级', { exact: true }).fill('1')
  await page.getByLabel('记录时间', { exact: true }).fill('2026-12-08T10:00')
  await page.getByRole('button', { name: '保存等级' }).click()
  await page.getByRole('button', { name: '跳过', exact: true }).click()
  const cycle = page.getByLabel('按周期筛选')
  await expect(cycle.locator('option')).toHaveText([
    '全部周期',
    '第 2 轮',
    '第 1 轮',
  ])
  await cycle.selectOption({ label: '第 2 轮' })
  await page.reload()
  await expect(cycle).toHaveValue('all')
  await mergeLegacyRealm(page, '遗忘次元 · 虚无 V', '2026-12-07T13:00')
  await page.goto('/records')
  await page.getByLabel('按类型筛选').selectOption('realm')
  await expect(page.getByRole('article')).toHaveCount(1)
  await expect(page.getByRole('article')).toContainText('虚无 V')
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

test('计算器实测按轮直接保存，历史可筛选，概览保留六档虚线', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-08T20:00:00+08:00'))
  await page.goto('/forecast?view=workbook')
  await expect(page).toHaveURL('/calculator')
  const observation = page.getByRole('region', { name: '观测与经验收益' })
  const save = observation.getByRole('button', { name: '保存本次记录' })
  await expect(save).toBeDisabled()
  await expect(observation.getByRole('checkbox')).toHaveCount(0)
  await page.getByLabel('每分钟经验收益').fill('56.7')
  for (const name of [
    '经验',
    '攻击力',
    '物理／法术加成',
    '暴击伤害',
    '其他额外项',
  ])
    await page.getByLabel(name + '原值', { exact: true }).fill('100')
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
      await save.click()
      if (hour === '06') {
        const prompt = page.getByRole('dialog', { name: '转生前是多少级？' })
        await prompt.getByRole('button', { name: '跳过' }).click()
        await expect(prompt).toHaveCount(0)
      }
      await expect(observation.getByText('本次实测已保存。')).toBeVisible()
    }
  }
  await expect(
    page.getByRole('region', { name: '下一轮成长预测' }),
  ).toHaveCount(0)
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

test('导入历史后追加等级，概览重开仍有预测和最新两点间的小时读数', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-09T12:16:12+08:00'))
  await page.goto('/records')
  await page.getByLabel('历史文本').fill('2026.12.08\n10:02 12904900')
  await page.getByRole('button', { name: '预览导入' }).click()
  await page.getByRole('button', { name: '确认导入' }).click()
  await expect(page.getByText(/导入完成/)).toBeVisible()
  await page.getByLabel('等级', { exact: true }).fill('13673090')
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

test('只填等级和时刻一键保存，轮内倒退可修改或确认，空白转生不会另开一轮', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-08T20:00:00+08:00'))
  await page.goto('/calculator')
  const panel = page.getByRole('region', { name: '观测与经验收益' })
  const save = panel.getByRole('button', { name: '保存本次记录' })
  const level = panel.getByLabel('观测等级', { exact: true })
  const clock = panel.getByLabel('观测时间（北京时间）')
  await clock.fill('2026-12-08T12:00')
  await level.fill('100')
  await save.click()
  await expect(panel.getByRole('status')).toHaveText('本次实测已保存。')
  await clock.fill('2026-12-08T13:00')
  await level.fill('80')
  await save.click()
  const confirm = panel.getByRole('button', { name: '确认等级下降并保存' })
  await expect(panel.getByRole('alert')).toContainText('100 级降到 80 级')
  await panel.getByRole('button', { name: '返回修改' }).click()
  await expect(confirm).toHaveCount(0)
  await level.fill('90')
  await save.click()
  await expect(panel.getByRole('alert')).toContainText('100 级降到 90 级')
  await confirm.click()
  await expect(panel.getByRole('status')).toHaveText('本次实测已保存。')
  await page.goto('/records')
  await page.getByLabel('按类型筛选').selectOption('calculator')
  await expect(page.getByRole('article')).toHaveCount(2)
  await expect(page.getByLabel('按周期筛选').locator('option')).toHaveCount(2)
})
