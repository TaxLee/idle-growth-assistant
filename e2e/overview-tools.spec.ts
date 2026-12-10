import { mergeLegacyRealm } from './legacyRealm.js'
import { expect, test, type Page } from '@playwright/test'

async function restoreRealm(page: Page, realmName: string) {
  await mergeLegacyRealm(page, realmName, '2026-12-01T10:00')
  await page.goto('/overview')
}

test('空库教程、作者署名与旧档秘境展示', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-08T18:00:00+08:00'))
  await page.goto('/overview')
  await expect(page.getByRole('banner')).toContainText(
    '碎金 · 独立开发 · ID 642242',
  )
  const tutorial = page.getByRole('region', { name: '第一次用成长助手' })
  await expect(tutorial).toBeVisible()
  const emptyIcon = page.locator('.realm-card img')
  await expect(emptyIcon).toHaveAttribute('src', /unselected-/)
  await expect
    .poll(() =>
      emptyIcon.evaluate((el) => (el as HTMLImageElement).naturalWidth),
    )
    .toBe(256)
  await tutorial.getByRole('button', { name: '收起入门提示' }).click()
  await page.reload()
  await expect(page.locator('.realm-card')).toBeVisible()
  await expect(tutorial).toHaveCount(0)
  await expect(page.getByRole('link', { name: '选择秘境' })).toHaveCount(0)
  await restoreRealm(page, '遗忘次元 · 异能 II')
  await expect(page).toHaveURL('/overview')
  await expect(page.locator('.realm-card')).toContainText('异能 II')
  await expect(page.locator('.realm-card img')).toHaveAttribute(
    'src',
    /forgotten-2/,
  )
})

test('图内直接吸附实测与逐小时读数，支持指针、触摸及方向键', async ({
  page,
  isMobile,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-08T18:00:00+08:00'))
  await page.goto('/records')
  await page.getByLabel('历史文本').fill('2026.12.08\n10:00 2\n12:10 4')
  await page.getByRole('button', { name: '预览导入' }).click()
  await page.getByRole('button', { name: '确认导入' }).click()
  await expect(page.getByText('导入完成', { exact: false })).toBeVisible()
  await page.goto('/overview')
  const chart = page.getByRole('region', { name: '理论神力曲线' })
  const plot = chart.getByRole('group', { name: /理论神力绘图区/ })
  const tip = plot.locator('..').locator('output')
  const marker = chart.locator('.chart-cursor-point').first()
  const checkbox = chart.getByRole('checkbox')
  await expect(checkbox).not.toBeChecked()
  await plot.focus()
  await plot.press('Home')
  await expect(tip).toContainText('10:00')
  const start = (await marker.boundingBox())!
  await plot.press('ArrowRight')
  await expect(tip).toContainText('12:10')
  const end = (await marker.boundingBox())!
  const box = (await plot.boundingBox())!
  const position = {
    x: start.x + 5 + ((end.x - start.x) * 60) / 130 - box.x,
    y: box.height / 2,
  }
  async function point() {
    await plot.scrollIntoViewIfNeeded()
    if (isMobile) await plot.tap({ position })
    else await plot.hover({ position })
  }
  await point()
  await expect(tip).toContainText('实测')
  await checkbox.check()
  await expect(chart.getByRole('slider')).toHaveCount(0)
  await point()
  await expect(tip).toContainText('11:00')
  await expect(tip).toContainText('段内拟合 · 3 级 · 33 神力')
  if (isMobile) {
    const session = await page.context().newCDPSession(page)
    const rect = (await plot.boundingBox())!
    function finger(minutes: number, y = rect.height * 0.65) {
      return {
        x: rect.x + start.x + 5 - box.x + ((end.x - start.x) * minutes) / 130,
        y: rect.y + y,
        id: 1,
      }
    }
    const scrollY = await page.evaluate(() => window.scrollY)
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [finger(5)],
    })
    try {
      // Establish a horizontal drag even when a valid forecast extends the time axis.
      const first = finger(5)
      await session.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ ...first, x: first.x + 40 }],
      })
      for (const [minutes, time] of [
        [60, '11:00'],
        [120, '12:00'],
        [60, '11:00'],
      ] as const) {
        await session.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [finger(minutes)],
        })
        await expect(tip).toContainText(time)
      }
      // The same finger drifts into the x-axis labels while scrubbing right.
      await session.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [finger(120, rect.height - 2)],
      })
      await expect(tip).toContainText('12:00')
      expect(await page.evaluate(() => window.scrollY)).toBe(scrollY)
    } finally {
      await session.send('Input.dispatchTouchEvent', {
        type: 'touchEnd',
        touchPoints: [],
      })
      await session.detach()
    }
    await expect(tip).toContainText('12:00')
    await point()
  }
  await plot.press('ArrowRight')
  await expect(tip).toContainText('12:00')
  await plot.press('ArrowRight')
  await expect(tip).toContainText('12:10')
  await expect(tip).toContainText('实测')
  await plot.press('Escape')
  await expect(tip).toHaveCount(0)
  await expect(chart).toContainText('2 条等级记录')
  await page.reload()
  await expect(checkbox).toBeChecked()
  await checkbox.uncheck()
  await point()
  await expect(tip).toContainText('实测')
})

test('旧实测模式书签打开统一计算器', async ({ page }) => {
  await page.goto('/calculator?mode=measured')
  await expect(
    page.getByRole('heading', { name: '神力属性计算器' }),
  ).toBeVisible()
  await expect(page.getByText('按实测等级计算')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '识别战斗截图' })).toBeVisible()
})

test('跟随已保存的秘境，跨页面和刷新保留，并可切回默认皮肤', async ({
  page,
}, testInfo) => {
  await page.clock.setFixedTime(new Date('2026-12-08T18:00:00+08:00'))
  await page.goto('/settings')
  const root = page.locator('html')
  const defaultSkin = page.getByRole('radio', { name: /默认皮肤/ })
  await expect(page.getByRole('radio', { name: /跟随秘境/ })).toBeChecked()
  await expect(root).not.toHaveAttribute('data-realm-skin')
  await page.getByRole('link', { name: '概览', exact: true }).click()
  await restoreRealm(page, '次元II')
  await expect(root).toHaveAttribute('data-realm-skin', 'cascade')
  await page.getByRole('link', { name: '攻略', exact: true }).click()
  await page.reload()
  await expect(root).toHaveAttribute('data-realm-skin', 'cascade')
  await page.getByRole('link', { name: '设置', exact: true }).click()
  await page.getByText('预览九种秘境皮肤', { exact: true }).click()
  const gallery = page.locator('details[open] .skin-gallery')
  await expect(gallery.locator('img')).toHaveCount(9)
  await gallery.evaluate(async (element) => {
    await Promise.all(
      [...element.querySelectorAll('img')].map((image) => image.decode()),
    )
  })
  await gallery.screenshot({ path: testInfo.outputPath('realm-skins.png') })
  await defaultSkin.check()
  await expect(root).not.toHaveAttribute('data-realm-skin')
  await page.reload()
  await expect(defaultSkin).toBeChecked()
})

test('阶段全景可预览，默认与阶段交叉淡入，减少动态效果时立即切换', async ({
  page,
}, testInfo) => {
  await page.clock.setFixedTime(new Date('2026-12-08T18:00:00+08:00'))
  await page.goto('/overview')
  await restoreRealm(page, '遗忘次元 · 虚无 V')
  await expect(page).toHaveURL('/overview')
  await page.getByRole('link', { name: '设置', exact: true }).click()
  await page.getByText('预览遗忘次元十阶皮肤', { exact: true }).click()
  const gallery = page.locator('details[open] .skin-gallery')
  await expect(gallery.locator('img')).toHaveCount(10)
  await gallery.evaluate(async (el) => {
    await Promise.all(
      Array.from(el.querySelectorAll('img'), (img) => img.decode()),
    )
  })
  await gallery.screenshot({
    path: testInfo.outputPath('forgotten-stage-skins.png'),
  })

  const planes = page.locator('.skin-backdrop > span')
  const follow = page.getByRole('radio', { name: /跟随秘境/ })
  const normal = page.getByRole('radio', { name: /默认皮肤/ })
  const intermediate = () =>
    planes.last().evaluate((el) => {
      const opacity = Number(getComputedStyle(el).opacity)
      return opacity > 0 && opacity < 1
    })
  await normal.check()
  await expect(planes).toHaveCount(0)
  await follow.check()
  await expect.poll(intermediate, { intervals: [10] }).toBe(true)
  await expect(planes).toHaveCSS('opacity', '1')
  await normal.check()
  await expect(planes).toHaveCount(2)
  await expect.poll(intermediate, { intervals: [10] }).toBe(true)
  // Reverse the change while the outgoing stage is still visible.
  await follow.check()
  await expect(planes).toHaveCount(1)
  await expect(planes).toHaveCSS('background-image', /void-5/)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await normal.check()
  await expect(planes).toHaveCount(0)
  await follow.check()
  await expect(planes).toHaveCount(1)
  expect(await planes.evaluate((el) => el.getAnimations().length)).toBe(0)
  await page.getByRole('link', { name: '概览', exact: true }).click()
  await expect(page.locator('.realm-card .skin-plane')).toHaveCSS(
    'background-image',
    /void-5/,
  )
  await page.screenshot({ path: testInfo.outputPath('void-v-overview.png') })
})

test('手动选择覆盖全部皮肤，预览可撤销，确认后独立于游戏记录', async ({
  page,
}) => {
  await page.goto('/settings')
  const root = page.locator('html')
  const panel = page.getByRole('region', { name: '界面皮肤' })
  const manual = panel.getByRole('radio', { name: /手动选择/ })
  const confirm = panel.getByRole('button', { name: '确认并固定' })
  await manual.check()
  await expect(panel.locator('.skin-tile:visible')).toHaveCount(19)
  await expect(confirm).toBeDisabled()
  await panel.getByRole('button', { name: '预览次元III', exact: true }).click()
  await expect(root).toHaveAttribute('data-realm-skin', 'crescent')
  await panel.getByRole('button', { name: '取消预览' }).click()
  await expect(root).not.toHaveAttribute('data-realm-skin')
  await expect(panel.getByRole('radio', { name: /跟随秘境/ })).toBeChecked()
  await manual.check()
  await panel.getByRole('button', { name: '预览虚无 II', exact: true }).click()
  await confirm.click()
  await page.reload()
  await expect(root).toHaveAttribute('data-realm-skin', 'void-2')
  await expect(manual).toBeChecked()
  await panel.getByRole('button', { name: '更换固定皮肤' }).click()
  await panel.getByRole('button', { name: '预览次元II', exact: true }).click()
  await expect(root).toHaveAttribute('data-realm-skin', 'cascade')
  await page.getByRole('link', { name: '概览', exact: true }).click()
  await expect(root).toHaveAttribute('data-realm-skin', 'void-2')
  await restoreRealm(page, '次元IV')
  await expect(page.locator('.realm-card')).toContainText('次元IV')
  await expect(root).toHaveAttribute('data-realm-skin', 'void-2')
  await page.getByRole('link', { name: '设置', exact: true }).click()
  await panel.getByRole('radio', { name: /跟随秘境/ }).check()
  await expect(root).toHaveAttribute('data-realm-skin', 'prism')
  await manual.check()
  await panel.getByRole('button', { name: '预览异能 I', exact: true }).click()
  await expect(root).toHaveAttribute('data-realm-skin', 'ability-1')
  await page.reload()
  await expect(root).toHaveAttribute('data-realm-skin', 'prism')
  await expect(panel.getByRole('radio', { name: /跟随秘境/ })).toBeChecked()
})

test('概览的皮肤设置紧邻记录操作，打开后定位到界面皮肤', async ({ page }) => {
  await page.goto('/overview')
  const shortcut = page.getByRole('link', { name: '皮肤设置', exact: true })
  for (const name of ['添加首条记录', '记录等级']) {
    const record = page.getByRole('link', { name, exact: true })
    await expect(record).toBeVisible()
    const first = (await record.boundingBox())!
    const next = (await shortcut.boundingBox())!
    expect(Math.abs(first.y - next.y)).toBeLessThan(2)
    expect(next.x).toBeGreaterThanOrEqual(first.x + first.width)
    await shortcut.click()
    await expect(page).toHaveURL('/settings#skin-heading')
    await expect(page.getByRole('heading', { name: '界面皮肤' })).toBeFocused()
    await page.goBack()
    if (name === '添加首条记录') {
      await record.click()
      await page.getByLabel('等级', { exact: true }).fill('123')
      await page.getByRole('button', { name: '保存等级' }).click()
    }
  }
})

test('概览只用等级开启新轮，跳过转生前等级后不再要求填写到账', async ({
  page,
  context,
}) => {
  await page.goto('/settings')
  await expect(page.getByText(/^离线已就绪/)).toBeVisible()
  await context.setOffline(true)
  await page.goto('/records')
  await page.getByLabel('记录时间', { exact: true }).fill('2026-10-18T12:00')
  await page.getByLabel('等级', { exact: true }).fill('705413')
  await page.getByRole('button', { name: '保存等级' }).click()
  await expect(page.getByText(/已保存 705,413 级/)).toBeVisible()
  await page.goto('/overview')
  await page.getByRole('link', { name: '记录 1 级' }).click()
  await expect(page.getByLabel('等级', { exact: true })).toHaveValue('1')
  await page.getByLabel('记录时间', { exact: true }).fill('2026-10-19T12:00')
  await page.getByRole('button', { name: '保存等级' }).click()
  await page.getByRole('button', { name: '跳过', exact: true }).click()
  await expect(page).toHaveURL('/overview')
  await page.reload()
  await expect(page.getByRole('region', { name: '本轮待办' })).toHaveCount(0)
  await expect(
    page.getByText('历次实际结算合计', { exact: false }),
  ).toHaveCount(0)
  await expect(
    page.getByRole('dialog', { name: '转生前是多少级？' }),
  ).toHaveCount(0)
})

test('概览同轮龄对比在离线窄屏展示差值与两轮等级', async ({
  page,
  context,
}) => {
  await page.goto('/settings')
  await expect(page.getByText(/^离线已就绪/)).toBeVisible()
  await context.setOffline(true)
  await page.goto('/records')
  await page
    .getByLabel('历史文本')
    .fill('2026.11.03\n08:00 1\n11:00 5\n2026.11.02\n00:00 1\n02:00 2\n04:00 4')
  await page.getByRole('button', { name: '预览导入' }).click()
  await page.getByRole('button', { name: '确认导入' }).click()
  await expect(page.getByText('导入完成', { exact: false })).toBeVisible()
  await page.getByRole('link', { name: '概览', exact: true }).click()
  const card = page.getByRole('region', { name: '与上轮同一时刻比' })
  await expect(card).toContainText('转生后 3 小时')
  await expect(card).toContainText('比上轮高约 2 级')
  await expect(card.locator('dt')).toHaveText(['本轮', '上轮（估算）'])
  await expect(card.locator('dd')).toHaveText(['5 级', '3 级'])
  await expect(card.getByText('查看对照记录')).toHaveCount(0)
  expect(await card.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  )
  await page.reload()
  await expect(card).toContainText('比上轮高约 2 级')
})
