import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import type { Page } from '@playwright/test'
import {
  test,
  expect,
  field,
  button,
  history,
  restore,
  backup,
  ready,
  noOverflow,
  link,
  importText,
} from './tools'
import { blank } from '../src/domain/model'
import { parseText } from '../src/domain/text'
import { confirmedRealm } from '../src/domain/timeline'
import type { ValidationReport } from '../src/domain/validation/types'

async function download(page: Page, label: string) {
  const task = page.waitForEvent('download')
  await button(page, label).click()
  return readFileSync(await (await task).path(), 'utf8')
}

test('导入预览、取消与原始 TXT，完整备份和旧版副本分别可复查', async ({ page, context }) => {
  await ready(page)
  await context.setOffline(true)
  await page.goto('/records#import')
  await page.getByRole('textbox', { name: '历史文本', exact: true }).fill(history)
  await button(page, '预览导入').click()
  await expect(button(page, '确认导入')).toBeVisible()
  await button(page, '返回修改').click()
  await expect(page.getByRole('textbox', { name: '历史文本', exact: true })).toHaveValue(
    history.replaceAll('\r\n', '\n'),
  )
  await expect(page.locator('.account')).toContainText('0 条记录')
  await button(page, '清空文本').click()
  await importText(page)
  await link(page, '设置').click()
  const file = await backup(page)
  expect(file.observations).toHaveLength(341)
  expect(file.sources).toHaveLength(1)
  expect(file.sources[0].rawText).toBe(history.replaceAll('\r\n', '\n'))
  expect(file.observations.at(-1)?.level).toBe('14281142')
  await page.getByText('旧版兼容与诊断', { exact: true }).click()
  const compat = JSON.parse(await download(page, '导出旧版兼容 JSON（v14）'))
  expect(compat.schemaVersion).toBe(14)
  expect(compat.observations).toEqual(file.observations)
  expect(compat.sources).toEqual(file.sources)
  expect(compat).not.toHaveProperty('entries')
  expect(compat).not.toHaveProperty('drafts')
  await noOverflow(page)
})

test('CSV 选择保留字节对应的原文、引号、物理行和大整数，错误文件不悄悄写入', async ({
  page,
}) => {
  await page.goto('/records#import')
  const choose = async (raw: string) => {
    await field(page, '选择历史文件').setInputFiles({
      name: '实测.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(raw),
    })
    await expect(page.getByRole('textbox', { name: '历史文本', exact: true })).toHaveValue(
      raw.replaceAll('\r\n', '\n'),
    )
    await button(page, '预览导入').click()
  }
  await choose('note,level,timestamp\r\n坏,0,not-a-date')
  await expect(button(page, '确认导入')).toHaveCount(0)
  await expect(page.locator('.account')).toContainText('0 条记录')
  await button(page, '返回修改').click()
  await button(page, '清空文本').click()
  const good =
    'note,level,timestamp\r\n"空格, \r\n""保留""","9,007,199,254,740,993级",2026-09-18T03:10:09Z'
  await choose(good)
  await button(page, '确认导入').click()
  await expect(link(page, '查看概览')).toBeVisible()
  await link(page, '设置').click()
  const file = await backup(page)
  expect(file.observations).toHaveLength(1)
  expect(file.observations[0]).toMatchObject({
    source: 'csv_import',
    sourceLine: 2,
    level: '9007199254740993',
    note: '空格, \r\n"保留"',
  })
  expect(file.sources[0].rawText).toBe(good)
})

test('历史回放的 5,115 个预测、证据与误差和独立参考逐字相符', async ({ page, context }) => {
  const cutoff = Date.parse('2026-12-10T10:22:00+08:00')
  await page.clock.setFixedTime(new Date(cutoff))
  const { rows, source } = await parseText(history, 'txt', 'Asia/Shanghai')
  const archive = {
    ...blank(),
    schemaVersion: 14,
    observations: rows,
    events: [confirmedRealm()],
    sources: [source],
    drafts: undefined,
    entries: undefined,
  }
  await ready(page)
  await context.setOffline(true)
  await restore(page, archive, 'empty', 342)
  await button(page, '预测验证').click()
  await page.getByRole('combobox', { name: '验证方式' }).selectOption('1')
  await expect(button(page, '导出 JSON 报告')).toBeEnabled({ timeout: 15000 })
  const report: ValidationReport = JSON.parse(await download(page, '导出 JSON 报告'))
  expect(report.origins).toHaveLength(341)
  expect(report.origins.at(-1)).toMatchObject({ round: 17, at: cutoff, level: '14281142' })
  expect(report.summary.all[1]).toMatchObject({
    total: 1023,
    outputs: 1005,
    count: 473,
    early: 29,
    late: 444,
  })
  expect(report.summary.all[1].maeMs).toBeCloseTo(37627107.773784354, 5)
  const csv = await download(page, '导出 CSV 报告')
  expect(createHash('sha256').update(csv).digest('hex')).toBe(
    '72fc23020bb56ab3360a28a194a6785845fd3288bef347155308ef5331ab68c2',
  )
  await noOverflow(page)
  expect((await backup(page)).entries).toEqual([])
})

test('保留不同引擎的旧预测末位差，拒绝被改动的权重并提示兼容范围', async ({
  page,
  context,
}) => {
  const original = JSON.parse(
    gunzipSync(readFileSync('fixtures/legacy-weight-v14.json.gz')).toString('utf8'),
  )
  expect(original.validationRuns[7].weights.M3).toBe(0.5828040341147676)
  const altered = structuredClone(original)
  altered.validationRuns[7].weights.M3 += 0.00001
  await ready(page)
  await context.setOffline(true)
  await field(page, '选择备份文件').setInputFiles({
    name: '不符.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(altered)),
  })
  await expect(page.getByRole('region', { name: '本地备份' }).getByRole('alert')).toContainText(
    /预测验证|权重/,
  )
  await expect(button(page, '确认恢复')).toHaveCount(0)
  expect((await backup(page)).observations).toEqual([])
  await restore(page, original, 'empty', 8)
  await page.reload()
  await expect(page.locator('.account')).toContainText('8 条记录')
  const complete = await backup(page)
  expect(complete.validationRuns).toEqual(original.validationRuns)
  await page.getByText('旧版兼容与诊断', { exact: true }).click()
  await expect(page.getByText(/原版可能因计算精度差异/)).toBeVisible()
  const compatible = JSON.parse(await download(page, '导出旧版兼容 JSON（v14）'))
  expect(compatible.validationRuns).toEqual(original.validationRuns)
  expect(compatible.observations).toEqual(original.observations)
})
