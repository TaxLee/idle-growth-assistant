import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const historyPath = fileURLToPath(
  new URL('../fixtures/level_history_2026.txt', import.meta.url),
)
const referenceTime = new Date('2026-12-08T10:02:00+08:00')

async function importPlayerHistory(page: Page, extra?: string) {
  await page.clock.setFixedTime(referenceTime)
  await page.goto('/records')
  await page.getByLabel('选择历史文件').setInputFiles(
    extra
      ? {
          name: '追加历史.txt',
          mimeType: 'text/plain',
          buffer: Buffer.from(
            (await readFile(historyPath, 'utf8')) +
              '\n2026.12.09\n10:00 ' +
              extra,
          ),
        }
      : historyPath,
  )
  await expect(
    page.getByText('附上我的历史说明', { exact: false }),
  ).toHaveCount(0)
  await page.getByRole('button', { name: '预览导入' }).click()
  await page.getByRole('button', { name: '确认导入' }).click()
  await expect(page.getByText('导入完成', { exact: false })).toBeVisible()
  await page
    .getByRole('navigation', { name: '主导航' })
    .getByRole('link', { name: '概览' })
    .click()
}

test('完整历史的概览、曲线、精确值与攻略均可从主导航查看', async ({
  page,
}, testInfo) => {
  await importPlayerHistory(page)
  await expect(page.getByRole('region', { name: '最后观测' })).toContainText(
    '12,904,900',
  )
  await expect(page.getByRole('region', { name: '本轮状态' })).toContainText(
    '144 小时 35 分',
  )
  const chart = page.getByRole('region', { name: '理论神力曲线' })
  await expect(chart).toContainText('14 条等级记录')
  await expect(chart.locator('canvas')).toBeVisible()
  await chart.getByText('原始观测（14）').click()
  await expect(chart.getByText('原始神力 2149136156304649000000')).toBeVisible()
  await chart.getByText('原始观测（14）').click()
  await chart.getByRole('button', { name: '全部周期' }).click()
  await expect(chart).toContainText('335 条等级记录')
  await expect(chart.locator('canvas')).toBeVisible()
  await expect(
    page.getByText('356.744214995 AA/天', { exact: true }),
  ).toBeVisible()
  await page.screenshot({
    path: testInfo.outputPath('overview-history.png'),
    fullPage: true,
  })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    page.viewportSize()?.width,
  )
  await page.getByRole('link', { name: '查看成长预测' }).click()
  await page.getByRole('link', { name: '收益计算器' }).click()
  await expect(page.getByRole('heading', { name: '收益计算器' })).toBeVisible()
  await page.getByRole('navigation').getByRole('link', { name: '攻略' }).click()
  await page.getByRole('searchbox', { name: '搜索攻略' }).fill('AA')
  await page.getByText('等级与理论神力', { exact: true }).click()
  await expect(page.getByText(/神力换算规则/)).toBeVisible()
  await page.getByRole('searchbox').fill('没有这篇')
  await expect(page.getByRole('status')).toContainText('未找到')
})

test('空库用键盘添加首条等级，错误可纠正', async ({ page }) => {
  await page.clock.setFixedTime(referenceTime)
  await page.goto('/overview')
  await page.getByRole('link', { name: '添加首条记录' }).click()
  const level = page.getByLabel('等级', { exact: true })
  await expect(level).toBeFocused()
  await level.fill('0')
  await page.getByRole('button', { name: '保存等级' }).click()
  await expect(page.getByRole('alert')).toContainText('正整数')
  await level.fill('1,000,000级')
  await level.press('Enter')
  await expect(page).toHaveURL(/\/overview$/)
  const latest = page.getByRole('region', { name: '最后观测' })
  await expect(latest).toContainText('1,000,000')
  await expect(latest).toContainText('1.000 AA')
  await expect(
    page.getByRole('region', { name: '理论神力曲线' }),
  ).toContainText('1 条等级记录')
})

test('秘境可从完整名单选择，也可清空后保存并重新打开', async ({ page }) => {
  await page.clock.setFixedTime(referenceTime)
  await page.goto('/records')
  await page.goto('/records?add=realm')
  const select = page.getByLabel('秘境名（可选）')
  await expect(select).toHaveValue('')
  await expect(select.locator('option')).toHaveText([
    '未选择',
    '次元I',
    '次元II',
    '次元III',
    '混沌次元',
    '次元IV',
    '停滞次元',
    '灾厄次元',
    '遗忘次元',
    '湮灭次元',
  ])
  await select.selectOption('湮灭次元')
  await page.getByRole('button', { name: '保存事件' }).click()
  const named = page.getByRole('article', { name: '秘境变化 湮灭次元' })
  await named.getByRole('button', { name: '编辑' }).click()
  await expect(select).toHaveValue('湮灭次元')
  await select.selectOption('')
  await page.getByRole('button', { name: '保存修改' }).click()
  const unnamed = page.getByRole('article', { name: '秘境变化 名称未记录' })
  await expect(unnamed).toBeVisible()
  await page.reload()
  await unnamed.getByRole('button', { name: '编辑' }).click()
  await expect(select).toHaveValue('')
})

test('停留在录入页后按当前时间保存，手动指定的时间仍保留', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-08T09:00:00+08:00') })
  await page.goto('/records')

  const time = page.getByLabel('记录时间', { exact: true })
  const level = page.getByLabel('等级', { exact: true })
  const save = page.getByRole('button', { name: '保存等级' })
  await expect(time).toHaveValue('2026-12-08T09:00')
  await page.clock.fastForward(6 * 60 * 60 * 1000)
  await level.fill('2026')
  await save.click()
  await expect(
    page.getByRole('article', { name: '等级记录 2,026 级' }),
  ).toContainText('15:00')

  await time.fill('2026-12-08T13:05')
  await page.clock.fastForward(60 * 60 * 1000)
  await level.fill('2000')
  await save.click()
  await expect(
    page.getByRole('article', { name: '等级记录 2,000 级' }),
  ).toContainText('13:05')
})

test('误填的未来等级可修订，两页上次记录均按同一截点显示', async ({ page }) => {
  await importPlayerHistory(page)
  await page.getByRole('link', { name: '记录', exact: true }).click()
  await page.getByLabel('等级', { exact: true }).fill('14000000')

  await page.getByLabel('记录时间', { exact: true }).fill('2027-12-08T10:00')
  await page.getByRole('button', { name: '保存等级' }).click()
  await expect(
    page.getByRole('article', { name: '等级记录 14,000,000 级' }),
  ).toBeVisible()
  await expect(page.getByRole('region', { name: '本地历史' })).toContainText(
    '上次记录 12,904,900 级',
  )
  await page.getByRole('link', { name: '概览', exact: true }).click()
  await expect(page.getByRole('region', { name: '最后观测' })).toContainText(
    '12,904,900',
  )
  await expect(page.getByText(/条观测的时间晚于现在/)).toBeVisible()
})

test('在真实历史后追加、转生、记录新轮并恢复到独立浏览器', async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  await importPlayerHistory(page)
  const now = new Date('2026-12-08T12:05:00+08:00')
  await page.clock.setFixedTime(now)
  const latest = page.getByRole('region', { name: '最后观测' })
  const cycle = page.getByRole('region', { name: '本轮状态' })
  const chart = page.getByRole('region', { name: '理论神力曲线' })
  await page.getByRole('link', { name: '记录等级', exact: true }).click()
  await page.getByLabel('等级', { exact: true }).fill('13000000')

  await page.getByLabel('记录时间', { exact: true }).fill('2026-12-08T12:00')
  await page.getByRole('button', { name: '保存等级' }).click()
  await expect(latest).toContainText('13,000,000')
  await expect(chart).toContainText('15 条等级记录')
  await page.getByRole('link', { name: '标记转生', exact: true }).click()
  await page.getByLabel('转生时间', { exact: true }).fill('2026-12-08T12:01')
  await page.getByLabel('实际结算神力（可选）').fill('2 AA')
  await page.getByRole('button', { name: '预览转生' }).click()
  await page.getByRole('button', { name: '确认转生' }).click()
  await expect(cycle).toContainText('2.000 AA')
  await expect(chart).toContainText('1 条等级记录')
  await expect(latest).toContainText('理论神力 1')
  await page.getByRole('link', { name: '记录等级', exact: true }).click()
  await page.getByLabel('等级', { exact: true }).fill('1')

  await page.getByLabel('记录时间', { exact: true }).fill('2026-12-08T12:01')
  await page.getByRole('button', { name: '保存等级' }).click()
  await expect(chart).toContainText('1 条等级记录')
  await expect(latest).toContainText('理论神力 1')
  await chart.getByRole('button', { name: '全部周期' }).click()
  await expect(chart).toContainText('337 条等级记录')
  await page.reload()
  await expect(cycle).toContainText('2.000 AA')
  await expect(chart).toContainText('337 条等级记录')

  await page.getByRole('link', { name: '设置', exact: true }).click()
  const downloaded = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出 JSON 备份' }).click()
  const file = testInfo.outputPath('m2-history.json')
  await (await downloaded).saveAs(file)
  const fresh = await browser.newContext({ baseURL })
  try {
    const restored = await fresh.newPage()
    await restored.clock.setFixedTime(now)
    await restored.goto('/settings')
    await restored.getByLabel('选择备份文件').setInputFiles(file)
    await restored.getByRole('button', { name: '确认恢复' }).click()
    await expect(restored.getByText('恢复完成', { exact: false })).toBeVisible()
    await restored.goto('/overview')
    await expect(
      restored.getByRole('region', { name: '本轮状态' }),
    ).toContainText('2.000 AA')
    await expect(
      restored.getByRole('region', { name: '理论神力曲线' }),
    ).toContainText('337 条等级记录')
  } finally {
    await fresh.close()
  }
})

test('修订真实观测和日期级秘境，删除确认后重新导入仍尊重修改', async ({
  page,
}) => {
  await importPlayerHistory(page)
  const nav = page.getByRole('navigation', { name: '主导航' })
  await nav.getByRole('link', { name: '记录' }).click()
  await page.getByLabel('按日期筛选').fill('2026-12-08')
  const old = page.getByRole('article', { name: '等级记录 12,904,900 级' })
  await old.getByRole('button', { name: '编辑' }).click()
  await page.getByLabel('等级', { exact: true }).fill('13000000')
  await page.getByRole('button', { name: '保存修改' }).click()
  const corrected = page.getByRole('article', {
    name: '等级记录 13,000,000 级',
  })
  await corrected.getByRole('button', { name: '查看来源' }).click()
  await expect(corrected).toContainText('12904900')
  await nav.getByRole('link', { name: '概览' }).click()
  await expect(page.getByRole('region', { name: '最后观测' })).toContainText(
    '13,000,000',
  )
  await expect(
    page.getByRole('region', { name: '理论神力曲线' }),
  ).toContainText('14 条等级记录')
  await nav.getByRole('link', { name: '记录' }).click()
  await page.getByLabel('按日期筛选').fill('2026-10-19')
  await page.goto('/records?add=realm')
  await page.getByLabel('秘境名').selectOption('遗忘次元')
  await page.getByLabel('只确定日期').check()
  await page.getByLabel('变化日期').fill('2026-10-19')
  await page.getByRole('button', { name: '保存事件' }).click()
  const realm = page.getByRole('article', { name: '秘境变化 遗忘次元' })
  await realm.getByRole('button', { name: '编辑' }).click()
  await expect(page.getByLabel('只确定日期')).toBeChecked()
  await expect(page.getByLabel('秘境名')).toHaveValue('遗忘次元')
  await page.getByLabel('秘境名').selectOption('混沌次元')
  await page.getByRole('button', { name: '保存修改' }).click()
  const editedRealm = page.getByRole('article', { name: '秘境变化 混沌次元' })
  await expect(editedRealm).toContainText('仅知日期')
  await nav.getByRole('link', { name: '概览' }).click()
  await expect(page.getByRole('region', { name: '本轮状态' })).toContainText(
    '混沌次元',
  )
  await nav.getByRole('link', { name: '记录' }).click()
  await page.getByLabel('按日期筛选').fill('2026-12-08')
  await corrected.getByRole('button', { name: '删除', exact: true }).click()
  await corrected.getByRole('button', { name: /取消/ }).click()
  await expect(corrected).toBeVisible()
  await corrected.getByRole('button', { name: '删除', exact: true }).click()
  await corrected.getByRole('button', { name: '确认删除' }).click()
  await expect(corrected).toHaveCount(0)
  await importPlayerHistory(page)
  await expect(page.getByRole('region', { name: '最后观测' })).toContainText(
    '12,599,390',
  )
  await expect(
    page.getByRole('region', { name: '理论神力曲线' }),
  ).toContainText('13 条等级记录')
  await expect(page.getByRole('region', { name: '本轮状态' })).toContainText(
    '混沌次元',
  )
})

for (const extra of [undefined, '13000000', '1'])
  test(
    '同一分钟确认转生后，概览保留源顺序与历史结算口径 · ' + (extra ?? '原夹具'),
    async ({ page }) => {
      await importPlayerHistory(page, extra)
      // View the real history as it appeared at the August reset.
      await page.clock.setFixedTime(new Date('2026-08-24T02:33:00+08:00'))
      await page.reload()
      const chart = page.getByRole('region', { name: '理论神力曲线' })
      await chart.getByRole('button', { name: '全部周期' }).click()
      await chart.locator('summary').click()
      const rows = chart.getByRole('listitem')
      await expect(rows.nth(0)).toContainText('4,517,809 级')
      await expect(rows.nth(1)).toContainText('1 级')
      await page.getByRole('link', { name: '记录', exact: true }).click()
      const counts = page.getByText(/^\d+ 条等级记录 · 共 \d+ 轮$/)
      const before = await counts.innerText()
      await page.getByLabel('按日期筛选').fill('2026-08-24')
      await page.getByLabel('按类型筛选').selectOption('rebirth')
      await page.getByRole('button', { name: '补记转生详情' }).click()
      await page.getByLabel('实际结算神力（可选）').fill('1 AA')
      await page.getByRole('button', { name: '预览转生' }).click()
      await page.getByRole('button', { name: '确认转生' }).click()
      await expect(counts).toHaveText(before)
      await page
        .getByRole('navigation')
        .getByRole('link', { name: '概览' })
        .click()
      await expect(
        page.getByRole('region', { name: '本轮状态' }),
      ).toContainText('历次实际结算合计（1 笔）')
      await expect(
        chart.getByRole('button', { name: '全部周期' }),
      ).toHaveAttribute('aria-pressed', 'true')
      await chart.getByRole('button', { name: '本轮', exact: true }).click()
      await expect(chart).toContainText('1 条等级记录')
    },
  )

test('概览在窄屏和宽屏重排，最近记录通往可聚焦的历史列表', async ({
  page,
}, testInfo) => {
  const mobile = testInfo.project.name === 'mobile-360'
  const sizes = mobile
    ? [
        [360, 800],
        [768, 900],
      ]
    : [
        [960, 640],
        [1536, 1024],
      ]
  await importPlayerHistory(page)
  const recent = page.getByRole('region', { name: '最近等级记录' })
  await expect(recent.getByRole('listitem')).toHaveText([
    /12-08 10:02.*12,904,900/,
    /12-08 00:32.*12,599,390/,
    /12-07 00:06.*11,733,000/,
  ])
  const action = page.getByRole('link', { name: '记录等级', exact: true })
  const chart = page.getByRole('region', { name: '理论神力曲线' })
  const nav = page.getByRole('navigation', { name: '主导航' })
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height })
    await expect(action).toBeInViewport()
    await expect(chart.locator('canvas')).toBeVisible()
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width)
    const chartBox = (await chart.boundingBox())!
    const listBox = (await recent.boundingBox())!
    const navBox = (await nav.boundingBox())!
    if (mobile) {
      expect(listBox.y).toBeGreaterThanOrEqual(chartBox.y + chartBox.height - 1)
      expect(navBox.y).toBeGreaterThan(height - 80)
    } else {
      expect(listBox.y).toBeLessThan(chartBox.y)
      expect(navBox.y + navBox.height).toBeLessThan(listBox.y)
    }
    await page.screenshot({
      path: testInfo.outputPath('observed-' + width + '.png'),
    })
  }
  await recent.getByRole('link', { name: '查看历史列表' }).click()
  await expect(page.getByRole('heading', { name: '历史列表' })).toBeFocused()
})

test.describe('有历史时重新打开概览', () => {
  test.use({ serviceWorkers: 'block' })
  test('曲线资源不可用时仍可查看记录，刷新后恢复绘图', async ({ page }) => {
    await importPlayerHistory(page)
    const chart = page.getByRole('region', { name: '理论神力曲线' })
    await expect(chart.locator('canvas')).toBeVisible()
    const chunk = '**/assets/PowerChart-*.js'
    await page.route(chunk, (route) => route.abort())
    await page.reload()
    await expect(chart.getByRole('status')).toContainText('曲线暂时无法显示')
    await chart.getByText('原始观测（14）').click()
    await expect(
      chart.getByText('原始神力 2149136156304649000000'),
    ).toBeVisible()
    await page.unroute(chunk)
    await page.reload()
    await expect(chart.locator('canvas')).toBeVisible()
    await expect(page.getByRole('region', { name: '最后观测' })).toContainText(
      '12,904,900',
    )
  })
})
