import { test as base, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
export { expect }
export const test = base.extend<{ failures: string[] }>({
  failures: [
    async ({ page }, use) => {
      const errors: string[] = []
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('console', (msg) => {
        if (
          msg.type() === 'error' &&
          /content security policy|uncaught|exceeded|Minified React error/i.test(msg.text())
        )
          errors.push(msg.text())
      })
      const hosts = new Set<string>()
      page.context().on('request', (r) => {
        const url = new URL(r.url())
        if (/^https?:/.test(url.protocol)) hosts.add(url.host)
      })
      await use(errors)
      expect(errors).toEqual([])
      expect([...hosts].filter((host) => !/^127\.0\.0\.1:\d+$/.test(host))).toEqual([])
    },
    { auto: true },
  ],
})
export const history = readFileSync(
  join(process.cwd(), 'fixtures', 'level_history_2026.txt'),
  'utf8',
)
export const field = (p: Page, label: string) =>
  ['当前档位', '恢复方式', '经验单位', '规划范围'].includes(label)
    ? p.getByRole('combobox', { name: label, exact: true })
    : label === '历史文本'
      ? p.getByRole('textbox', { name: label, exact: true })
      : p.getByLabel(label, { exact: true })
export const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
export const link = (p: Page, name: string) => p.getByRole('link', { name, exact: true })
export const region = (p: Page, name: string) => p.getByRole('region', { name, exact: true })
export const at = (time: string) => '2026-12-10T' + time
export async function record(page: Page, level: string, time: string) {
  await field(page, '观测等级').fill(level)
  await field(page, '观测时间（北京时间）').fill(time)
  await button(page, '保存本次记录').click()
  await expect(page.getByText('本次实测已保存。', { exact: true })).toBeVisible()
}
export async function backup(page: Page) {
  const download = page.waitForEvent('download')
  await button(page, '导出 JSON 备份').click()
  const file = await (await download).path()
  await expect(button(page, '导出 JSON 备份')).toBeEnabled()
  return JSON.parse(readFileSync(file, 'utf8')) as import('../src/domain/model').Journal & {
    schemaVersion: number
  }
}
export async function selectSlot(page: Page, slot: '1' | '2' | '3') {
  await field(page, '当前档位').selectOption(slot)
  await expect(page.locator('.account')).toContainText('档位 ' + slot)
  await expect(field(page, '当前档位')).toHaveValue(slot)
}
export async function restore(
  page: Page,
  data: unknown,
  mode: 'merge' | 'empty',
  added: number,
) {
  await field(page, '恢复方式').selectOption(mode)
  await field(page, '选择备份文件').setInputFiles({
    name: '成长备份.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(data)),
  })
  await expect(region(page, '恢复预览')).toContainText('新增 ' + added + ' 条')
  await button(page, '确认恢复').click()
  await expect(region(page, '恢复预览')).toHaveCount(0)
  await expect(page.locator('.toast[role=status]')).toContainText(
    '恢复完成。新增 ' + added + ' 条记录与事件。',
  )
}
export async function ready(page: Page, ocr = false) {
  await page.goto('/settings')
  await expect(region(page, '安装与离线')).toContainText('离线已就绪', { timeout: 15000 })
  if (ocr)
    await expect(region(page, '安装与离线')).toContainText('截图识别可离线使用', {
      timeout: 25000,
    })
}
export async function noOverflow(page: Page) {
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth))
    .toBeLessThanOrEqual(1)
}
export async function importText(page: Page, value = history) {
  await page.goto('/records#import')
  await field(page, '历史文本').fill(value)
  await button(page, '预览导入').click()
  await expect(button(page, '确认导入')).toBeVisible()
  const confirmation = page.getByLabel('已核对提醒，仍要导入')
  if (await confirmation.count()) await confirmation.check()
  await button(page, '确认导入').click()
  await expect(page.getByRole('link', { name: '查看概览' })).toBeVisible()
}
