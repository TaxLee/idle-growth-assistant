import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'

async function openPlan(page: Page) {
  await page
    .getByRole('navigation', { name: '主导航' })
    .getByRole('link', { name: '预测', exact: true })
    .click()
  await page.getByRole('link', { name: '三维达标', exact: true }).click()
}
async function saved(page: Page) {
  await page.goto('/settings')
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出 JSON 备份' }).click()
  return JSON.parse(await readFile((await (await download).path())!, 'utf8'))
}
test('三维默认跟随本档计算器，局部目标、手动覆盖、恢复联动与离线预算', async ({
  page,
  context,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-08T10:02:00+08:00'))
  await page.goto('/settings')
  await expect(page.getByText(/^离线已就绪/)).toBeVisible()
  await context.setOffline(true)
  await page.goto('/records')
  await page
    .getByLabel('选择历史文件')
    .setInputFiles('fixtures/level_history_2026.txt')
  await page.getByRole('button', { name: '预览导入' }).click()
  await page.getByRole('button', { name: '确认导入' }).click()
  await expect(page.getByText(/导入完成/)).toBeVisible()
  const original = await saved(page)
  await openPlan(page)
  await expect(page.getByText(/再挂机 24 小时预计 13618410 级/)).toBeVisible()
  await page.getByRole('link', { name: '打开计算器' }).click()
  for (const name of ['攻击力', '暴击伤害', '物理／法术加成'])
    await page.getByLabel(name + '原值').fill('16200')
  await page.getByLabel('攻击力目标').fill('19500')
  await page.getByLabel('暴击伤害目标').fill('19800')
  await openPlan(page)
  await expect(page.getByText(/跟随计算器目标/)).toBeVisible()
  await expect(page.getByLabel('攻击力目标')).toHaveValue('19500')
  await expect(page.getByLabel('暴击伤害目标')).toHaveValue('19800')
  await expect(page.getByLabel('物理／法术加成目标')).toHaveValue('')
  await expect(page.getByText(/距目标/)).toContainText('物理／法术加成 0 点')
  await expect(page.getByText(/从最后实测起/)).toBeVisible()
  await expect(page.getByText(/建议先以/)).toBeVisible()
  await expect(page.getByText(/未计入现有余额/)).toBeVisible()
  const calculator = await context.newPage()
  await calculator.goto('/calculator')
  await calculator.getByLabel('攻击力目标').fill('19600')
  await expect(page.getByLabel('攻击力目标')).toHaveValue('19600')
  await page.getByLabel('攻击力目标').fill('21000')
  await calculator.getByLabel('攻击力目标').fill('20000')
  await page.reload()
  await expect(page.getByLabel('攻击力目标')).toHaveValue('21000')
  await page.getByRole('button', { name: '恢复计算器目标' }).click()
  await expect(page.getByLabel('攻击力目标')).toHaveValue('20000')
  await page.getByRole('link', { name: '日程规划', exact: true }).click()
  await expect(page.getByLabel('规划目标')).toHaveValue('target')
  await expect(page.getByLabel('攻击力目标')).toHaveValue('20000')
  await expect(page.getByText('搜索完成', { exact: true })).toBeVisible()
  await page.goto('/forecast?view=rounds')
  await expect(page.getByText(/按日程合计/)).toBeVisible()
  await expect(page.getByText(/若暂存每轮预计结算/)).toBeVisible()
  await expect(page.getByText(/目标 [\d,]+ 级。/)).toBeVisible()
  await page.getByRole('link', { name: '本轮预测', exact: true }).click()
  await page.getByLabel('预测目标等级').fill('14000000')
  await page.getByRole('link', { name: '多轮推演', exact: true }).click()
  await expect(
    page.getByText('目标 14,000,000 级。', { exact: true }),
  ).toBeVisible()
  await calculator.close()
  const after = await saved(page)
  for (const key of [
    'observations',
    'events',
    'balances',
    'sources',
    'deletions',
  ])
    expect(after[key]).toEqual(original[key])
  await page.getByLabel('当前档位').selectOption('2')
  await openPlan(page)
  await expect(page.getByLabel('三维共同目标')).toHaveValue('')
})
test('RP-05 旧档余额与同龄轮仍可读取，按计算器费用估算并保留历史购买', async ({
  page,
  context,
}) => {
  const base = Date.parse('2026-12-01T00:00:00+08:00')
  const time = (h: number) => ({
    timestamp: base + h * 3600000,
    timeZone: 'Asia/Shanghai',
    precision: 'second',
  })
  const source = { source: 'manual', firstKnownAt: base }
  const zero = { attack: '0', crit: '0', bonus: '0', exp: '0', other: '0' }
  const one = { ...zero, attack: '1', crit: '1', bonus: '1' }
  const observations = [0, 10, 20, 30, 40].flatMap((start) =>
    (start === 40
      ? [
          [0, 1],
          [1, 1000],
          [9, 1500],
        ]
      : [
          [0, 1],
          [3, 1400],
          [7, 1800],
        ]
    ).map(([d, l]) => ({
      ...source,
      id: 'o-' + (start + d),
      time: time(start + d),
      sequence: 2,
      level: String(l),
      observedRealm: '遗忘 IV',
    })),
  )
  const events = [0, 10, 20, 30, 40].map((h) => ({
    ...source,
    id: 'u-' + h,
    type: 'upgrade',
    upgradeName: '已确认面板',
    time: time(h),
    sequence: 4,
    after: h === 0 ? one : h === 30 ? { ...zero, exp: '1' } : zero,
    ...(h === 0 && { before: zero, costPowerRaw: '79' }),
  }))
  const payload = {
    schemaVersion: 6,
    observations,
    events,
    sources: [],
    workspace: [],
    deletions: [],
    settings: { timeZone: 'Asia/Shanghai' },
    balances: [
      {
        id: 'held',
        eventId: 'u-40',
        phase: 'afterPurchase',
        source: 'manual',
        versions: [
          { knownAt: time(40).timestamp, time: time(40), powerRaw: '0' },
        ],
      },
    ],
  }
  await page.clock.setFixedTime(new Date(time(49).timestamp))
  await page.goto('/settings')
  await expect(page.getByText(/^离线已就绪/)).toBeVisible()
  await context.setOffline(true)
  await page.getByLabel('选择备份文件').setInputFiles({
    name: '已确认回执-v6.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(payload)),
  })
  await page.getByRole('button', { name: '确认恢复' }).click()
  await expect(page.getByText(/恢复完成/)).toBeVisible()
  await openPlan(page)
  await page.getByLabel('三维共同目标').fill('1')
  const covered = page
    .getByRole('article')
    .filter({ hasText: '同轮龄参考等级 1800 级' })
  await expect(covered).toContainText('下一轮须')
  await covered.getByText('末轮购买结果', { exact: true }).click()
  await expect(covered.getByText(/若末轮恰在/)).toBeVisible()
  await expect(covered.getByText(/cycle:o-|查看首转与随访依据/)).toHaveCount(0)
  await page.getByText('费用、配点与结算', { exact: true }).click()
  await expect(page.getByLabel('费用算法')).toHaveCount(0)
  await expect(
    page.getByText(/目标购买预算.*9000000000 原始神力/),
  ).toBeVisible()
  await page.getByLabel('配点顺序').selectOption('priority')
  await page.getByLabel('经验先加到').fill('0.01')
  await page.getByLabel('其他额外项先加到').fill('1')
  await expect(
    page.getByText(/目标购买预算.*12010150500 原始神力/),
  ).toBeVisible()
  await page.reload()
  await expect(
    page.getByText(/目标购买预算.*12010150500 原始神力/),
  ).toBeVisible()
})
