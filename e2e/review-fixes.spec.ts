import { test, expect, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
const now = new Date('2026-12-09T10:00:00+08:00')
async function exported(p: Page) {
  await p.goto('/settings')
  const download = p.waitForEvent('download')
  await p.getByRole('button', { name: '导出 JSON 备份' }).click()
  return await readFile((await (await download).path())!)
}
async function restore(p: Page, doc: Buffer) {
  await p.goto('/settings')
  await p.getByLabel('选择备份文件').setInputFiles({
    name: 'review.json',
    mimeType: 'application/json',
    buffer: doc,
  })
  await p.getByRole('button', { name: '确认恢复' }).click()
  await expect(p.getByText(/恢复完成/)).toBeVisible()
}
test('空库恢复的修订草稿保留备注并能提交', async ({
  page,
  browser,
  baseURL,
}) => {
  await page.clock.setFixedTime(now)
  await page.goto('/records')
  for (const [clock, n] of [
    ['08:00', '1000'],
    ['10:00', '2000'],
  ]) {
    await page.getByLabel('等级', { exact: true }).fill(n)
    await page
      .getByLabel('记录时间', { exact: true })
      .fill('2026-12-08T' + clock)
    await page.getByRole('button', { name: '保存等级' }).click()
    await expect(
      page.getByText(new RegExp('已保存 ' + Number(n).toLocaleString('en-US'))),
    ).toBeVisible()
  }
  await page
    .getByRole('article', { name: '等级记录 2,000 级' })
    .getByRole('button', { name: '编辑' })
    .click()
  await page.getByLabel('备注（可选）').fill('草稿待续')
  await page.goto('/settings')
  const bytes = await exported(page)
  const fresh = await browser.newContext({
    baseURL,
    viewport: { width: 360, height: 800 },
  })
  try {
    const p = await fresh.newPage()
    await restore(p, bytes)
    await p.goto('/records')
    await expect(p.getByLabel('备注（可选）')).toHaveValue('草稿待续')
    await p.getByRole('button', { name: '保存修改' }).click()
    await expect(
      p.getByRole('article', { name: '等级记录 2,000 级' }),
    ).toContainText('草稿待续')
    await expect(p.getByRole('article')).toHaveCount(2)
  } finally {
    await fresh.close()
  }
})
test('单独转生的实际结算在前后两轮均可查阅', async ({ page }) => {
  const at = (h: number) => ({
    precision: 'minute',
    timeZone: 'Asia/Shanghai',
    timestamp: Date.parse('2026-12-01T00:00:00+08:00') + h * 3600000,
  })
  const doc = {
    schemaVersion: 4,
    settings: { timeZone: 'Asia/Shanghai' },
    events: [
      {
        id: 'r',
        time: at(12),
        type: 'rebirth',
        source: 'manual',
        sequence: 2,
        actualSettledPowerRaw: '125',
      },
    ],
    observations: [
      { id: 'h', time: at(0), level: '5', source: 'manual', sequence: 2 },
    ],
    sources: [],
    deletions: [],
    workspace: [],
  }
  await restore(page, Buffer.from(JSON.stringify(doc)))
  await page.goto('/records')
  const group = page.getByLabel('按周期筛选')
  const settled = page.getByText('实际结算神力 125 原始神力', { exact: true })
  await expect(settled).toBeVisible()
  await group.selectOption({ label: '第 1 轮' })
  await expect(settled).toBeVisible()
  await group.selectOption({ label: '第 2 轮' })
  await expect(settled).toBeVisible()
  await page.getByLabel('记录时间', { exact: true }).fill('2026-12-01T12:00')
  await page.getByLabel('等级', { exact: true }).fill('1')
  await page.getByRole('button', { name: '保存等级' }).click()
  const one = page.getByRole('article', { name: '等级记录 1 级' })
  await expect(one).toBeVisible()
  await group.selectOption({ label: '第 1 轮' })
  await expect(settled).toBeVisible()
  await group.selectOption({ label: '第 2 轮' })
  await one.getByRole('button', { name: '删除', exact: true }).click()
  await one.getByRole('button', { name: '确认删除' }).click()
  await expect(one).toHaveCount(0)
  await group.selectOption({ label: '第 1 轮' })
  await expect(settled).toBeVisible()
  await page.goto('/overview')
  await expect(page.getByRole('region', { name: '本轮状态' })).toContainText(
    '历次实际结算合计（1 笔）',
  )
})

test('示例逐项核对、无效预算、实测修订和跨设备合并', async ({
  page,
  browser,
  baseURL,
}) => {
  await page.clock.setFixedTime(now)
  await page.goto('/calculator')
  const save = page.getByRole('button', { name: '保存本次实测' })
  await page.getByLabel('观测等级', { exact: true }).fill('123456')
  await expect(
    page.getByLabel('将本次实测保存用于等级和神力预测'),
  ).toBeDisabled()
  await expect(save).toBeDisabled()
  await expect(page.getByText('2026-12-02T09:27（示例值）')).toBeVisible()
  const empty = JSON.parse((await exported(page)).toString())
  expect([empty.observations.length, empty.events.length]).toEqual([0, 0])
  async function enter(p: Page, hour: string, level: string) {
    await p.goto('/calculator')
    await p.getByLabel('转生时间（北京时间）').fill('2026-12-01T00:00')
    await p
      .getByLabel('观测时间（北京时间）')
      .fill('2026-12-01T' + hour + ':00')
    await p.getByLabel('观测等级', { exact: true }).fill(level)
    await p.getByLabel('攻击力目标', { exact: true }).fill('10')
    await expect(p.getByText('攻击力目标低于原值。')).toBeVisible()
    await p.getByLabel(/我已逐项核对/).check()
    await p.getByLabel('将本次实测保存用于等级和神力预测').check()
    await p.getByRole('button', { name: '保存本次实测' }).click()
    await expect(p.getByText(/实测等级与转生时间已保存/)).toBeVisible()
  }
  async function merge(p: Page, bytes: Buffer) {
    await p.goto('/settings')
    await p.getByLabel('恢复方式').selectOption('merge')
    await p.getByLabel('选择备份文件').setInputFiles({
      name: 'merge.json',
      mimeType: 'application/json',
      buffer: bytes,
    })
    await expect(p.getByText(/将添加 0 条等级记录、0 条事件/)).toBeVisible()
    await p.getByRole('button', { name: '确认恢复' }).click()
    await expect(p.getByText(/恢复完成/)).toBeVisible()
  }
  await enter(page, '06', '1200000')
  await merge(page, await exported(page))
  const other = await browser.newContext({ baseURL })
  try {
    const peer = await other.newPage()
    await peer.clock.setFixedTime(now)
    await enter(peer, '06', '1200000')
    await merge(page, await exported(peer))
    await enter(page, '18', '1900000')
    const data = JSON.parse((await exported(page)).toString())
    expect([data.observations.length, data.events.length]).toEqual([2, 1])
  } finally {
    await other.close()
  }
  await page.goto('/records')
  const row = page.getByRole('article', { name: '等级记录 1,200,000 级' })
  await row.getByRole('button', { name: '编辑' }).click()
  await page.getByLabel('等级', { exact: true }).fill('1200001')
  await page.getByRole('button', { name: '保存修改' }).click()
  const corrected = page.getByRole('article', { name: '等级记录 1,200,001 级' })
  await expect(corrected).toContainText('等级与快照不一致')
  await corrected.getByRole('link', { name: '重新核对实测' }).click()
  await expect(page.getByText(/将修订原实测/)).toContainText('1200000')
  await page.getByLabel('观测等级', { exact: true }).fill('1200002')
  await expect(page.getByText(/原实测或核对输入已改变/)).toBeVisible()
  await expect(save).toBeDisabled()
  await page.getByLabel('观测等级', { exact: true }).fill('1200001')
  await page.getByLabel('将本次实测保存用于等级和神力预测').check()
  await save.click()
  await expect(page.getByText(/实测等级与转生时间已保存/)).toBeVisible()
  await page.goto('/records')
  await expect(corrected).toContainText('快照与记录一致')
  await corrected.getByRole('button', { name: '查看来源' }).click()
  await expect(corrected.getByText(/修订前实测/).first()).toContainText(
    '1200000',
  )
})

test('手动等级与来源行核对后只开一轮，时区切换保留原记录', async ({ page }) => {
  await page.clock.setFixedTime(now)
  await page.goto('/records')
  await page.getByLabel('记录时间', { exact: true }).fill('2026-12-01T00:00')
  await page.getByLabel('等级', { exact: true }).fill('1')
  await page.getByRole('button', { name: '保存等级' }).click()
  await expect(page.getByText(/转生已记录/)).toBeVisible()
  await page.getByLabel('历史文本').fill('2026.12.01\n00:00 1\n06:00 1000')
  await page.getByRole('button', { name: '预览导入' }).click()
  const confirm = page.getByRole('button', { name: '确认导入' })
  await expect(confirm).toBeDisabled()
  const choice = page.getByLabel(/第 2 行 · 1 级 · 同刻记录/)
  await choice.selectOption({ index: 1 })
  await confirm.click()
  await expect(page.getByText('2 条等级记录 · 共 1 轮')).toBeVisible()
  const row = page.getByRole('article', { name: '等级记录 1 级' })
  await row.getByRole('button', { name: '查看来源' }).click()
  await expect(row).toContainText('第 2 行')
  await page.getByLabel('记录时间', { exact: true }).fill('2026-12-01T06:00')
  await page.getByLabel('等级', { exact: true }).fill('1000')
  await page.getByLabel('备注（可选）').fill('手动补充来源')
  await page.getByRole('button', { name: '保存等级' }).click()
  await page.getByRole('button', { name: /对应已有记录 · 1,000 级/ }).click()
  await expect(
    page.getByRole('article', { name: '等级记录 1,000 级' }),
  ).toContainText('手动补充来源')
  await expect(page.getByText('2 条等级记录 · 共 1 轮')).toBeVisible()
  const before = JSON.parse((await exported(page)).toString())
  await page.getByLabel('默认历史与显示时区').selectOption('Asia/Tokyo')
  await page.getByRole('button', { name: '保存默认时区' }).click()
  await expect(page.getByText('已保存默认时区。')).toBeVisible()
  await page.reload()
  await expect(page.getByLabel('默认历史与显示时区')).toHaveValue('Asia/Tokyo')
  await page.goto('/records')
  await expect(row).toContainText('2026-12-01 01:00')
  await page.getByText('选择时区', { exact: true }).click()
  await expect(page.getByLabel('记录时区')).toHaveValue('Asia/Tokyo')
  const after = JSON.parse((await exported(page)).toString())
  expect(after.observations).toEqual(before.observations)
  expect(after.sources).toEqual(before.sources)
})

test('概览列出同模型两轮速度、窗口和百分比', async ({ page }) => {
  await page.clock.setFixedTime(now)
  const row = (id: string, day: number, h: number, level: string) => ({
    id,
    level,
    sequence: 4,
    source: 'manual',
    time: {
      timestamp:
        Date.parse('2026-12-0' + day + 'T00:00:00+08:00') + h * 3600000,
      precision: 'minute',
      timeZone: 'Asia/Shanghai',
    },
  })
  const points = [
    row('a', 1, 0, '1'),
    row('b', 1, 6, '1000'),
    row('c', 2, 0, '1'),
    row('d', 2, 6, '2000'),
  ]
  const common = { source: 'manual', time: points[0].time, sequence: 1 }
  await restore(
    page,
    Buffer.from(
      JSON.stringify({
        schemaVersion: 4,
        settings: { timeZone: 'Asia/Shanghai' },
        observations: points,
        events: [
          {
            ...common,
            id: 'realm',
            type: 'realm_change',
            realmName: '混沌次元',
          },
          { ...common, id: 'talent', type: 'talent_change', talentTier: 'I' },
        ],
        sources: [],
        deletions: [],
        workspace: [],
      }),
    ),
  )
  await page.goto('/overview')
  const comparison = page.getByRole('region', { name: '上一轮速度对比' })
  await expect(comparison).toContainText('+700%')
  await expect(comparison).toContainText('2026-12-01 00:00 至 2026-12-01 06:00')
  await expect(comparison).toContainText('2026-12-02 00:00 至 2026-12-02 06:00')
})

test('遗忘次元十阶段均能保存并重新筛选', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-09T10:00:00+08:00'))
  await page.goto('/settings')
  await page.getByRole('radio', { name: /跟随秘境/ }).check()
  await page.getByRole('link', { name: '记录', exact: true }).click()
  let n = 0
  for (const family of ['异能', '虚无'])
    for (const rank of ['I', 'II', 'III', 'IV', 'V']) {
      const name = family + ' ' + rank
      const level = String(101 + n)
      await page.getByLabel('等级', { exact: true }).fill(level)
      await page
        .getByLabel('记录时间', { exact: true })
        .fill('2026-12-08T10:' + String(n++).padStart(2, '0'))
      await page.getByLabel('秘境名').selectOption('遗忘次元')
      await page.getByLabel('遗忘次元阶段').selectOption(name)
      const icon = page.locator('.stage-label img')
      await expect(icon).toHaveAttribute(
        'src',
        new RegExp('forgotten-' + n + '-'),
      )
      await expect
        .poll(() =>
          icon.evaluate((img) => (img as HTMLImageElement).naturalWidth),
        )
        .toBe(256)
      await page.getByRole('button', { name: '保存等级' }).click()
      const skinId =
        (family === '异能' ? 'ability-' : 'void-') + (((n - 1) % 5) + 1)
      await expect(page.locator('html')).toHaveAttribute(
        'data-realm-skin',
        skinId,
      )
      await expect(page.locator('.skin-plane').last()).toHaveCSS(
        'background-image',
        new RegExp(skinId),
      )
      await expect(
        page.getByRole('article', { name: '等级记录 ' + level + ' 级' }),
      ).toContainText('遗忘次元 · ' + name)
    }
  await page.reload()
  await page.getByLabel('按类型筛选').selectOption('realm')
  await expect(page.getByRole('article')).toHaveCount(10)
})
