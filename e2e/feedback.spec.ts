import { expect, test } from '@playwright/test'

test('离线设置页根据反馈类型和原文生成邮件草稿', async ({ page, context }) => {
  await page.goto('/')
  await expect
    .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller))
    .toBe(true)
  await context.setOffline(true)
  const response = await page.goto('/settings')
  expect(response?.fromServiceWorker()).toBe(true)

  const panel = page.getByRole('region', { name: '问题反馈与改进建议' })
  const link = panel.getByRole('link', { name: '打开邮件草稿' })
  const version = page.getByText(/^当前版本 /)
  await expect(version).toHaveText(/^当前版本 \d{4}-\d{2}-\d{2}\.\d+$/)
  const release = (await version.innerText()).split(' ')[1]
  await expect(page.getByText('尚未确认是否有更新。')).toHaveCount(0)
  await page.getByRole('button', { name: '检查更新' }).click()
  await expect(page.getByText(/当前离线，请联网后检查更新/)).toBeVisible()
  await expect(page.getByRole('heading', { name: '关于' })).toBeVisible()
  const message = '记录页 A+B & C#1？\n希望保留 100% 的内容。'
  await panel.getByLabel('反馈内容').fill(message)
  for (const kind of ['Bug 反馈', '改进建议']) {
    await panel.getByLabel('反馈类型').selectOption({ label: kind })
    const draft = new URL((await link.getAttribute('href'))!)
    expect(draft.protocol).toBe('mailto:')
    expect(draft.pathname).toBe('shuijinli@outlook.com')
    expect(draft.searchParams.get('subject')).toContain(kind)
    expect(draft.searchParams.get('subject')).toContain(release)
    expect(draft.searchParams.get('body')?.replaceAll('\r\n', '\n')).toBe(
      message,
    )
  }
})

test('复制 QQ 成功后提示，权限被拒时仍能手动复制号码', async ({ page }) => {
  await page.goto('/settings')
  const panel = page.getByRole('region', { name: '问题反馈与改进建议' })
  const copy = panel.getByRole('button', { name: '复制 QQ 号' })
  await page.evaluate(() => {
    let first = true
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        async writeText(value: string) {
          if (!first) throw new DOMException('Denied', 'NotAllowedError')
          first = false
          document.documentElement.dataset.copied = value
        },
      },
    })
  })
  await copy.click()
  await expect(page.locator('html')).toHaveAttribute('data-copied', '361875293')
  await expect(panel.getByRole('status')).toContainText('已复制')
  await copy.click()
  await expect(panel.getByRole('status')).toContainText('手动复制')
  await expect(panel.getByText('361875293', { exact: true })).toBeVisible()
})

test('生成备份时间按档位保留，断网刷新可见，恢复文件不会带入时间', async ({
  page,
  context,
}) => {
  await page.goto('/settings')
  await expect
    .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller))
    .toBe(true)
  await context.setOffline(true)
  const panel = page.getByRole('region', { name: '本地备份' })
  const empty = panel.getByText('暂无生成记录')
  await expect(empty).toBeVisible()
  const pending = page.waitForEvent('download')
  await panel.getByRole('button', { name: '导出 JSON 备份' }).click()
  const file = await (await pending).path()
  const stamp = panel.locator('time')
  await expect(stamp).toBeVisible()
  const generated = await stamp.getAttribute('datetime')
  await page.getByLabel('当前档位').selectOption('2')
  await expect(empty).toBeVisible()
  await page.getByLabel('选择备份文件').setInputFiles(file!)
  await page.getByRole('button', { name: '确认恢复' }).click()
  await expect(page.getByText(/恢复完成/)).toBeVisible()
  await expect(empty).toBeVisible()
  await page.getByLabel('当前档位').selectOption('3')
  await expect(empty).toBeVisible()
  await page.getByLabel('当前档位').selectOption('1')
  await page.reload()
  await expect(stamp).toHaveAttribute('datetime', generated!)
  await page.evaluate(() => {
    URL.createObjectURL = () => {
      throw new Error('模拟生成文件失败')
    }
  })
  await panel.getByRole('button', { name: '导出 JSON 备份' }).click()
  await expect(page.getByText('模拟生成文件失败')).toBeVisible()
  await expect(stamp).toHaveAttribute('datetime', generated!)
  await page.getByRole('button', { name: '重置当前档' }).click()
  await page.getByRole('button', { name: '确认重置档位 1' }).click()
  await page.getByRole('link', { name: '设置', exact: true }).click()
  await expect(empty).toBeVisible()
})
