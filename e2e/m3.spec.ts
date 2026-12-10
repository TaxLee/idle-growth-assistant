import { mergeLegacyRealm } from './legacyRealm.js'
import { fillWorkbook } from './workbook.js'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { expect, test, type Page } from '@playwright/test'

const fixture = fileURLToPath(
  new URL('../fixtures/level_history_2026.txt', import.meta.url),
)
const decemberCutoff = '2026-12-08T10:02:00+08:00'
test.use({ timezoneId: 'America/New_York' })

async function importAt(
  page: Page,
  cutoff = decemberCutoff,
  freezeInput = false,
) {
  await page.clock.setFixedTime(new Date(cutoff))
  await page.goto('/records')
  if (freezeInput) {
    // This test advances the clock with no intervening measurements. Keep its input
    // at the original Shanghai cutoff even when the real history fixture grows.
    let day = ''
    const lines = (await readFile(fixture, 'utf8'))
      .split(/\r?\n/)
      .filter((line) => {
        if (/^\d{4}\.\d{2}\.\d{2}$/.test(line.trim()))
          day = line.trim().replaceAll('.', '-')
        const clock = /^(\d{2}:\d{2}(?::\d{2})?)/.exec(line.trim())?.[1]
        return (
          !clock ||
          Date.parse(day + 'T' + clock + '+08:00') <= Date.parse(cutoff)
        )
      })
    await page.getByLabel('选择历史文件').setInputFiles({
      name: '固定截点.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from(lines.join('\n')),
    })
  } else await page.getByLabel('选择历史文件').setInputFiles(fixture)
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

test('E2E-04 完整历史的 ETA、预测起点、概览目标和近期模型降级', async ({
  page,
}) => {
  await importAt(page)
  const result = resultPanel(page)
  await page.getByLabel('预测目标等级').fill('14,000,000级')
  await expect(page.getByText('届时距目标约 381,590 级')).toBeVisible()
  await expect(result.getByText('约 37.8 小时', { exact: true })).toBeVisible()
  await expect(result).toContainText('预计到达时间 2026-12-09 23 时左右')
  await expect(result.getByText('378.182 AA/天', { exact: true })).toBeVisible()
  await expect(result).toContainText(
    '预测起点 2026-12-08 10:02 · Asia/Shanghai · 12,904,900 级',
  )
  await expect(result).not.toContainText(
    /查看计算依据|预测偏差风险|作者历史基线/,
  )
  await noOverflow(page)
  await page.getByRole('navigation').getByRole('link', { name: '概览' }).click()
  const snapshot = page.getByRole('region', { name: '增长效率与目标预测' })
  await expect(snapshot).toContainText('尚未设置')
  await expect(snapshot).toContainText('24 小时后预测')
  await expect(snapshot).toContainText('13,618,410')
  await expect(snapshot).toContainText('2.526 BB')
  await noOverflow(page)
  await snapshot.getByRole('link', { name: '查看成长预测' }).click()
  await page.getByRole('link', { name: '自定义情景', exact: true }).click()
  await page.getByLabel('估算方式').selectOption('SEGMENT_AVG')
  await expect(result.getByText('356.744 AA/天', { exact: true })).toBeVisible()
  await expect(result.getByText('约 40 小时', { exact: true })).toBeVisible()
  await page.getByLabel('估算方式').selectOption('RECENT')
  await expect(result.getByText('378.182 AA/天', { exact: true })).toBeVisible()
  await page.getByText('调整估算范围', { exact: true }).click()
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
  await page.getByRole('link', { name: '指定时间与神力' }).click()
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
  await expect(result).toContainText('预计 13,618,410 级')
  await expect(result).toContainText('预计理论神力 2.526 BB')
  await page.getByLabel('时间输入方式').selectOption('at')
  await page.getByLabel('预计到（Asia/Shanghai）').fill('2026-12-09T10:02')
  await expect(result).toContainText('预计 13,618,410 级')
  await page.getByLabel('预计到（Asia/Shanghai）').fill('2026-12-08T09:59')
  await expect(result).toContainText('指定时刻须在上次记录时刻或之后')
  await expect(result.getByText(/预计 13,618,410 级/)).toHaveCount(0)
  await page.getByLabel('时间输入方式').selectOption('hours')
  await page.getByLabel('从上次记录起经过的小时数').fill('73')
  await expect(result).toContainText('预计到 2026-12-11 11:02')
  await expect(result).not.toContainText(/预测跨度超过|预测偏差风险/)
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
  await page.getByRole('link', { name: '自定义情景', exact: true }).click()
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
  await expect(result.getByText('108.423 AA/天', { exact: true })).toBeVisible()
  await page.getByText('调整估算范围', { exact: true }).click()
  await page.getByLabel('多久没记等级就提醒（小时）').fill('1')
  await expect(result.getByText('该补记等级了', { exact: true })).toBeVisible()
  await expect(result).toContainText('预测起点 2026-11-03 13:50')
  await expect(result).toContainText('约 7.8 小时')
  await page.getByLabel('预测类型').selectOption('time')
  await page.getByLabel('从上次记录起经过的小时数').fill('24')
  await expect(result).toContainText('预计 6,613,041 级')
  await result.getByText('原始理论神力', { exact: true }).click()
  await expect(result.getByText(/289203567437936427921/)).toBeVisible()
  await page.reload()
  await expect(page.getByLabel('假设速率（AA/天）')).toHaveValue('108.4231076')
  await expect(result.getByText('该补记等级了', { exact: true })).toBeVisible()
  await expect(result).toContainText('预计 6,613,041 级')
  await noOverflow(page)
})

test('E2E-05 跨标签页恢复旧秘境、修订末次观测后即时重新分段拟合', async ({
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
    await mergeLegacyRealm(records, '湮灭次元', '2026-11-02T23:00')
    await records.goto('/records')
    await records.getByLabel('按日期筛选').fill('2026-11-03')
    await expect(
      result.getByText('114.55 AA/天', { exact: true }),
    ).toBeVisible()
    await expect(result).toContainText('约 7.4 小时')
    await records
      .getByRole('article', { name: '等级记录 5,654,365 级' })
      .getByRole('button', { name: '编辑' })
      .click()
    await records.getByLabel('等级', { exact: true }).fill('5700000')
    await records.getByRole('button', { name: '保存修改' }).click()
    await expect(
      result.getByText('121.973 AA/天', { exact: true }),
    ).toBeVisible()
    await expect(result).toContainText('约 6.1 小时')
    await expect(result).toContainText('5,700,000 级')
    await page.reload()
    await expect(
      result.getByText('121.973 AA/天', { exact: true }),
    ).toBeVisible()
    await mergeLegacyRealm(records, '遗忘次元', '2026-11-03T14:00')
    await expect(result).toContainText('上次记录后环境已变化')
    await expect(result.getByText(/预计到达时间/)).toHaveCount(0)
    await page.reload()
    await expect(result).toContainText('上次记录后环境已变化')
  } finally {
    await records.close()
  }
})

test('新轮使用作者基线，第二次实测校准速率，备份恢复后重算同一目标', async ({
  page,
  browser,
  baseURL,
}, info) => {
  const cutoff = '2026-11-03T23:45:00+08:00'
  await importAt(page, cutoff)
  const result = resultPanel(page)
  await page.getByLabel('预测目标等级').fill('7000000')
  await expect(result.getByText(/预计到达时间/)).toBeVisible()
  await page.getByLabel('预测目标等级').fill('2000000')
  for (const [stamp, level] of [
    ['16:16', '1'],
    ['22:16', '1000000'],
  ]) {
    await page.goto('/records?add=level')
    await page.getByLabel('等级', { exact: true }).fill(level)
    await page
      .getByLabel('记录时间', { exact: true })
      .fill('2026-11-03T' + stamp)
    await page.getByRole('button', { name: '保存等级' }).click()
    if (level === '1')
      await page.getByRole('button', { name: '跳过', exact: true }).click()
    await expect(
      page.getByText(
        level === '1' ? /转生已记录/ : /已保存 .* 级，对应的理论神力/,
      ),
    ).toBeVisible()
    await page.goto('/forecast')
    if (level === '1') {
      await expect(result).toContainText(
        '2026-11-03 16:16 · Asia/Shanghai · 1 级',
      )
      await expect(
        result.getByText('47.1258 AA/天', { exact: true }),
      ).toBeVisible()
      await expect(result.getByText(/预计到达时间/)).toBeVisible()
    }
  }
  // Six local hours at 4 AA/day shrink the reference estimate toward the measured pace.
  await expect(result.getByText('4.31235 AA/天', { exact: true })).toBeVisible()
  await expect(result).toContainText('约 39 小时')
  await expect(result).toContainText('预计到达时间 2026-11-05 13 时左右')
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
    await expect(
      replay.getByText('4.31235 AA/天', { exact: true }),
    ).toBeVisible()
    await expect(replay).toContainText('预计到达时间 2026-11-05 13 时左右')
    await expect(replay).toContainText('约 39 小时')
    await noOverflow(restored)
  } finally {
    await context.close()
  }
})

test('概览从刷新时刻估算两个时间点，并读取收益计算器目标', async ({
  page,
}, testInfo) => {
  await importAt(page, decemberCutoff, true)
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
  await mergeLegacyRealm(page, '遗忘次元', '2026-07-01T12:00')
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

test('两个旧模型从同一实测预测；减速上限和刷新后的模型选择可见', async ({
  page,
}) => {
  await importAt(page)
  await page.getByRole('link', { name: '指定时间与神力' }).click()
  await page.getByLabel('预测类型').selectOption('time')
  const panel = resultPanel(page)
  await page.getByRole('link', { name: '自定义情景', exact: true }).click()
  await page.getByLabel('估算方式').selectOption('LATEST_ADJACENT')
  await expect(panel).toContainText('预计 13,621,118 级')
  await expect(panel).toContainText('预测起点 2026-12-08 10:02')
  await page.getByLabel('估算方式').selectOption('UNIMODAL_TAIL')
  await expect(panel).toContainText('预计 13,616,494 级')
  await expect(panel).toContainText('预测起点 2026-12-08 10:02')
  await page.reload()
  await expect(page.getByLabel('估算方式')).toHaveValue('UNIMODAL_TAIL')
  await page.getByLabel('预测类型').selectOption('level')
  await page.getByLabel('预测目标等级').fill('100000000')
  await expect(panel).toContainText('按当前增速无法达到目标')
  await expect(panel.getByText(/预计到达时间/)).toHaveCount(0)
  await noOverflow(page)
})

test('真实转生时刻起算，离线切换历史对照与自填日程，三次转生后保留残轮', async ({
  page,
  context,
}) => {
  await importAt(page, '2026-12-02T09:27:00+08:00')
  await expect
    .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller))
    .toBe(true)
  await context.setOffline(true)
  await page.getByRole('link', { name: '多轮推演', exact: true }).click()
  await expect(page.getByText(/最后实测 2026-12-02 09:27/)).toContainText(
    '1 级',
  )
  await page.getByText('调整多轮推演', { exact: true }).click()
  await page.getByLabel('转生日程').selectOption('historical')
  await page.getByLabel('从最后实测推演多少小时').fill('480')
  const list = page.getByRole('list', { name: '逐轮推演' })
  await expect(page.getByText(/尚无已记录的环境/)).toBeVisible()
  const records = await context.newPage()
  await records.clock.setFixedTime(new Date('2026-12-02T09:27:00+08:00'))
  await mergeLegacyRealm(records, '遗忘次元', '2026-10-19')
  await expect
    .poll(() => list.locator(':scope > li').count())
    .toBeGreaterThan(1)
  await records.close()
  await expect(list.locator(':scope > li').last()).toContainText('级')
  await page.getByLabel('转生日程').selectOption('fixed')
  await page.getByLabel('距首次转生的小时数').fill('2')
  await page.getByLabel('后续每轮成长小时数').fill('24')
  await page.getByLabel('每次转生后停顿小时数').fill('2')
  await page.getByLabel('从最后实测推演多少小时').fill('64')
  await page.getByLabel('后续各轮增长依据').selectOption('manual')
  await page.getByLabel('后续各轮假设速率').fill('1')
  await expect(
    page.getByRole('heading', { name: '自填日程 · 预计转生 3 次' }),
  ).toBeVisible()
  const last = list.locator(':scope > li').last()
  await expect(last).toContainText('未来第 3 轮 · 推演终点')
  await expect(last).toContainText('693,361 级')
  await expect(last).toContainText('2026-12-05 01:27')
  await page.reload()
  await expect(last).toContainText('693,361 级')
  await page.getByText('调整多轮推演', { exact: true }).click()
  await page.getByLabel('从最后实测推演多少小时').fill('54')
  await expect(last).toContainText('未来第 3 轮 · 转生时刻')
  await expect(last).toContainText('1 级 · 理论神力 1')
  await noOverflow(page)
})

test('定时自动模型、旧版对照及跨轮参考速率可从预测页直接使用', async ({
  page,
}) => {
  await importAt(page)
  const panel = resultPanel(page)
  await page.getByRole('link', { name: '指定时间与神力' }).click()
  await page.getByLabel('预测类型').selectOption('time')
  await expect(panel).toContainText('预计 13,618,410 级')
  await page.getByRole('link', { name: '自定义情景', exact: true }).click()
  await page.getByLabel('估算方式').selectOption('AUTO_BASELINE')
  await expect(panel).toContainText('预计 13,621,343 级')
  await page.getByLabel('估算方式').selectOption('AUTO')
  await page.getByRole('link', { name: '多轮推演', exact: true }).click()
  await expect(page.getByText(/若看累计理论神力，建议/)).toBeVisible()
  await expect(page.getByText(/按日程合计/)).toBeVisible()
  await page.getByText('调整多轮推演', { exact: true }).click()
  await page.getByLabel('后续各轮增长依据').selectOption('current_rate')
  await expect(page.getByText('后续各轮预计增速 378.182 AA/天')).toBeVisible()
  await page.reload()
  await expect(page.getByLabel('后续各轮增长依据')).toHaveValue('current_rate')
})

test('RP-01 · 本轮自动取样与本档自定义草稿隔离，切档和刷新保留各自目标', async ({
  page,
}) => {
  await importAt(page)
  const panel = resultPanel(page)
  const open = (name: string) =>
    page.getByRole('link', { name, exact: true }).click()
  await page.getByLabel('预测目标等级').fill('14000000')
  await open('自定义情景')
  await page.getByLabel('估算方式').selectOption('MANUAL_SCENARIO')
  await page.getByLabel('假设速率（AA/天）').fill('9')
  await expect(
    panel.getByRole('heading', { name: '按自填速度估算的结果' }),
  ).toBeVisible()
  await page.getByText('调整估算范围', { exact: true }).click()
  await page.getByLabel('使用最近多少小时的记录').fill('坏参数')
  await expect(panel).toContainText('输入待核对')
  await open('本轮预测')
  await page.reload()
  await expect(page.getByLabel('估算方式')).toHaveCount(0)
  await expect(page.getByLabel('预测目标等级')).toHaveValue('14000000')
  await expect(panel.getByText('约 37.8 小时', { exact: true })).toBeVisible()
  await expect(panel).toContainText('预测起点 2026-12-08 10:02')
  await open('指定时间与神力')
  await page.getByLabel('预测类型').selectOption('power')
  await page.getByLabel('目标理论神力', { exact: true }).fill('2744')
  await expect(panel).toContainText('最低等级 14,000,000 级')
  await expect(panel).toContainText('约 37.8 小时')
  await page.getByLabel('预测类型').selectOption('time')
  await expect(panel).toContainText('预计 13,618,410 级')
  await expect(panel).toContainText('预计理论神力 2.526 BB')
  await page.goto('/calculator')
  await page.getByLabel('目标等级', { exact: true }).fill('14000000')
  await page.goto('/overview')
  const overview = page.getByRole('region', { name: '增长效率与目标预测' })
  await expect(overview).toContainText('13,618,410')
  await expect(overview).toContainText('约 37.8 小时')
  await expect(
    page.getByRole('region', { name: '理论神力曲线' }),
  ).toContainText('时段末预测 · 13,618,410 级')
  await page.goto('/settings')
  await page.getByLabel('当前档位').selectOption('2')
  await page.goto('/forecast')
  await expect(page.getByLabel('预测目标等级')).toHaveValue('')
  await page.getByLabel('预测目标等级').fill('1200')
  await expect(panel).toContainText('观测不足')
  await open('自定义情景')
  await expect(page.getByLabel('估算方式')).toHaveValue('AUTO')
  await page.goto('/settings')
  await page.getByLabel('当前档位').selectOption('1')
  await page.goto('/forecast')
  await expect(page.getByLabel('预测目标等级')).toHaveValue('14000000')
  await open('指定时间与神力')
  await expect(page.getByLabel('预测类型')).toHaveValue('time')
  await expect(panel).toContainText('预计 13,618,410 级')
  await open('自定义情景')
  await expect(page.getByLabel('假设速率（AA/天）')).toHaveValue('9')
  await expect(panel).toContainText('输入待核对')
})

test('空档只加一条低等级实测即可用作者基线计算目标与定时预测', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-10T12:00:00+08:00'))
  await page.goto('/records?add=level')
  await page.getByLabel('等级', { exact: true }).fill('400')
  await page.getByLabel('记录时间', { exact: true }).fill('2026-12-10T11:00')
  await page.getByRole('button', { name: '保存等级' }).click()
  await expect(page.getByText(/已保存 .* 级，对应的理论神力/)).toBeVisible()
  await page.goto('/overview')
  const overview = page.getByRole('region', { name: '增长效率与目标预测' })
  await expect(overview).toContainText('1,421,389')
  await expect(overview).toContainText('4,156,168')
  await expect(overview).not.toContainText(/作者历史基线|外推提示/)
  await page.goto('/forecast')
  const result = resultPanel(page)
  await page.getByLabel('预测目标等级').fill('50000')
  await expect(result.getByText(/预计到达时间/)).toBeVisible()
  await expect(result).toContainText('预计 4,099,997 级')
  await expect(result).toContainText('实测后 24 小时')
  await expect(result).toContainText('68.9209 AA/天')
})

test('目标跟随本档计算器预算，手动覆盖可跨刷新保留并恢复同步', async ({
  page,
  context,
}) => {
  await importAt(page)
  const target = page.getByLabel('预测目标等级')
  const result = resultPanel(page)
  await expect(target).toHaveValue('')
  await expect(result).toContainText('预计 13,618,410 级')
  const calc = await context.newPage()
  try {
    await calc.goto('/calculator')
    await calc.getByRole('button', { name: '试算示例' }).click()
    await expect(target).toHaveValue('')
    await calc.getByRole('button', { name: '退出示例' }).click()
    await fillWorkbook(calc)
    await expect(target).toHaveValue('18540110')
    await expect(result.getByText(/预计到达时间/)).toBeVisible()
    const override = calc.getByLabel('目标等级', { exact: true })
    await override.fill('14000000')
    await expect(target).toHaveValue('14000000')
    await expect(result).toContainText('约 37.8 小时')
    await page.evaluate(() => window.scrollTo(0, 0))
    await expect(result.getByText('预计 13,618,410 级')).toBeInViewport()
    await target.fill('15000000')
    await override.fill('16000000')
    await page.reload()
    await expect(target).toHaveValue('15000000')
    await target.fill('0')
    await expect(result).toContainText('输入待核对')
    await expect(result.getByText(/预计到达时间/)).toHaveCount(0)
    await expect(result).toContainText('预计理论神力 2.526 BB')
    await page.getByRole('button', { name: '跟随计算器' }).click()
    await expect(target).toHaveValue('16000000')
    await override.fill('')
    await expect(target).toHaveValue('18540110')
    await target.fill('123456')
    await target.fill('')
    await target.press('Tab')
    await expect(target).toHaveValue('18540110')
    await override.fill('bad')
    await expect(target).toHaveValue('')
    await expect(result.getByText(/预计到达时间/)).toHaveCount(0)
    await expect(
      page.getByRole('link', { name: '核对计算器目标' }),
    ).toBeVisible()
  } finally {
    await calc.close()
  }
})
