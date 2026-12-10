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
  const ocrCache = () =>
    page.evaluate(async () => {
      const name = (await caches.keys()).find((key) =>
        key.startsWith('idle-growth-assistant:ocr:'),
      )
      return name ? (await (await caches.open(name)).keys()).length : 0
    })
  expect(await ocrCache()).toBe(0)
  const first = readdirSync('docs/gameInfo/ocrCase').find((name) =>
    name.startsWith(samples[0][0]),
  )!
  await page
    .getByLabel('选择游戏截图')
    .setInputFiles('docs/gameInfo/ocrCase/' + first)
  await expect(page.getByRole('alert')).toContainText('请联网后重新选择截图')
  await context.setOffline(false)
  for (const [prefix, level] of samples) {
    const filename = readdirSync('docs/gameInfo/ocrCase').find((p) =>
      p.startsWith(prefix),
    )!
    await page
      .getByLabel('选择游戏截图')
      .setInputFiles('docs/gameInfo/ocrCase/' + filename)
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    if (prefix === samples[0][0]) {
      expect(await ocrCache()).toBe(3)
      await context.setOffline(true)
    }
    await expect(dialog.getByLabel('角色等级'), prefix).toHaveValue(level)
    await expect(dialog.getByText(/时间来源|查看识别原文/)).toHaveCount(0)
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
      await expect(dialog.getByLabel('每分钟经验收益')).toHaveCount(0)
      await dialog.getByLabel('角色等级').fill('1328295')
      await dialog.getByRole('button', { name: '确认录入' }).click()
      await expect(page.getByText('截图等级已保存：1328295 级。')).toBeVisible()
    } else if (prefix === 'DDD3') {
      const confirmOne = async () => {
        await dialog.getByLabel('角色等级').fill('1')
        await dialog.getByLabel('记录时间').fill('2026-08-08T00:00')
        await dialog.getByRole('button', { name: '确认录入' }).click()
      }
      await confirmOne()
      await page.getByRole('button', { name: '跳过', exact: true }).click()
      await page
        .getByLabel('选择游戏截图')
        .setInputFiles('docs/gameInfo/ocrCase/' + filename)
      await confirmOne()
      await expect(page.getByText('这张截图的等级已经保存。')).toBeVisible()
      await expect(page.getByRole('dialog')).toHaveCount(0)
    } else await dialog.getByRole('button', { name: '取消' }).click()
  }
  await page.reload()
  await expect(page.getByRole('region', { name: '本地历史' })).toContainText(
    '2 条等级记录 · 共 1 轮',
  )
  await expect(
    page.getByRole('article', { name: '等级记录 1,328,295 级' }),
  ).toContainText('23:44:51')
})
