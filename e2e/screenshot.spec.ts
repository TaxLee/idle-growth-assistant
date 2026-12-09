import { expect, test } from '@playwright/test'
import { readdirSync } from 'node:fs'
const samples = [
  ['271D', '937519'],
  ['3927', '238845'],
  ['4E08', '1975014'],
  ['C7C4', '27953'],
  ['CA5B', '330'],
  ['DDD3', '278856'],
  ['IMG_5704', '13282894'],
] as const
test('离线识别实机截图，取消与确认分别处理', async ({ page, context }) => {
  test.setTimeout(120000)
  await page.goto('/records')
  await expect
    .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller))
    .toBe(true)
  await context.setOffline(true)
  for (const [prefix, level] of samples) {
    const filename = readdirSync('docs/gameInfo/ocrCase').find((p) =>
      p.startsWith(prefix),
    )!
    await page
      .getByLabel('选择游戏截图')
      .setInputFiles('docs/gameInfo/ocrCase/' + filename)
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    expect(
      await dialog.getByLabel('角色等级').inputValue(),
      prefix + ' ' + (await dialog.locator('pre').textContent()),
    ).toBe(level)
    if (prefix === 'IMG_5704') {
      const settings = await context.newPage()
      await settings.goto('/settings')
      await settings.getByLabel('默认历史与显示时区').selectOption('Asia/Tokyo')
      await settings.getByRole('button', { name: '保存默认时区' }).click()
      await expect(settings.getByText('已保存默认时区。')).toBeVisible()
      await settings.close()
      await expect(dialog.getByLabel('记录时间（Asia/Shanghai）')).toBeVisible()
      await expect(dialog.getByLabel('记录时间')).toHaveValue(
        '2026-12-08T22:44:51',
      )
      await expect(dialog.getByLabel('每分钟经验收益')).toHaveValue('62.54CC')
      await dialog.getByLabel('角色等级').fill('1328295')
      await dialog.getByRole('button', { name: '确认录入' }).click()
      await expect(page.getByText('截图等级已保存：1328295 级。')).toBeVisible()
    } else await dialog.getByRole('button', { name: '取消' }).click()
  }
  await page.reload()
  await expect(page.getByRole('region', { name: '本地历史' })).toContainText(
    '1 条等级记录',
  )
  await expect(
    page.getByRole('article', { name: '等级记录 1,328,295 级' }),
  ).toContainText('23:44:51')
})
