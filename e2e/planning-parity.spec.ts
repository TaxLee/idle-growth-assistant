import { button, expect, field, link, noOverflow, ready, region, restore, test } from './tools'

test('离线恢复旧规划，三维与五维独立，多轮沿用所选预算，自定半天日程可回看', async ({
  page,
}) => {
  const anchor = Date.parse('2026-12-01T12:00:00+08:00')
  await page.clock.setFixedTime(new Date(anchor))
  await ready(page)
  await page.context().setOffline(true)
  const workspace = {
    'current.exp': '20500',
    'current.attack': '17000',
    'current.bonus': '17000',
    'current.crit': '17000',
    'current.other': '12190',
    'target.exp': '23000',
    'target.attack': '18000',
    'target.bonus': '18000',
    'target.crit': '18000',
    'target.other': '14000',
    'plan.policy': 'stats',
    'plan.individual': '1',
    'plan.common': '19000',
    'plan.attack': '19010',
    'plan.exp': '24000',
    'plan.other': '14001',
    'plan.horizonPreset': 'custom',
    'plan.customDays': '0.5',
    'plan.intervals': '0.125，0.375',
    'plan.fallback': '0',
  }
  await restore(
    page,
    {
      schemaVersion: 7,
      settings: { timeZone: 'Asia/Shanghai' },
      events: [],
      balances: [],
      deletions: [],
      sources: [],
      observations: ['11900000', '12000000'].map((level, i) => {
        const timestamp = anchor + (i - 1) * 3_600_000
        return {
          id: 'reading-' + i,
          level,
          sequence: i + 1,
          source: 'manual',
          firstKnownAt: timestamp,
          time: { timeZone: 'Asia/Shanghai', timestamp, precision: 'second' },
        }
      }),
      workspace: Object.entries(workspace).map(([id, value]) => ({ id, value })),
    },
    'empty',
    2,
  )
  await link(page, '预测').click()
  await link(page, '五维达标').click()
  const policy = field(page, '规划范围')
  await expect(field(page, '攻击力目标')).toHaveValue('19010')
  await expect(field(page, '暴击伤害目标')).toHaveValue('19000')
  const budget = region(page, '转生前核对')
  await budget.getByText('核对精确数值', { exact: true }).click()
  await expect(budget).toContainText('目标购买预算 2924742426660000000000 原始神力')
  await policy.selectOption('priority')
  await expect(field(page, '经验加成目标')).toHaveValue('24000')
  await policy.selectOption('all')
  await expect(field(page, '经验加成目标')).toHaveValue('23000')
  await policy.selectOption('stats')
  await button(page, '恢复计算器目标').click()
  await expect(budget).toContainText('最低结算等级 11,129,752 级')
  await link(page, '多轮推演').click()
  const report = region(page, '多轮对比')
  await expect(report).toContainText('只升三维预算')
  await expect(report).toContainText('目标 11,129,752 级。实测已达标')
  await expect(report).toContainText('预计首转 2026-12-01 12:00')
  await link(page, '日程规划').click()
  await page.getByText('调整日程与目标', { exact: true }).click()
  await expect(field(page, '自定天数')).toHaveValue('0.5')
  await page.reload()
  const comparison = region(page, '日程比较')
  await expect(comparison.getByText(/^搜索完成/)).toBeVisible()
  await expect(comparison).toContainText('截止 2026-12-02 00:00')
  await comparison.getByText('比较候选与并列日程', { exact: true }).click()
  await comparison.getByText(/^自定日程 ·/).click()
  await expect(
    comparison.getByText('计划转生偏移 3 小时、12 小时。', { exact: true }),
  ).toBeVisible()
  await noOverflow(page)
})
