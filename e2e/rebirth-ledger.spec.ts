import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'

async function backup(page: Page) {
  await page.goto('/settings')
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出 JSON 备份' }).click()
  return JSON.parse(await readFile((await (await download).path())!, 'utf8'))
}

test('离线记录 1 级只问一次，跳过后从上轮估计，恢复后仍能从等级面板补记', async ({
  page,
  context,
}) => {
  await page.goto('/settings')
  await expect(page.getByText(/^离线已就绪/)).toBeVisible()
  await context.setOffline(true)
  await page.goto('/records')
  await page.getByLabel('等级', { exact: true }).fill('5000')
  await page.getByLabel('记录时间', { exact: true }).fill('2026-10-19T10:00')
  await page.getByRole('button', { name: '保存等级' }).click()
  await expect(
    page.getByRole('article', { name: '等级记录 5,000 级' }),
  ).toBeVisible()
  await page.getByLabel('等级', { exact: true }).fill('1')
  await page.getByLabel('记录时间', { exact: true }).fill('2026-10-19T12:00')
  await page.getByRole('button', { name: '保存等级' }).click()
  const prompt = page.getByRole('dialog', { name: '转生前是多少级？' })
  await expect(prompt).toContainText('5,000 级')
  await prompt.getByRole('button', { name: '跳过' }).click()
  await expect(
    page.getByText('转生已记录，新一轮从 1 级开始。', { exact: false }),
  ).toBeVisible()
  const boundary = page.getByRole('article', { name: '等级记录 1 级' })
  await expect(boundary).toContainText('5,000 级（按上轮最后记录估计）')
  await page.reload()
  await expect(prompt).toHaveCount(0)
  const original = await backup(page)
  expect(original.schemaVersion).toBe(11)
  expect(original.events).toHaveLength(0)
  expect(original.observations).toContainEqual(
    expect.objectContaining({ level: '1', confirmedFinalLevel: null }),
  )
  await page.getByLabel('当前档位').selectOption('2')
  await expect(page.getByRole('banner')).toContainText('档位 2')
  await page.getByLabel('选择备份文件').setInputFiles({
    name: 'level.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(original)),
  })
  await page.getByRole('button', { name: '确认恢复' }).click()
  await expect(page.getByText(/恢复完成/)).toBeVisible()
  await page.goto('/records')
  await boundary.getByRole('button', { name: '编辑' }).click()
  await expect(
    page.getByRole('heading', { name: '编辑等级记录' }),
  ).toBeVisible()
  await page.getByLabel('转生前等级（选填）').fill('5999')
  await page.getByRole('button', { name: '保存修改' }).click()
  await expect(boundary).toContainText('5,999 级（已记录）')
  await expect(prompt).toHaveCount(0)
})

test('旧档转生、购买和余额可以查阅及原样导出，记录面板只接受等级', async ({
  page,
}) => {
  const time = {
    timestamp: Date.parse('2026-10-19T02:00:00Z'),
    timeZone: 'Asia/Shanghai',
    precision: 'minute',
  }
  const raw = '900719925474099312345'
  const base = { time, sequence: 1, source: 'manual' }
  const doc = {
    schemaVersion: 8,
    settings: { timeZone: 'Asia/Shanghai' },
    observations: [],
    deletions: [],
    sources: [],
    workspace: [],
    planTrials: [],
    events: [
      {
        ...base,
        id: 'r',
        type: 'rebirth',
        confirmedFinalLevel: '9000',
        actualSettledPowerRaw: raw,
      },
      {
        ...base,
        id: 'p',
        sequence: 2,
        type: 'upgrade',
        upgradeName: '攻击强化',
        rebirthId: 'r',
        costPowerRaw: '9',
        before: { attack: '0' },
        after: { attack: '1' },
      },
    ],
    balances: [
      {
        id: 'balance',
        eventId: 'r',
        phase: 'afterSettlement',
        source: 'manual',
        versions: [{ knownAt: time.timestamp, time, powerRaw: raw }],
      },
    ],
  }
  await page.goto('/settings')
  await page.getByLabel('选择备份文件').setInputFiles({
    name: 'legacy.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(doc)),
  })
  await page.getByRole('button', { name: '确认恢复' }).click()
  await expect(page.getByText(/恢复完成/)).toBeVisible()
  await page.goto('/records')
  await expect(
    page.getByRole('button', {
      name: /记录实际|记录本次转生的购买|补记实际结算/,
    }),
  ).toHaveCount(0)
  const reset = page.getByRole('article', { name: '转生 转生后 1 级' })
  const purchase = page.getByRole('article', { name: '强化 攻击强化' })
  await expect(reset).toContainText('9,000 级（已记录）')
  await expect(reset).toContainText('实际结算神力 ' + raw)
  await expect(reset).toContainText('结算后余额 ' + raw)
  await expect(purchase).toContainText('购买后面板 · 攻击力 1')
  await expect(purchase).toContainText('关联转生')
  const saved = await backup(page)
  expect(saved.events).toEqual(expect.arrayContaining(doc.events))
  expect(saved.balances).toEqual(doc.balances)
})
test('切换到另一条历史记录前可以保留或放弃等级草稿', async ({ page }) => {
  await page.goto('/records')
  const level = page.getByLabel('等级', { exact: true })
  await level.fill('705413')
  await page.getByRole('button', { name: '保存等级' }).click()
  const row = page.getByRole('article', { name: '等级记录 705,413 级' })
  await expect(row).toBeVisible()
  await level.fill('800000')
  await row.getByRole('button', { name: '编辑' }).click()
  const dialog = page.getByRole('dialog', { name: '切换录入并放弃草稿？' })
  await dialog.getByRole('button', { name: '继续填写' }).click()
  await expect(level).toHaveValue('800000')
  await row.getByRole('button', { name: '编辑' }).click()
  await dialog.getByRole('button', { name: '放弃草稿并切换' }).click()
  await expect(level).toHaveValue('705413')
})

test('同刻再录 1 级可选已有边界，只有明确保留独立记录时才开第二轮', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-10T12:00:00+08:00'))
  await page.goto('/records')
  const level = page.getByLabel('等级', { exact: true })
  const save = page.getByRole('button', { name: '保存等级' })
  const dialog = page.getByRole('dialog', { name: '转生前是多少级？' })
  await level.fill('1')
  await save.click()
  await dialog.getByLabel('转生前等级').fill('900')
  await dialog.getByRole('button', { name: '保存转生前等级' }).click()
  await expect(level).toHaveValue('')
  await level.fill('1')
  await save.click()
  await page.getByRole('button', { name: /对应已有记录/ }).click()
  await expect(level).toHaveValue('')
  await expect(dialog).toHaveCount(0)
  const summary = page.getByRole('region', { name: '本地历史' })
  await expect(summary).toContainText('1 条等级记录 · 共 1 轮')
  await level.fill('1')
  await save.click()
  await page.getByRole('button', { name: '独立记录，保留两条' }).click()
  await dialog.getByRole('button', { name: '跳过' }).click()
  await expect(level).toHaveValue('')
  await expect(summary).toContainText('2 条等级记录 · 共 2 轮')
})
