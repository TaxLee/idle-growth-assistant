import { expect, test } from '@playwright/test'

test('空库教程、作者署名与卡片选秘境', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-08T18:00:00+08:00'))
  await page.goto('/')
  await expect(page.getByRole('banner')).toContainText(
    '碎金 · 独立开发 · ID 642242',
  )
  const tutorial = page.getByRole('region', { name: '第一次使用？从这里开始' })
  await expect(tutorial).toBeVisible()
  const emptyIcon = page.locator('.realm-card img')
  await expect(emptyIcon).toHaveAttribute('src', /unselected-/)
  await expect
    .poll(() =>
      emptyIcon.evaluate((el) => (el as HTMLImageElement).naturalWidth),
    )
    .toBe(256)
  await tutorial.getByRole('button', { name: '知道了' }).click()
  await page.reload()
  await expect(page.locator('.realm-card')).toBeVisible()
  await expect(tutorial).toHaveCount(0)
  await page
    .locator('.realm-card')
    .getByRole('link', { name: '选择秘境' })
    .click()
  await page.getByLabel('秘境名').selectOption('遗忘次元')
  await page.getByLabel('遗忘次元阶段').selectOption('异能 II')
  await page.getByRole('button', { name: '保存事件' }).click()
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

test('实测收益从 1 级起通用并恢复本机输入', async ({ page }) => {
  await page.goto('/calculator')
  await page.getByRole('link', { name: '按实测等级计算' }).click()
  await page.getByLabel('本次实测等级').fill('2')
  await page.getByLabel('目标等级（可选）').fill('3')
  await page.getByLabel('上次实测等级（可选）').fill('1')
  await page.getByLabel('两次实测间隔（分钟）').fill('30')
  await expect(page.getByText('82 分钟', { exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByText('82 分钟', { exact: true })).toBeVisible()
  await page.getByLabel('上次实测等级（可选）').fill('2')
  await expect(page.getByText('本段没有增长，无法估时')).toBeVisible()
})

test('跟随已保存的秘境，跨页面和刷新保留，并可切回默认皮肤', async ({
  page,
}, testInfo) => {
  await page.clock.setFixedTime(new Date('2026-12-08T18:00:00+08:00'))
  await page.goto('/settings')
  const root = page.locator('html')
  const defaultSkin = page.getByRole('radio', { name: /默认皮肤/ })
  await expect(defaultSkin).toBeChecked()
  await page.getByRole('radio', { name: /跟随秘境/ }).check()
  await expect(root).not.toHaveAttribute('data-realm-skin')
  await page.getByRole('link', { name: '概览', exact: true }).click()
  await page.getByRole('link', { name: '选择秘境', exact: true }).click()
  await page.getByLabel('秘境名').selectOption('次元II')
  await page.getByRole('button', { name: '保存事件' }).click()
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
  await page.getByRole('link', { name: '选择秘境', exact: true }).click()
  await page.getByLabel('秘境名').selectOption('遗忘次元')
  await page.getByLabel('遗忘次元阶段').selectOption('虚无 V')
  await page.getByRole('button', { name: '保存事件' }).click()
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
  await expect(panel.getByRole('radio', { name: /默认皮肤/ })).toBeChecked()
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
  await page.getByRole('link', { name: '选择秘境', exact: true }).click()
  await page.getByLabel('秘境名').selectOption('次元IV')
  await page.getByRole('button', { name: '保存事件' }).click()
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
