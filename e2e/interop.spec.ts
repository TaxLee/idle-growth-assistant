import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { getPort } from '../scripts/preview.mjs'
import {
  test,
  expect,
  restore,
  backup,
  button,
  ready,
  link,
  field,
  record,
  at,
  region,
} from './tools'

async function take(page: Page, label = '导出 JSON 备份') {
  const file = page.waitForEvent('download')
  await button(page, label).click()
  return JSON.parse(readFileSync(await (await file).path(), 'utf8'))
}

// Optional reference is a second, isolated test deployment of the original.
if (process.env.JOURNAL_REFERENCE_PORT) {
  const port = getPort(process.env.JOURNAL_REFERENCE_PORT)
  if (port === 5183 || port === Number(process.env.JOURNAL_E2E_PORT || 4287))
    throw Error('请用独立的原版测试端口。')
  const old = 'http://127.0.0.1:' + port
  test('原版导出的档位在新版离线纠错增记后仍可在原版空档恢复', async ({ page, context }) => {
    const peer = await context.newPage()
    const errors: string[] = []
    peer.on('pageerror', (e) => errors.push(e.message))
    await ready(page)
    await peer.goto(old + '/settings')
    await expect(peer.getByText(/^离线已就绪/).first()).toBeVisible({ timeout: 15000 })
    await context.setOffline(true)
    await peer.goto(old + '/records')
    const raw = '2026.12.10\n10:00 10\n10:30 12'
    await peer.getByRole('textbox', { name: '历史文本' }).fill(raw)
    await button(peer, '预览导入').click()
    await button(peer, '确认导入').click()
    await expect(peer.getByText(/导入完成/).first()).toBeVisible()
    await field(peer, '等级').fill('345')
    await link(peer, '设置').click()
    const source = await take(peer)
    expect(source.schemaVersion).toBe(14)
    expect(source.observations).toHaveLength(2)
    expect(source.workspace.length).toBeGreaterThan(0)
    expect((await backup(page)).observations).toEqual([])
    await restore(page, source, 'empty', 2)
    const roundtrip = await backup(page)
    for (const key of [
      'observations',
      'sources',
      'events',
      'deletions',
      'workspace',
      'validationRuns',
    ] as const)
      expect(roundtrip[key]).toEqual(source[key])
    await link(page, '记录').click()
    await expect(field(page, '等级')).toHaveValue('345')
    const row = region(page, '本地历史').getByRole('article', { name: /^12 级/ })
    await row.getByRole('link', { name: '编辑' }).click()
    await expect(button(page, '保存修改')).toBeVisible()
    await expect(field(page, '等级')).toHaveValue('12')
    await field(page, '等级').fill('11')
    await button(page, '保存修改').click()
    await expect(
      region(page, '本地历史').getByRole('article', { name: /^11 级/ }),
    ).toBeVisible()
    await link(page, '计算器').click()
    await record(page, '14', at('11:00'))
    await link(page, '设置').click()
    const saved = await backup(page)
    await page.getByText('旧版兼容与诊断', { exact: true }).click()
    const compat = await take(page, '导出旧版兼容 JSON（v14）')
    expect(compat.schemaVersion).toBe(14)
    expect(compat.observations).toEqual(saved.observations)
    expect(compat.observations.map((r: { level: string }) => r.level)).toEqual([
      '10',
      '11',
      '14',
    ])
    expect(compat.observations[1].revisions[0].row.level).toBe('12')
    expect(await take(peer)).toEqual(source)
    const slot = peer.getByRole('combobox', { name: '当前档位', exact: true })
    await slot.selectOption('2')
    await expect(peer.getByRole('banner')).toContainText('档位 2')
    await field(peer, '选择备份文件').setInputFiles({
      name: '可回退.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(compat)),
    })
    await button(peer, '确认恢复').click()
    await expect(peer.getByText(/恢复完成/).first()).toBeVisible()
    const restored = await take(peer)
    expect(restored.observations).toEqual(compat.observations)
    expect(restored.sources).toEqual(source.sources)
    expect(restored.sources[0].rawText).toBe(raw)
    await slot.selectOption('1')
    await expect(peer.getByRole('banner')).toContainText('档位 1')
    expect(await take(peer)).toEqual(source)
    expect(await backup(page)).toEqual(saved)
    expect(errors).toEqual([])
    await peer.close()
  })
}
