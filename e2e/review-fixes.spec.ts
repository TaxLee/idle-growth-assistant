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
  await page.getByRole('button', { name: '跳过', exact: true }).click()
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

test('空表单、无效预算、实测修订和跨设备合并', async ({
  page,
  browser,
  baseURL,
}) => {
  await page.clock.setFixedTime(now)
  await page.goto('/calculator')
  const save = page.getByRole('button', { name: '保存本次记录' })
  await page.getByLabel('观测等级', { exact: true }).fill('123456')
  await expect(
    page.getByRole('region', { name: '观测与经验收益' }).getByRole('checkbox'),
  ).toHaveCount(0)
  await expect(save).toBeDisabled()
  await expect(page.getByLabel('转生时间（北京时间）')).toHaveValue('')
  const empty = JSON.parse((await exported(page)).toString())
  expect([empty.observations.length, empty.events.length]).toEqual([0, 0])
  async function enter(p: Page, hour: string, level: string) {
    await p.goto('/calculator')
    await p.getByLabel('转生时间（北京时间）').fill('2026-12-01T00:00')
    await p
      .getByLabel('观测时间（北京时间）')
      .fill('2026-12-01T' + hour + ':00')
    await p.getByLabel('观测等级', { exact: true }).fill(level)
    await p.getByLabel('每分钟经验收益').fill('50')
    for (const name of [
      '经验',
      '攻击力',
      '物理／法术加成',
      '暴击伤害',
      '其他额外项',
    ])
      await p.getByLabel(name + '原值', { exact: true }).fill('100')
    for (const name of ['攻击力', '物理／法术加成', '暴击伤害', '其他额外项'])
      await p.getByLabel(name + '目标', { exact: true }).fill('100')
    await p.getByLabel('攻击力目标', { exact: true }).fill('10')
    await expect(p.getByRole('region', { name: '计算结果' })).toContainText(
      '攻击力目标低于原值。',
    )
    await p.getByRole('button', { name: '保存本次记录' }).click()
    await expect(p.getByText(/本次实测已保存/)).toBeVisible()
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
  await save.click()
  await expect(page.getByText(/本次实测已保存/)).toBeVisible()
  await page.goto('/records')
  await expect(corrected).toContainText('每分钟经验 50')
  await expect(
    corrected.getByRole('link', { name: '重新核对实测' }),
  ).toHaveCount(0)
  const backup = JSON.parse((await exported(page)).toString())
  expect(backup.observations).toContainEqual(
    expect.objectContaining({
      calculator: expect.objectContaining({ level: '1200001' }),
      revisions: expect.arrayContaining([
        expect.objectContaining({
          row: expect.objectContaining({ level: '1200000' }),
        }),
      ]),
    }),
  )
})

test('手动等级与来源行核对后只开一轮，时区切换保留原记录', async ({ page }) => {
  await page.clock.setFixedTime(now)
  await page.goto('/records')
  await page.getByLabel('记录时间', { exact: true }).fill('2026-12-01T00:00')
  await page.getByLabel('等级', { exact: true }).fill('1')
  await page.getByRole('button', { name: '保存等级' }).click()
  await page.getByRole('button', { name: '跳过', exact: true }).click()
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
  await expect(row.getByRole('button', { name: '查看来源' })).toHaveCount(0)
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
  expect(before.sources[0].matches).toContainEqual(
    expect.objectContaining({ line: 2 }),
  )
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

test('旧档的遗忘次元十阶段仍可筛选，编辑等级保留原秘境', async ({ page }) => {
  const doc = {
    schemaVersion: 4,
    settings: { timeZone: 'Asia/Shanghai' },
    events: [],
    sources: [],
    deletions: [],
    workspace: [],
    observations: ['异能', '虚无'].flatMap((family, i) =>
      ['I', 'II', 'III', 'IV', 'V'].map((rank, j) => ({
        id: family + rank,
        level: String(101 + i * 5 + j),
        sequence: 0,
        source: 'manual',
        time: {
          timestamp:
            Date.parse('2026-12-08T10:00:00+08:00') + (i * 5 + j) * 60000,
          precision: 'minute',
          timeZone: 'Asia/Shanghai',
        },
        observedRealm: '遗忘次元 · ' + family + ' ' + rank,
      })),
    ),
  }
  await restore(page, Buffer.from(JSON.stringify(doc)))
  await page.goto('/records')
  await page.getByLabel('按类型筛选').selectOption('realm')
  await expect(page.getByRole('article')).toHaveCount(10)
  const row = page.getByRole('article', { name: '等级记录 110 级' })
  await row.getByRole('button', { name: '编辑' }).click()
  await page.getByLabel('等级', { exact: true }).fill('111')
  await page.getByRole('button', { name: '保存修改' }).click()
  await expect(
    page.getByRole('article', { name: '等级记录 111 级' }),
  ).toContainText('遗忘次元 · 虚无 V')
})
test('恢复计算器截图草稿后保存，记录显示属性值，备份保留相符的截图原文', async ({
  page,
}) => {
  await page.clock.setFixedTime(now)
  const initial = JSON.parse((await exported(page)).toString())
  const fields = {
    level: '100000',
    observedAt: '2026-12-08T09:00',
    'current.attack': '100',
    'current.bonus': '80',
    'ocr.attack': JSON.stringify([['攻击力', '100.00', '面板1.PNG']]),
    'ocr.bonus': JSON.stringify([
      ['物理加成', '100.00', '面板1.PNG'],
      ['法术加成', '75.00', '面板2.PNG'],
    ]),
  }
  await restore(
    page,
    Buffer.from(
      JSON.stringify({
        ...initial,
        schemaVersion: 10,
        forecastChecks: [],
        workspace: Object.entries(fields).map(([id, value]) => ({ id, value })),
      }),
    ),
  )
  await page.goto('/calculator')
  await page.getByLabel('攻击力原值', { exact: true }).fill('101')
  await page.getByRole('button', { name: '保存本次记录' }).click()
  await expect(page.getByText('本次实测已保存。')).toBeVisible()
  await page.goto('/records')
  const row = page.getByRole('article', { name: '等级记录 100,000 级' })
  await expect(row).toContainText('物理／法术加成 80')
  await expect(row).not.toContainText('面板1.PNG')
  const backup = JSON.parse((await exported(page)).toString())
  expect(backup.observations[0].source).toBe('manual')
  expect(Object.keys(backup.observations[0].attributeOcr)).toEqual(['bonus'])
  expect(backup.observations[0].attributeOcr.bonus.text).toContain(
    '面板1.PNG · 物理加成 100.00%',
  )
})
