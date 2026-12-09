import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'

const history = fileURLToPath(
  new URL('../fixtures/level_history_2026.txt', import.meta.url),
)

test('夏令时结束时导出的 TXT 可逐条还原两次 01:30', async ({ page }) => {
  await page.goto('/settings')
  await page.getByLabel('默认历史与显示时区').selectOption('America/New_York')
  await page.getByRole('button', { name: '保存默认时区' }).click()
  await expect(page.getByText('已保存默认时区。')).toBeVisible()
  await page.goto('/records')
  const input = page.getByLabel('历史文本')
  await input.fill('2026.11.01\n01:30-04:00 500\n01:30-05:00 800')
  await page.getByRole('button', { name: '预览导入' }).click()
  await page.getByRole('button', { name: '确认导入' }).click()
  await page.getByText('导出筛选后的等级记录', { exact: true }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出 TXT' }).click()
  const contents = await readFile((await (await download).path())!, 'utf8')
  await input.fill(contents)
  await page.getByRole('button', { name: '预览导入' }).click()
  await expect(page.getByText('将新增 0 条，本地已有 2 条。')).toBeVisible()
})

test('真实历史经文件导入、重复导入和空库备份恢复后仍可读取', async ({
  page,
  browser,
  baseURL,
}) => {
  await page.goto('/records')
  await page.getByLabel('选择历史文件').setInputFiles(history)
  await expect(
    page.getByText('附上我的历史说明', { exact: false }),
  ).toHaveCount(0)
  await page.getByRole('button', { name: '预览导入' }).click()
  await expect(page.getByRole('heading', { name: '导入预览' })).toBeVisible()
  await page.getByRole('button', { name: '确认导入' }).click()
  await expect(page.getByText('导入完成', { exact: false })).toBeVisible()
  const summary = page.getByRole('region', { name: '本地历史' })
  const source = await readFile(history, 'utf8')
  const count = source
    .split(/\r?\n/)
    .filter((line) => /^\d{2}:\d{2}\s+\d+级?\s*$/.test(line)).length
  await expect(summary).toContainText(count + ' 条等级记录')
  const original = await summary.innerText()
  await page.reload()
  await expect(summary).toHaveText(/共 .* 轮/)
  expect(await summary.innerText()).toBe(original)
  await page.getByLabel('选择历史文件').setInputFiles(history)
  await page.getByRole('button', { name: '预览导入' }).click()
  await page.getByRole('button', { name: '确认导入' }).click()
  await expect(page.getByText('导入完成', { exact: false })).toBeVisible()
  expect(await summary.innerText()).toBe(original)

  await page.goto('/settings')
  const downloaded = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出 JSON 备份' }).click()
  const file = await downloaded
  const path = await file.path()
  expect(path).toBeTruthy()
  const bytes = await readFile(path!)
  const backup = JSON.parse(bytes.toString('utf8'))
  expect(backup.observations).toHaveLength(count)
  expect(backup.sources).toHaveLength(1)
  expect(backup.sources[0].rawText).toBe(source)
  expect(backup.events).toEqual([])
  const fresh = await browser.newContext({ baseURL })
  try {
    const restored = await fresh.newPage()
    await restored.goto('/settings')
    const picker = restored.getByLabel('选择备份文件')
    await picker.setInputFiles({
      name: 'incomplete.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{"schemaVersion":999}'),
    })
    await expect(restored.getByRole('alert')).toBeVisible()
    await expect(
      restored.getByRole('button', { name: '确认恢复' }),
    ).toHaveCount(0)
    await picker.setInputFiles({
      name: 'history.json',
      mimeType: 'application/json',
      buffer: bytes,
    })
    await expect(
      restored.getByRole('heading', { name: '恢复预览' }),
    ).toBeVisible()
    await restored.getByRole('button', { name: '确认恢复' }).click()
    await expect(restored.getByText('恢复完成', { exact: false })).toBeVisible()
    const reexport = restored.waitForEvent('download')
    await restored.getByRole('button', { name: '导出 JSON 备份' }).click()
    const reexportPath = await (await reexport).path()
    expect(JSON.parse(await readFile(reexportPath!, 'utf8'))).toEqual(backup)
    await restored.goto('/records')
    const restoredSummary = restored.getByRole('region', { name: '本地历史' })
    await expect(restoredSummary).toHaveText(/共 .* 轮/)
    expect(await restoredSummary.innerText()).toBe(original)
  } finally {
    await fresh.close()
  }
})

test('含无效行的导入须确认范围，取消预览不写入', async ({ page }) => {
  await page.goto('/records')
  const source = page.getByLabel('历史文本')
  await source.fill('2026.12.08\n10:02 90,000级\n坏行')
  await page.getByRole('button', { name: '预览导入' }).click()
  await expect(page.getByRole('button', { name: '确认导入' })).toBeDisabled()
  await page.getByRole('button', { name: '取消', exact: true }).click()
  await expect(page.getByText('尚无等级记录。', { exact: false })).toBeVisible()
  await page.getByRole('button', { name: '预览导入' }).click()
  await page.getByLabel('只导入有效行').check()
  await page.getByRole('button', { name: '确认导入' }).click()
  await expect(page.getByRole('region', { name: '本地历史' })).toContainText(
    '90,000',
  )
  await expect(page.getByRole('region', { name: '本地历史' })).toContainText(
    '1 条等级记录',
  )
})

test('追加历史保留同分钟序列，遇到顺序冲突时阻止写入', async ({ page }) => {
  await page.goto('/records')
  const raw = '2026.08.24\n02:33 1\n02:33 858\n02:33 1'
  const source = page.getByLabel('历史文本')
  const prepare = page.getByRole('button', { name: '预览导入' })
  const confirm = page.getByRole('button', { name: '确认导入' })
  const local = page.getByRole('region', { name: '本地历史' })
  await source.fill(raw)
  await prepare.click()
  await confirm.click()
  await expect(local).toContainText('3 条等级记录 · 共 2 轮')
  await source.fill('2026.08.25\n02:33 99\n' + raw)
  await prepare.click()
  await expect(page.getByText('将新增 1 条，本地已有 3 条。')).toBeVisible()
  await confirm.click()
  await expect(local).toContainText('4 条等级记录 · 共 2 轮')
  await source.fill('2026.08.24\n02:33 858\n02:33 1')
  await prepare.click()
  await expect(page.getByRole('alert')).toContainText('同一时刻')
  await expect(confirm).toBeDisabled()
  await expect(local).toContainText('4 条等级记录 · 共 2 轮')
})

test('单记转生、同刻补记 1 级、修改和删除后均可按转生筛选及导出', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-07-10T12:20:00+08:00'))
  await page.goto('/records')
  await page.goto('/records?add=rebirth')
  await page.getByRole('button', { name: '预览转生' }).click()
  await page.getByRole('button', { name: '确认转生' }).click()
  const local = page.getByRole('region', { name: '本地历史' })
  await expect(local).toContainText('1 条等级记录 · 共 1 轮')
  await page.getByLabel('按类型筛选').selectOption('level')
  const original = page.getByRole('article', { name: '转生 转生后 1 级' })
  await expect(original).toContainText('实际结算神力 未填写')
  await original.getByRole('button', { name: '编辑' }).click()
  await page.getByLabel('转生时间', { exact: true }).fill('2026-07-10T12:00')
  await page.getByRole('button', { name: '预览转生' }).click()
  await page.getByRole('button', { name: '确认转生' }).click()
  await expect(original).toContainText('12:00')
  await page.getByLabel('等级', { exact: true }).fill('1')

  await page.getByLabel('记录时间', { exact: true }).fill('2026-07-10T12:00')
  await page.getByRole('button', { name: '保存等级' }).click()
  await page.getByLabel('按类型筛选').selectOption('rebirth')
  await expect(page.getByRole('article')).toHaveCount(1)
  await page.getByText('导出筛选后的等级记录', { exact: true }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出 TXT' }).click()
  expect(await readFile((await (await download).path())!, 'utf8')).toBe(
    '2026.07.10\n12:00 1',
  )
  await original.getByRole('button', { name: '删除', exact: true }).click()
  await original.getByRole('button', { name: '确认删除' }).click()
  await expect(page.getByRole('button', { name: '补记转生详情' })).toBeVisible()
  await expect(local).toContainText('1 条等级记录 · 共 1 轮')
})

test('旧备份中已勾选的历史选项不会给新导入添加个人事件', async ({ page }) => {
  await page.goto('/settings')
  const legacy = {
    schemaVersion: 3,
    settings: { timeZone: 'Asia/Shanghai' },
    sources: [],
    observations: [],
    deletions: [],
    events: [],
    workspace: [{ id: 'import.realm', value: '1' }],
  }
  await page.getByLabel('选择备份文件').setInputFiles({
    name: 'legacy.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(legacy)),
  })
  await page.getByRole('button', { name: '确认恢复' }).click()
  await expect(page.getByText('恢复完成', { exact: false })).toBeVisible()
  await page.goto('/records')
  await page.getByLabel('历史文本').fill('2026.07.10\n12:00 1')
  await page.getByRole('button', { name: '预览导入' }).click()
  await expect(page.getByRole('region', { name: '导入预览' })).toContainText(
    '1 次转生',
  )
  await page.getByRole('button', { name: '确认导入' }).click()
  await page.getByLabel('按类型筛选').selectOption('realm')
  await expect(page.getByText('没有符合筛选条件的记录。')).toBeVisible()
})
