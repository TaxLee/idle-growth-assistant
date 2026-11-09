import { expect, test } from '@playwright/test'

const routes = [
  { label: '记录', path: '/records' },
  { label: '预测', path: '/forecast' },
  { label: '攻略', path: '/guides' },
  { label: '概览', path: '/overview' },
]

test('底部四页和顶栏设置均可进入，内容适配视口', async ({ page }, testInfo) => {
  await page.goto('/')
  await expect(page).toHaveURL('/overview')

  const header = page.getByRole('banner')
  const navigation = page.getByRole('navigation', { name: '主导航' })
  const heading = page.getByRole('heading', { level: 1 })
  const settings = header.getByRole('link', { name: '设置' })

  await expect(
    header.getByRole('link', { name: '无限升级·成长助手' }),
  ).toBeInViewport()
  await expect(settings).toBeInViewport()
  await expect(navigation.getByRole('link')).toHaveCount(4)
  await expect(heading).toHaveText('概览')
  await page.screenshot({ path: testInfo.outputPath('overview.png') })

  for (const { label, path } of routes) {
    const link = navigation.getByRole('link', { name: label })
    await expect(link).toBeInViewport()
    const box = await link.boundingBox()
    expect(box?.width).toBeGreaterThanOrEqual(44)
    expect(box?.height).toBeGreaterThanOrEqual(44)
    await link.click()
    await expect(page).toHaveURL(path)
    await expect(heading).toHaveText(label)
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
  await expect(page).toHaveURL('/overview')
  await expect(page.getByRole('heading', { name: '概览' })).toBeVisible()
})

test('键盘可以跳过顶栏并切换主导航', async ({ page }) => {
  await page.goto('/overview')

  const skipLink = page.getByRole('link', { name: '跳到主要内容' })
  await page.keyboard.press('Tab')
  await expect(skipLink).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('main')).toBeFocused()

  await page.keyboard.press('Tab')
  await expect(
    page.getByRole('link', { name: '概览', exact: true }),
  ).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(
    page.getByRole('link', { name: '记录', exact: true }),
  ).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL('/records')
  await expect(page.getByRole('heading', { name: '记录' })).toBeVisible()
})
