import {
  at,
  button,
  expect,
  field,
  importText,
  link,
  noOverflow,
  ready,
  region,
  test,
} from './tools'

test('键盘切页聚焦主内容，攻略直达项保留目标控件焦点', async ({ page }) => {
  await page.goto('/overview')
  await expect(link(page, '添加首条记录')).toBeVisible()
  await link(page, '跳到主要内容').press('Enter')
  const main = page.getByRole('main')
  await expect(main).toBeFocused()
  await link(page, '记录').press('Enter')
  await expect(field(page, '等级')).toBeVisible()
  await expect(main).toBeFocused()
  await link(page, '攻略').press('Enter')
  await expect(field(page, '搜索攻略')).toBeVisible()
  await expect(main).toBeFocused()
  await field(page, '搜索攻略').fill('ＯＣＲ　属性')
  await page.getByText('五维配点与经验加成', { exact: true }).click()
  await link(page, '填写属性目标').press('Enter')
  await expect(field(page, '经验原值')).toBeFocused()
  await link(page, '概览').click()
  await link(page, '添加首条记录').press('Enter')
  await expect(field(page, '等级')).toBeFocused()
})

test('顶栏按实测与事件合计，离线更新日志可按链接查看规划', async ({ page, context }) => {
  await ready(page)
  await context.setOffline(true)
  await link(page, '记录').click()
  await field(page, '等级').fill('800')
  await field(page, '记录时间').fill(at('10:00'))
  await button(page, '保存等级').click()
  const account = page.locator('.account')
  await expect(account).toHaveAccessibleName('档位 1，1 条记录')
  await link(page, '转生与购买').click()
  await link(page, '记转生').click()
  await field(page, '转生时间 · Asia/Shanghai').fill(at('11:00'))
  await field(page, '转生前等级').fill('800')
  await button(page, '保存转生').click()
  await expect(account).toHaveAccessibleName('档位 1，2 条记录')
  await link(page, '设置').click()
  const notes = region(page, '更新日志')
  await expect(notes).toBeVisible()
  await page.reload()
  const summary = notes.locator('summary')
  const history = notes.getByRole('list')
  await expect(summary).toBeVisible()
  await expect(history).toBeHidden()
  await summary.press('Enter')
  const release = await page.locator('meta[name="launcher-version"]').getAttribute('content')
  expect(release).toBeTruthy()
  await expect(summary).toContainText(release!)
  await expect(history.getByRole('listitem').first()).toContainText(release!)
  await expect(history).toContainText('2026-12-14.1')
  await noOverflow(page)
  await link(page, '选五维目标').click()
  await expect(page).toHaveURL(/\/forecast\?view=attributes$/)
  await expect(link(page, '五维达标')).toHaveAttribute('aria-current', 'page')
  await expect(account).toContainText('2 条记录')
})

test('预览不同阶段时当前导航和背景同步换色，取消后恢复默认外观', async ({ page }) => {
  await page.goto('/settings#skin-heading')
  const active = link(page, '设置')
  const body = page.locator('body')
  const defaultColor = await active.evaluate((node) => getComputedStyle(node).color)
  await page.getByRole('radio', { name: '手动选择' }).check()
  let last = defaultColor
  for (const stage of ['异能 I', '虚无 V']) {
    const tile = button(page, '预览' + stage)
    const swatch = await tile
      .locator('.skin-swatch')
      .evaluate((node) => getComputedStyle(node).color)
    expect(swatch).not.toBe(last)
    await tile.click()
    await expect(active).toHaveCSS('color', swatch)
    await expect(body).toHaveCSS('background-image', /ridges\.jpg/)
    last = swatch
  }
  await button(page, '取消预览').click()
  await expect(active).toHaveCSS('color', defaultColor)
  await expect(body).not.toHaveCSS('background-image', /ridges\.jpg/)
})

test.describe('延迟加载', () => {
  test.use({ serviceWorkers: 'block' })
  test('离开尚未载入的设置后旧锚点不抢焦点，重开能定位本地备份', async ({ page }) => {
    const chunk = '**/assets/settings-*.js'
    let release!: () => void
    const pending = new Promise<void>((resolve) => {
      release = resolve
    })
    await page.route(chunk, async (route) => {
      await pending
      await route.continue()
    })
    const request = page.waitForRequest(chunk)
    const level = field(page, '观测等级')
    try {
      await page.goto('/settings#backup-title', { waitUntil: 'domcontentloaded' })
      await request
      await link(page, '计算器').click()
      await level.fill('11000')
    } finally {
      release()
    }
    const response = await (await request).response()
    expect(response?.ok()).toBe(true)
    await response?.finished()
    await expect(level).toHaveValue('11000')
    await expect(level).toBeFocused()
    await page.goto('/settings#backup-title')
    await expect(page.getByRole('heading', { name: '本地备份' })).toBeFocused()
  })
})

test('按住顶栏时上方内容异步增高，松开后仍能进入设置', async ({ page }) => {
  await page.goto('/guides')
  await expect(field(page, '搜索攻略')).toBeVisible()
  // Reproduce a result arriving above the viewport between pointerdown
  // and pointerup. Anchor the viewport in text just below that result.
  await page.evaluate(() => {
    const area = document.querySelector('main')!
    const delayed = document.createElement('div')
    delayed.id = 'pending-result'
    delayed.style.height = '800px'
    const note = document.createElement('p')
    note.textContent = '待查看的已保存记录'
    const middle = document.createElement('div')
    middle.style.height = '420px'
    area.prepend(delayed, middle, note)
    area.style.paddingBottom = '1400px'
    window.scrollTo(0, note.getBoundingClientRect().top + scrollY - 140)
  })
  const settings = link(page, '设置')
  await expect(settings).toBeInViewport()
  const box = await settings.boundingBox()
  if (!box) throw Error('设置入口不可见')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  const moved = await page.evaluate(async () => {
    const before = scrollY
    document.getElementById('pending-result')!.style.height = '826px'
    await new Promise<void>((done) =>
      requestAnimationFrame(() => requestAnimationFrame(() => done())),
    )
    return scrollY - before
  })
  await page.mouse.up()
  await expect(page).toHaveURL(/\/settings$/)
  expect(moved).toBe(0)
})

test('五个主菜单留在页首，滚动后可切页，贴片不会推走导航', async ({ page }) => {
  await page.goto('/calculator')
  const nav = page.getByRole('navigation', { name: '主导航' })
  const items = nav.getByRole('link')
  await expect(items).toHaveText(['计算器', '概览', '记录', '预测', '攻略'])
  await page.evaluate(() => {
    const badge = document.createElement('iframe')
    badge.id = 'nl-badge-frame'
    badge.style.cssText = 'position:fixed;bottom:0;right:0;width:116px;height:56px'
    document.body.append(badge)
    document.querySelector('main')!.style.minHeight = '250vh'
    window.scrollTo(0, 500)
  })
  const boxes = await items.evaluateAll((links) =>
    links.map((a) => {
      const { top, left, right, bottom, height } = a.getBoundingClientRect()
      return { top, left, right, bottom, height }
    }),
  )
  for (const box of boxes) {
    expect(box.top).toBeGreaterThanOrEqual(0)
    expect(box.top).toBe(boxes[0].top)
    expect(box.height).toBeGreaterThanOrEqual(44)
    expect(box.bottom).toBeLessThanOrEqual(115)
    expect(box.left).toBeGreaterThanOrEqual(0)
    expect(box.right).toBeLessThanOrEqual(page.viewportSize()!.width)
  }
  await link(page, '预测').click()
  await expect(nav.locator('[aria-current="page"]')).toHaveText('预测')
  await expect(page.getByRole('main')).toBeInViewport()
  await link(page, '设置').click()
  await expect(nav.locator('[aria-current="page"]')).toHaveCount(0)
  await noOverflow(page)
})

test('精简入口可离线使用，完整历史只在需要时列出，默认取样不受查看参数影响', async ({
  page,
  context,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-11T12:06:00+08:00'))
  await ready(page)
  await context.setOffline(true)
  await link(page, '计算器').click()
  await expect(field(page, '观测等级')).toBeInViewport({ ratio: 1 })
  await expect(button(page, '保存本次记录')).toBeInViewport({ ratio: 1 })
  await expect(field(page, '经验原值')).toBeVisible()
  await importText(
    page,
    '2026.12.10\n23:00 1\n23:10 200\n2026.12.11\n00:00 1000000\n06:00 1100000\n12:00 1200000\n12:05 1300000',
  )
  await expect(region(page, '本地历史')).toHaveCount(0)
  await link(page, '记录').click()
  const rows = region(page, '本地历史').getByRole('article')
  await expect(rows).toHaveCount(5)
  await link(page, '全部历史').click()
  await expect(rows).toHaveCount(6)
  await link(page, '转生与购买').click()
  await expect(region(page, '本地历史')).toHaveCount(0)
  await link(page, '概览').click()
  await expect(
    page.getByRole('heading', { name: '24 小时后预测' }).locator('..').locator('strong'),
  ).toBeInViewport({ ratio: 1 })
  await expect(region(page, '本轮成长')).toHaveCount(0)
  await link(page, '本轮详情').click()
  await expect(region(page, '本轮成长')).toBeVisible()
  await page.reload()
  await expect(region(page, '本轮成长')).toBeVisible()
  await link(page, '预测').click()
  await expect(
    page.getByRole('navigation', { name: '预测与规划' }).getByRole('link'),
  ).toHaveText(['本轮预测', '五维达标', '日程规划', '多轮推演'])
  const kind = page.getByRole('combobox', { name: '预测类型', exact: true })
  await kind.selectOption('time')
  const output = region(page, '历史预测结果')
  await expect(output).toContainText('预计 ')
  const initial = await region(page, '预测结果').innerText()
  await link(page, '应用自定义取样').click()
  await expect(kind).toHaveValue('time')
  await expect(output).toContainText('已启用自定义取样')
  await link(page, '恢复默认估算').click()
  await expect(kind).toHaveValue('time')
  await expect(region(page, '预测结果')).toHaveText(initial, { useInnerText: true })
  await noOverflow(page)
})

test('概览不嵌套小卡，时段和目标在窄屏仍可直接操作', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-10T12:00:00+08:00'))
  await importText(page, '2026.12.10\n01:00 1\n08:00 19000000\n10:00 20000000')
  await link(page, '计算器').click()
  await field(page, '目标等级').fill('21423862')
  await field(page, '目标等级').blur()
  await link(page, '概览').click()
  const panel = region(page, '增长效率与目标预测')
  await expect(panel).toContainText('21,423,862 级')
  const top = panel.getByRole('heading', { name: '当前预测' }).locator('..')
  const tomorrow = panel.getByRole('heading', { name: '24 小时后预测' }).locator('..')
  for (const width of [320, 390, 960]) {
    await page.setViewportSize({ width, height: 800 })
    await expect(panel.locator('.card-cap')).toHaveCSS('background-image', 'none')
    for (const node of [top, tomorrow]) {
      expect(await node.evaluate((el) => parseFloat(getComputedStyle(el).borderRadius))).toBe(0)
    }
    const result = await tomorrow.locator('strong').boundingBox()
    expect(result!.y + result!.height).toBeLessThan(800)
    expect(Math.abs(result!.y - (await top.locator('strong').boundingBox())!.y)).toBeLessThan(2)
    const adjust = panel.getByRole('link', { name: '调整计算器目标' })
    expect((await adjust.boundingBox())!.height).toBeGreaterThanOrEqual(40)
    await noOverflow(page)
  }
})
