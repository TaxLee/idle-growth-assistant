import { expect, test } from '@playwright/test'

const routes = [
  { label: '记录', path: '/records' },
  { label: '预测', path: '/forecast' },
  { label: '计算器', path: '/calculator' },
  { label: '攻略', path: '/guides' },
  { label: '概览', path: '/overview' },
]

test('五个主页面和顶栏设置均可进入，内容适配视口', async ({
  page,
}, testInfo) => {
  await page.goto('/')
  await expect(page).toHaveURL('/calculator')

  const header = page.getByRole('banner')
  const navigation = page.getByRole('navigation', { name: '主导航' })
  const heading = page.getByRole('heading', { level: 1 })
  const settings = header.getByRole('link', { name: '设置' })

  await expect(
    header.getByRole('link', { name: '无限升级·成长助手' }),
  ).toBeInViewport()
  await expect(settings).toBeInViewport()
  await expect(navigation.getByRole('link')).toHaveCount(5)
  await expect(heading).toHaveText('神力属性计算器')
  await page.screenshot({ path: testInfo.outputPath('calculator.png') })

  for (const { label, path } of routes) {
    const link = navigation.getByRole('link', { name: label })
    await expect(link).toBeInViewport()
    const box = await link.boundingBox()
    expect(box?.width).toBeGreaterThanOrEqual(44)
    expect(box?.height).toBeGreaterThanOrEqual(44)
    await link.click()
    await expect(page).toHaveURL(path)
    await expect(heading).toHaveText(
      path === '/overview'
        ? '成长概览'
        : path === '/calculator'
          ? '神力属性计算器'
          : label,
    )
    await expect(heading).toBeInViewport()
    await expect(link).toHaveAttribute('aria-current', 'page')
    const { clientWidth, scrollWidth } = await page.evaluate(() => ({
      clientWidth: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
    }))
    expect(clientWidth).toBe(page.viewportSize()?.width)
    expect(scrollWidth).toBe(clientWidth)
  }

  await settings.click()
  await expect(page).toHaveURL('/settings')
  await expect(heading).toHaveText('设置')
  await expect(settings).toHaveAttribute('aria-current', 'page')
  await expect(navigation.locator('[aria-current="page"]')).toHaveCount(0)
})

test('未知路径提供返回首页入口', async ({ page }) => {
  await page.goto('/missing-page')
  await expect(
    page.getByRole('heading', { name: '找不到这个页面' }),
  ).toBeVisible()

  await page.getByRole('link', { name: '返回首页' }).click()
  await expect(page).toHaveURL('/calculator')
  await expect(
    page.getByRole('heading', { name: '神力属性计算器' }),
  ).toBeVisible()
})

test('键盘可以跳过顶栏并切换主导航', async ({ page, browserName }) => {
  const next =
    browserName === 'webkit' && process.platform === 'darwin'
      ? 'Alt+Tab'
      : 'Tab'
  await page.goto('/overview')

  await expect(page.getByRole('link', { name: '添加首条记录' })).toBeVisible()
  const skipLink = page.getByRole('link', { name: '跳到主要内容' })
  await page.keyboard.press(next)
  await expect(skipLink).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('main')).toBeFocused()

  await page.keyboard.press(next)
  await expect(page.getByRole('link', { name: '添加首条记录' })).toBeFocused()
  await page.keyboard.press(next)
  await expect(page.getByRole('link', { name: '皮肤设置' })).toBeFocused()
  await page.keyboard.press(next)
  await expect(
    page.getByRole('link', { name: '导入历史 TXT / CSV' }),
  ).toBeFocused()
  await page.keyboard.press(next)
  await expect(page.getByRole('link', { name: '了解计算规则' })).toBeFocused()
  const overviewLink = page.getByRole('link', { name: '概览', exact: true })
  for (
    let step = 0;
    step < 30 &&
    !(await overviewLink.evaluate((el) => el === document.activeElement));
    step++
  )
    await page.keyboard.press(next)
  await expect(
    page.getByRole('link', { name: '概览', exact: true }),
  ).toBeFocused()
  await page.keyboard.press(next)
  await expect(
    page.getByRole('link', { name: '记录', exact: true }),
  ).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL('/records')
  await expect(page.getByRole('main')).toBeFocused()
  await page.keyboard.press(next)
  await expect(page.getByRole('link', { name: '快捷录入' })).toBeFocused()
})

test('晨雾渐彩贯穿全部页面和计算器视图', async ({ page }, testInfo) => {
  const views = [
    ['/overview', '.mist-level'],
    ['/records', '#entry'],
    ['/forecast', '[aria-labelledby="history-forecast-title"]'],
    ['/forecast?view=workbook', '[aria-labelledby="observation-title"]'],
    ['/guides', '[aria-label="检索攻略"]'],
    ['/settings', '[aria-labelledby="backup-title"]'],
    ['/missing-page', '[aria-labelledby="page-title"]'],
  ] as const
  for (const [url, selector] of views) {
    await page.goto(url)
    await expect(page.locator('html')).toHaveCSS('color-scheme', 'light')
    await expect(page.locator('body')).toHaveCSS(
      'background-color',
      'rgb(239, 243, 250)',
    )
    const surface = page.locator(selector)
    await expect(surface).toBeVisible()
    await expect(surface).toHaveCSS('background-image', /gradient/)
    await expect(page.getByRole('heading', { level: 1 })).toHaveCSS(
      'color',
      'rgb(21, 29, 45)',
    )
    await page.screenshot({
      path: testInfo.outputPath(url.slice(1).replace('?view=', '-') + '.png'),
    })
  }
})

test('手机出现托管贴片后五个导航入口仍可点击', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 })
  await page.goto('/overview')
  const navigation = page.getByRole('navigation', { name: '主导航' })
  const normal = await navigation.boundingBox()
  await page.evaluate(() => {
    const badge = document.createElement('iframe')
    badge.id = 'nl-badge-frame'
    badge.title = 'Powered by Netlify'
    badge.style.cssText =
      'position:fixed;right:14px;bottom:14px;width:184px;height:45px;z-index:2147483647'
    document.body.append(badge)
  })
  const badge = page.locator('#nl-badge-frame')
  const bounds = await badge.boundingBox()
  const raised = await navigation.boundingBox()
  expect(raised!.y + raised!.height).toBeLessThanOrEqual(bounds!.y)
  for (const { label, path } of routes) {
    await navigation.getByRole('link', { name: label }).click()
    await expect(page).toHaveURL(path)
  }
  await badge.evaluate((frame) => frame.remove())
  expect((await navigation.boundingBox())?.y).toBe(normal?.y)
})
