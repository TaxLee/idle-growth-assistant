import type { Locator } from '@playwright/test'
import {
  button,
  expect,
  field,
  importText,
  link,
  noOverflow,
  ready,
  region,
  selectSlot,
  test,
} from './tools'

// The crosshair has its own canvas. Inspect only the blue stroke of the
// first round so a moving cursor cannot stand in for the actual data path.
async function lineEnd(panel: Locator) {
  return panel
    .locator('canvas')
    .first()
    .evaluate((canvas: HTMLCanvasElement) => {
      const { width, height } = canvas
      const pixels = canvas.getContext('2d')!.getImageData(0, 0, width, height).data
      let right = -1
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i + 3] > 150 && pixels[i] < 80 && pixels[i + 1] < 140 && pixels[i + 2] > 170)
          right = Math.max(right, (i / 4) % width)
      }
      return right / width
    })
}

test('日期轴跳过空档，逐小时对齐后拟合图、对比表与实测明细一致', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-10T12:00:00+08:00'))
  await importText(
    page,
    '2026.12.08\n00:00 1\n02:00 10\n04:00 11\n2026.12.10\n00:00 1\n01:00 3',
  )
  await link(page, '查看概览').click()
  await button(page, '三图').click()
  const pane = region(page, '成长曲线')
  const power = region(page, '理论神力曲线')
  const level = region(page, '等级变化曲线')
  const rate = region(page, '神力增速曲线')
  await pane.getByRole('button', { name: '全部周期' }).click()
  await pane.getByLabel('按 1 小时查看拟合数据').check()
  const area = power.getByRole('group', { name: /理论神力绘图区/ })
  await area.press('Home')
  await area.press('ArrowRight')
  await expect(power.locator('output')).toContainText('段内拟合 · 7 级 · 500 神力')
  await area.press('ArrowRight')
  await area.press('ArrowRight')
  await expect(power.locator('output')).toContainText('实测 · 11 级')
  await area.press('ArrowRight')
  await expect(power.locator('output')).toContainText('第 2 轮 · 实测 · 1 级')
  await pane.getByLabel('按转生后小时对齐').check()
  const comparison = region(page, '同轮龄对比')
  await comparison.getByText('选择轮次（2/2）').click()
  await comparison.getByRole('checkbox', { name: '第 2 轮' }).uncheck()
  await field(page, '比较轮龄（小时）').fill('1')
  await expect(comparison.getByRole('cell')).toHaveText(['7', '500', '499.5 原始神力/小时'])
  for (const panel of [power, level, rate]) {
    await expect(panel).toContainText('转生后 1 h')
    await expect
      .poll(async () => {
        const end = await lineEnd(panel)
        return end > 0.4 && end < 0.7
      })
      .toBe(true)
  }
  await field(page, '比较轮龄（小时）').fill('4')
  await expect(comparison.getByRole('table')).toContainText('末段降速已排除')
  await rate.getByText('增速明细（2）').click()
  await expect(rate).toContainText('原始神力增量 331')
  await expect(rate).toContainText('末段降速 · 拟合时排除')
  await comparison.getByLabel('按 1 小时查看拟合数据').uncheck()
  for (const panel of [power, level, rate])
    await expect.poll(() => lineEnd(panel)).toBeGreaterThan(0.85)
  await noOverflow(page)
})

test('本轮三图都能叠加预测，按日期同步、收起及轮龄对齐不混入实测', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-10T12:00:00+08:00'))
  await importText(
    page,
    '2026.12.10\n05:00 1\n06:00 100\n08:00 1\n09:00 1000000\n10:00 2300000',
  )
  await link(page, '查看概览').click()
  const pane = region(page, '成长曲线')
  const choose = async (name: string) => pane.getByRole('button', { name, exact: true }).click()
  const power = region(page, '理论神力曲线')
  const level = region(page, '等级变化曲线')
  const rate = region(page, '神力增速曲线')
  await choose('等级')
  await expect(pane.getByRole('button', { name: '收起预测' })).toBeVisible()
  await choose('三图')
  const hasPath = (section: Locator) =>
    section
      .locator('canvas')
      .first()
      .evaluate((canvas: HTMLCanvasElement) => {
        const { width, height } = canvas
        const data = canvas.getContext('2d')!.getImageData(0, 0, width, height).data
        const columns = new Set<number>()
        for (let i = 0; i < data.length; i += 4) {
          if (
            data[i + 3] > 100 &&
            Math.abs(data[i] - 151) < 5 &&
            Math.abs(data[i + 1] - 98) < 5 &&
            Math.abs(data[i + 2] - 20) < 5
          )
            columns.add((i / 4) % width)
        }
        return columns.size > width * 0.15
      })
  await expect(pane.getByRole('button', { name: '收起预测' })).toHaveCount(1)
  await expect(pane.getByRole('button', { name: '全部周期' })).toHaveCount(1)
  for (const plot of [power, level, rate]) {
    await expect.poll(() => hasPath(plot)).toBe(true)
    await plot.getByRole('group', { name: /绘图区/ }).press('End')
    await expect(plot.locator('output')).toContainText('2026-12-11 12:00')
    await expect(plot.locator('output')).toContainText('时段末预测')
  }
  await expect(rate.locator('output')).toContainText('/小时')
  await expect(level.locator('output')).toContainText('级')
  await expect(rate).toContainText('增速明细（2）')
  await pane.locator('.ov-curve-period > summary').click()
  await choose('6 小时')
  for (const plot of [power, level, rate]) {
    await expect(plot.locator('output')).toContainText('2026-12-10 18:00')
    await expect(plot.locator('output')).toContainText('时段末预测')
  }
  await noOverflow(page)
  await choose('增速')
  await pane.getByRole('button', { name: '全部周期' }).click()
  const legend = pane.getByRole('group', { name: '轮次图例' })
  await expect(legend.getByRole('button').first()).toHaveText('第 2 轮')
  await legend.getByRole('button', { name: '第 2 轮' }).click()
  await expect.poll(() => hasPath(rate)).toBe(false)
  await expect(pane).toContainText('请先显示最新轮次')
  await legend.getByRole('button', { name: '第 2 轮' }).click()
  await expect.poll(() => hasPath(rate)).toBe(true)
  await pane.getByRole('button', { name: '收起预测' }).click()
  await expect.poll(() => hasPath(rate)).toBe(false)
  await pane.getByRole('button', { name: '叠加预测' }).click()
  await pane.getByLabel('按转生后小时对齐').check()
  await expect(pane.getByRole('button', { name: '收起预测' })).toHaveCount(0)
  await expect(pane.getByRole('group', { name: '曲线预测时段' })).toHaveCount(0)
  await expect.poll(() => hasPath(rate)).toBe(false)
  await noOverflow(page)
})

test('曲线与概览共享时段，收起和展开均可离线记忆，档位互不影响', async ({ page, context }) => {
  await page.clock.setFixedTime(new Date('2026-12-10T12:00:00+08:00'))
  await ready(page)
  const data = '2026.12.10\n08:00 1\n09:00 1000000\n10:00 2300000'
  await importText(page, data)
  await link(page, '查看概览').click()
  const pane = region(page, '成长曲线')
  const forecast = region(page, '增长效率与目标预测')
  const option = (scope: Locator, name: string) =>
    scope.getByRole('button', { name, exact: true })
  const selected = (scope: Locator, name: string) =>
    expect(option(scope, name)).toHaveAttribute('aria-pressed', 'true')
  const shown = () => option(pane, '收起预测')
  await pane.locator('.ov-curve-period > summary').click()
  await selected(pane, '24 小时')
  await option(pane, '5 天').click()
  await selected(forecast, '5 天')
  await expect(forecast).toContainText('5 天后预测')
  await option(forecast, '12 小时').click()
  await selected(pane, '12 小时')
  await option(pane, '三图').click()
  await option(pane, '收起预测').click()
  await expect(option(pane, '叠加预测')).toHaveCount(1)
  await context.setOffline(true)
  await page.reload()
  await expect(option(pane, '叠加预测')).toBeVisible()
  await selected(forecast, '12 小时')
  await link(page, '设置').click()
  await selectSlot(page, '2')
  await importText(page, data)
  await link(page, '查看概览').click()
  await expect(shown()).toBeVisible()
  await pane.locator('.ov-curve-period > summary').click()
  await selected(pane, '24 小时')
  await link(page, '设置').click()
  await selectSlot(page, '1')
  await page.goto('/overview#curves')
  await option(pane, '叠加预测').click()
  await pane.locator('.ov-curve-period > summary').click()
  await selected(pane, '12 小时')
  await option(pane, '2 天').click()
  await page.reload()
  await expect(shown()).toBeVisible()
  await pane.locator('.ov-curve-period > summary').click()
  await selected(pane, '2 天')
  await selected(forecast, '2 天')
  await noOverflow(page)
})

test('公开记录第十七轮离线跨轮拟合，三个终点、概览及每小时增速保持一致', async ({
  page,
  context,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-03T00:32:00+08:00'))
  await ready(page)
  await importText(page)
  await link(page, '查看概览').click()
  await context.setOffline(true)
  await page.reload()
  const pane = region(page, '成长曲线')
  const card = region(page, '增长效率与目标预测')
  await expect(pane.getByRole('link', { name: '查看跨轮预测依据' })).toHaveAttribute(
    'href',
    '/overview#forecast',
  )
  await expect(card).toContainText('参考第 14、15、16 轮')
  await expect(card).toContainText('未标注秘境')
  await expect(card).toContainText('时段平均增速')
  await pane.getByRole('button', { name: '三图', exact: true }).click()
  const power = region(page, '理论神力曲线')
  const level = region(page, '等级变化曲线')
  const rate = region(page, '神力增速曲线')
  const area = (p: Locator) => p.getByRole('group', { name: /绘图区/ })
  for (const p of [power, level, rate]) await area(p).press('End')
  async function verify(levelText: string, powerText: string, rateText: string) {
    for (const p of [power, level]) {
      await expect(p.locator('output')).toContainText(
        '时段末预测 · ' + levelText + ' 级 · ' + powerText + ' 神力',
      )
    }
    await expect(card).toContainText(levelText + ' 级')
    await expect(card).toContainText('理论神力 ' + powerText)
    await expect(rate.locator('output')).toContainText('时段末预测 · ' + rateText + ' AA/小时')
  }
  await verify('8,056,448', '522.915 AA', '14.4188')
  await card.getByRole('button', { name: '6 小时' }).click()
  await verify('6,456,253', '269.117 AA', '13.6523')
  await pane.getByRole('button', { name: '全部周期' }).click()
  await area(rate).press('End')
  await expect(rate.locator('output')).toContainText('13.6523 AA/小时')
  await expect(rate.locator('output')).toContainText('2026-12-03 05:32 至 2026-12-03 06:32')
  await noOverflow(page)
})
