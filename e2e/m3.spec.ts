import { fileURLToPath } from 'node:url'
import { expect, test, type Page } from '@playwright/test'

const fixture = fileURLToPath(
  new URL('../fixtures/level_history_2026.txt', import.meta.url),
)
const decemberCutoff = '2026-12-08T10:02:00+08:00'
test.use({ timezoneId: 'America/New_York' })

async function importAt(page: Page, cutoff = decemberCutoff) {
  await page.clock.setFixedTime(new Date(cutoff))
  await page.goto('/records')
  await page.getByLabel('选择历史文件').setInputFiles(fixture)
  await expect(
    page.getByText('附上我的历史说明', { exact: false }),
  ).toHaveCount(0)
  await page.getByRole('button', { name: '预览导入' }).click()
  await page.getByRole('button', { name: '确认导入' }).click()
  await expect(page.getByText('导入完成', { exact: false })).toBeVisible()
  await page
    .getByRole('navigation')
    .getByRole('link', { name: '预测', exact: true })
    .click()
}

function resultPanel(page: Page) {
  return page.getByRole('region', { name: '历史预测结果', exact: true })
}

async function noOverflow(page: Page) {
  const layout = await page.evaluate(() => ({
    width: document.documentElement.clientWidth,
    content: document.documentElement.scrollWidth,
  }))
  expect(layout.content).toBe(layout.width)
}

test('E2E-04 完整历史的 ETA、取样点、概览目标和近期模型降级', async ({
  page,
}) => {
  await importAt(page)
  const result = resultPanel(page)
  await page.getByLabel('预测目标等级').fill('14,000,000级')
  await expect(result.getByText('约 37.8 小时', { exact: true })).toBeVisible()
  await expect(result).toContainText('预计到达时间 2026-12-09 23 时左右')
  await expect(result.getByText('378.182 AA/天', { exact: true })).toBeVisible()
  await expect(result).toContainText('5 条等级记录')
  await result.getByText('查看计算依据', { exact: true }).click()
  await expect(result.getByText(/Theil–Sen/)).toBeVisible()
  await expect(result).toContainText('纳入 10 对，排除 0 对')
  await result.getByText('查看所用观测（5）', { exact: true }).click()
  const evidence = result.locator('ol').getByRole('listitem')
  await expect(evidence).toHaveCount(5)
  await expect(evidence.first()).toContainText(
    '2026-12-06 14:41 · 11,360,577 级',
  )
  await expect(evidence.last()).toContainText(
    '2026-12-08 10:02 · 12,904,900 级',
  )
  await noOverflow(page)
  await page.getByRole('navigation').getByRole('link', { name: '概览' }).click()
  const snapshot = page.getByRole('region', { name: '增长效率与目标预测' })
  await expect(snapshot).toContainText('尚未设置')
  await expect(snapshot).toContainText('24 小时后预测')
  await expect(snapshot).toContainText('378.182 AA/天')
  await noOverflow(page)
  await snapshot.getByRole('link', { name: '查看模型与样本' }).click()
  await page.getByLabel('估算方式').selectOption('SEGMENT_AVG')
  // The 14-point observed segment uses its two endpoints for the average.
  await expect(result.getByText('356.744 AA/天', { exact: true })).toBeVisible()
  await expect(result).toContainText('2 条等级记录')
  await expect(result.getByText('约 40 小时', { exact: true })).toBeVisible()
  await page.getByLabel('估算方式').selectOption('RECENT')
  await expect(result.getByText('378.182 AA/天', { exact: true })).toBeVisible()
  await page.getByText('调整估算范围和提醒', { exact: true }).click()
  await page.getByLabel('使用最近多少小时的记录').fill('1')
  await expect(result).toContainText('最近 1 小时需要至少三个观测时刻')
  await expect(result.getByText(/预计到达时间/)).toHaveCount(0)
  await page.getByLabel('估算方式').selectOption('AUTO')
  await expect(result.getByText('356.744 AA/天', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '恢复默认设置' }).click()
  await expect(result.getByText('378.182 AA/天', { exact: true })).toBeVisible()
})

test('目标神力的单位、最低等级与 ETA；两种时间输入共用上次记录起点', async ({
  page,
}) => {
  await importAt(page)
  const result = resultPanel(page)
  await page.getByLabel('预测类型').selectOption('power')
  await page.getByLabel('目标神力单位').selectOption('BB')
  await page.getByLabel('目标理论神力', { exact: true }).fill('3')
  await expect(result).toContainText('最低等级 14,422,496 级')
  await expect(result).toContainText('预计到达时间 2026-12-10 16 时左右')
  await page.getByLabel('目标理论神力', { exact: true }).fill('bad')
  await expect(result).toContainText('输入待核对')
  await expect(result.getByText(/预计到达时间/)).toHaveCount(0)
  await page.getByLabel('目标神力单位').selectOption('K')
  await page.getByLabel('目标理论神力', { exact: true }).fill('1')
  await expect(result).toContainText('最低等级 100 级')
  await expect(result).toContainText('记录时已达到 · 0 小时')
  await page.getByLabel('预测类型').selectOption('time')
  await page.getByLabel('从上次记录起经过的小时数').fill('24')
  await expect(result).toContainText('预计 13,621,343 级')
  await expect(result).toContainText('预计理论神力 2.527 BB')
  await page.getByLabel('时间输入方式').selectOption('at')
  await page.getByLabel('预计到（Asia/Shanghai）').fill('2026-12-09T10:02')
  await expect(result).toContainText('预计 13,621,343 级')
  await page.getByLabel('预计到（Asia/Shanghai）').fill('2026-12-08T09:59')
  await expect(result).toContainText('指定时刻须在上次记录时刻或之后')
  await expect(result.getByText(/预计 13,621,343 级/)).toHaveCount(0)
  await page.getByLabel('时间输入方式').selectOption('hours')
  await page.getByLabel('从上次记录起经过的小时数').fill('73')
  await expect(result).toContainText('预测跨度超过 72 小时')
  await expect(result.getByText('高', { exact: true })).toBeVisible()
  await noOverflow(page)
})

test('手动情景复现 11 月算例；该补记等级了时仍从 13:50 起算', async ({
  page,
}) => {
  // The full fixture also contains the later 15:55 observation on this date.
  await importAt(page, '2026-11-03T15:00:00+08:00')
  const result = resultPanel(page)
  await page.getByLabel('预测目标等级').fill('6000000')
  await expect(result.getByText('114.557 AA/天', { exact: true })).toBeVisible()
  await expect(result).toContainText('约 7.4 小时')
  await page.getByLabel('估算方式').selectOption('MANUAL_SCENARIO')
  await page.getByLabel('假设速率（AA/天）').fill('0')
  await expect(result).toContainText('手动假设速率必须为大于零的有限数字')
  await expect(result.getByText(/预计到达时间/)).toHaveCount(0)
  await page.getByLabel('假设速率（AA/天）').fill('108.4231076')
  await expect(
    result.getByRole('heading', { name: '按自填速度估算的结果' }),
  ).toBeVisible()
  await expect(result).toContainText('约 7.8 小时')
  await expect(result).toContainText('预计到达时间 2026-11-03 21 时左右')
  await expect(result).toContainText('0 条等级记录')
  await page.getByText('调整估算范围和提醒', { exact: true }).click()
  await page.getByLabel('多久没记等级就提醒（小时）').fill('1')
  await expect(result.getByText('该补记等级了', { exact: true })).toBeVisible()
  await expect(result).toContainText('上次记录（预测起点） 2026-11-03 13:50')
  await expect(result).toContainText('约 7.8 小时')
  await page.getByLabel('预测类型').selectOption('time')
  await page.getByLabel('从上次记录起经过的小时数').fill('24')
  await expect(result).toContainText('预计 6,613,041 级')
  await result.getByText('查看预测的神力数值', { exact: true }).click()
  await expect(result.getByText(/289203580772831077125/)).toBeVisible()
  await page.reload()
  await expect(page.getByLabel('假设速率（AA/天）')).toHaveValue('108.4231076')
  await expect(result.getByText('该补记等级了', { exact: true })).toBeVisible()
  await expect(result).toContainText('预计 6,613,041 级')
  await noOverflow(page)
})

test('E2E-05 跨标签页新增和修订秘境、修订末次观测后即时重新分段拟合', async ({
  page,
}) => {
  const cutoff = '2026-11-03T14:15:00+08:00'
  await importAt(page, cutoff)
  const result = resultPanel(page)
  await page.getByLabel('预测目标等级').fill('6000000')
  await expect(result).toContainText('约 7.4 小时')
  const records = await page.context().newPage()
  try {
    await records.clock.setFixedTime(new Date(cutoff))
    await records.goto('/records')
    await records.getByLabel('按日期筛选').fill('2026-11-03')
    await records.goto('/records?add=realm')
    await records.getByLabel('秘境名').selectOption('湮灭次元')
    await records.getByLabel('变化时间').fill('2026-11-03T14:00')
    await records.getByRole('button', { name: '保存事件' }).click()
    const realm = records.getByRole('article', { name: '秘境变化 湮灭次元' })
    await expect(realm).toBeVisible()
    await expect(result).toContainText('上次记录后环境已变化')
    await expect(result.getByText(/预计到达时间/)).toHaveCount(0)
    await page.reload()
    await expect(result).toContainText('上次记录后环境已变化')
    await realm.getByRole('button', { name: '编辑' }).click()
    await records.getByLabel('变化时间').fill('2026-11-02T23:00')
    await records.getByRole('button', { name: '保存修改' }).click()
    await expect(result).toContainText('秘境 湮灭次元')
    await expect(
      result.getByText('116.302 AA/天', { exact: true }),
    ).toBeVisible()
    await expect(result).toContainText('2 条等级记录')
    await expect(result).toContainText('约 7.3 小时')
    await records
      .getByRole('article', { name: '等级记录 5,654,365 级' })
      .getByRole('button', { name: '编辑' })
      .click()
    await records.getByLabel('等级', { exact: true }).fill('5700000')
    await records.getByRole('button', { name: '保存修改' }).click()
    await expect(
      result.getByText('123.958 AA/天', { exact: true }),
    ).toBeVisible()
    await expect(result).toContainText('约 6 小时')
    await expect(result).toContainText('5,700,000 级')
    await page.reload()
    await expect(
      result.getByText('123.958 AA/天', { exact: true }),
    ).toBeVisible()
  } finally {
    await records.close()
  }
})

test('转生令旧 ETA 失效；新轮两点恢复预测，备份恢复后重算同一目标', async ({
  page,
  browser,
  baseURL,
}, info) => {
  const cutoff = '2026-11-03T23:45:00+08:00'
  await importAt(page, cutoff)
  const result = resultPanel(page)
  await page.getByLabel('预测目标等级').fill('7000000')
  await expect(result.getByText(/预计到达时间/)).toBeVisible()
  await page.goto('/records')
  await page.goto('/records?add=rebirth')
  await page.getByLabel('转生时间', { exact: true }).fill('2026-11-03T16:16')
  await page.getByRole('button', { name: '预览转生' }).click()
  await page.getByRole('button', { name: '确认转生' }).click()
  await expect(page.getByText('转生已记录', { exact: false })).toBeVisible()
  await page.goto('/forecast')
  await expect(result).toContainText('2026-11-03 16:16 · Asia/Shanghai · 1 级')
  await expect(result.getByText(/预计到达时间/)).toHaveCount(0)
  await page.getByLabel('预测目标等级').fill('2000000')
  for (const [stamp, level] of [
    ['16:16', '1'],
    ['22:16', '1000000'],
  ]) {
    await page.goto('/records')
    await page.goto('/records?add=level')
    await page.getByLabel('等级', { exact: true }).fill(level)

    await page
      .getByLabel('记录时间', { exact: true })
      .fill('2026-11-03T' + stamp)
    await page.getByRole('button', { name: '保存等级' }).click()
    await expect(
      page.getByText(
        level === '1' ? /转生已记录/ : /已保存 .* 级，对应的理论神力/,
      ),
    ).toBeVisible()
    await page.goto('/forecast')
    if (level === '1') {
      await expect(result).toContainText('记录不足，无法可靠估计')
      await expect(result.getByText(/预计到达时间/)).toHaveCount(0)
    }
  }
  // 1³ → 1,000,000³ over exactly 6 h; the target's theoretical power is 8 AA.
  await expect(result.getByText('4 AA/天', { exact: true })).toBeVisible()
  await expect(result).toContainText('约 42 小时')
  await expect(result).toContainText('预计到达时间 2026-11-05 16 时左右')
  await page.goto('/settings')
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出 JSON 备份' }).click()
  const file = info.outputPath('m3-new-cycle.json')
  await (await download).saveAs(file)
  const context = await browser.newContext({
    baseURL,
    viewport: page.viewportSize(),
    timezoneId: 'America/New_York',
  })
  try {
    const restored = await context.newPage()
    await restored.clock.setFixedTime(new Date(cutoff))
    await restored.goto('/settings')
    await restored.getByLabel('选择备份文件').setInputFiles(file)
    await restored.getByRole('button', { name: '确认恢复' }).click()
    await expect(restored.getByText('恢复完成', { exact: false })).toBeVisible()
    await restored.goto('/forecast')
    await expect(restored.getByLabel('预测目标等级')).toHaveValue('2000000')
    const replay = resultPanel(restored)
    await expect(replay.getByText('4 AA/天', { exact: true })).toBeVisible()
    await expect(replay).toContainText('预计到达时间 2026-11-05 16 时左右')
    await expect(replay).toContainText('2 条等级记录')
    await noOverflow(restored)
  } finally {
    await context.close()
  }
})

test('概览从刷新时刻估算两个时间点，并读取收益计算器目标', async ({
  page,
}, testInfo) => {
  await importAt(page)
  await page.goto('/forecast?view=workbook')
  await page.getByLabel('目标等级', { exact: true }).fill('14000000')
  await page.goto('/overview')
  const panel = page.getByRole('region', { name: '增长效率与目标预测' })
  const now = panel.locator('section').filter({
    has: page.getByRole('heading', { name: '当前预测', exact: true }),
  })
  const later = panel.locator('section').filter({
    has: page.getByRole('heading', { name: '24 小时后预测', exact: true }),
  })
  await expect(panel).toContainText('14,000,000')
  await expect(panel).toContainText('约 37.8 小时')
  await expect(now).toContainText('12,904,900')
  const projected = await later.locator('dd').allTextContents()
  await page.clock.setFixedTime(new Date('2026-12-09T10:02:00+08:00'))
  await page.reload()
  await expect(now.locator('dd')).toHaveText(projected)
  await expect(panel).toContainText('约 13.8 小时')
  await expect(page.getByRole('region', { name: '最后观测' })).toContainText(
    '12,904,900',
  )
  await page.goto('/records')
  await page.goto('/records?add=realm')
  await page.getByLabel('秘境名（可选）').selectOption('遗忘次元')
  await page.getByLabel('变化时间', { exact: true }).fill('2026-07-01T12:00')
  await page.getByRole('button', { name: '保存事件' }).click()
  await page.getByLabel('按日期筛选').fill('2026-07-01')
  await expect(
    page.getByRole('article', { name: '秘境变化 遗忘次元' }),
  ).toBeVisible()
  await page.goto('/overview')
  await expect(page.locator('.realm-card img')).toBeVisible()
  await expect(page.locator('.realm-card')).toContainText('遗忘次元')
  await expect(
    page.getByRole('region', { name: '理论神力曲线' }).locator('canvas'),
  ).toBeVisible()
  await page.screenshot({
    path: testInfo.outputPath('pastel-overview.png'),
    fullPage: true,
  })
})
