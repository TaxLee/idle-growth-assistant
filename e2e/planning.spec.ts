import type { Page } from '@playwright/test'
import {
  test,
  expect,
  ready,
  restore,
  importText,
  backup,
  field,
  button,
  link,
  region,
  noOverflow,
} from './tools'

const dropdown = (page: Page, name: string) => page.getByRole('combobox', { name, exact: true })

// The two observations and the later receipts are synthetic. A v7 archive
// establishes a known opening balance and panel, never an inferred payment.
const origin = Date.parse('2026-12-08T10:00:00+08:00')
const panel = { exp: '0', attack: '101', bonus: '101', crit: '101', other: '0' }
async function openPlan(page: Page, view: '日程规划' | '多轮推演') {
  await page.clock.setFixedTime(new Date(origin))
  await ready(page)
  await page.context().setOffline(true)
  await restore(
    page,
    {
      schemaVersion: 7,
      settings: { timeZone: 'Asia/Shanghai' },
      events: [],
      balances: [],
      deletions: [],
      sources: [],
      observations: ['39900', '40000'].map((level, i) => {
        const timestamp = origin + (i - 1) * 3_600_000
        return {
          id: 'plan-read-' + i,
          level,
          sequence: i + 1,
          source: 'manual',
          firstKnownAt: timestamp,
          time: { timeZone: 'Asia/Shanghai', timestamp, precision: 'second' },
          ...(i === 1 && { observedPanel: panel, observedBalanceRaw: '0' }),
        }
      }),
      workspace: [
        { id: 'plan.policy', value: 'stats' },
        { id: 'plan.common', value: '102' },
        { id: 'plan.individual', value: '0' },
        { id: 'plan.objective', value: 'target' },
      ],
    },
    'empty',
    2,
  )
  await link(page, '预测').click()
  await link(page, view).click()
}

test('真实历史截至 12 月 8 日，五维与三维预算分开，手改和恢复不写实绩', async ({
  page,
  context,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-08T10:02:00+08:00'))
  await ready(page)
  await context.setOffline(true)
  await importText(page)
  await link(page, '预测').click()
  await link(page, '五维达标').click()
  await expect(page.getByRole('main')).toContainText('12,904,900 级')
  await link(page, '填写属性原值').click()
  for (const [name, current, target] of [
    ['攻击力', '17000', '18000'],
    ['物理／法术加成', '17000', '18000'],
    ['暴击伤害', '17000', '18000'],
    ['生命值', '12190', '14000'],
    ['经验', '20500', '23000'],
  ]) {
    await field(page, name + '原值').fill(current)
    await field(page, name + '目标').fill(target)
  }
  await link(page, '预测').click()
  await link(page, '五维达标').click()
  const check = region(page, '转生前核对')
  await expect(dropdown(page, '规划范围')).toHaveValue('all')
  await expect(check).toContainText('最低结算等级 15,356,125 级')
  await expect(check).toContainText('未计入现有余额')
  await check.getByText('核对精确数值', { exact: true }).click()
  await expect(
    check.getByText('目标购买预算 3621136008660000000000 原始神力', { exact: true }),
  ).toBeVisible()
  await dropdown(page, '规划范围').selectOption('stats')
  await expect(check).toContainText('最低结算等级 11,129,752 级')
  await expect(check).toContainText('实测已过估算门槛')
  await dropdown(page, '规划范围').selectOption('all')
  await field(page, '生命值目标').fill('12190.5')
  await expect(page.getByRole('alert')).toContainText('生命值目标须为非负整数')
  await expect(check).toHaveCount(0)
  await field(page, '生命值目标').fill('14000')
  await field(page, '经验加成目标').fill('23000.25')
  await page.reload()
  await expect(field(page, '经验加成目标')).toHaveValue('23000.25')
  await expect(page.getByRole('row', { name: /经验加成/ })).toContainText('2500.25')
  await button(page, '恢复计算器目标').click()
  await expect(field(page, '经验加成目标')).toHaveValue('23000')
  await noOverflow(page)
  await link(page, '设置').click()
  const saved = await backup(page)
  expect(saved.observations).toHaveLength(341)
  expect(saved.balances).toHaveLength(0)
  expect(saved.entries.some((entry) => entry.kind === 'plan')).toBe(false)
})

test('离线跨午夜窗口，冻结首转，重开后补记实际转生和购买核对', async ({ page }) => {
  await openPlan(page, '日程规划')
  await page.getByText('调整日程与目标', { exact: true }).click()
  await expect(field(page, '战斗三项共同目标')).toHaveValue('102')
  await page.getByText('可操作时段与自定日程', { exact: true }).click()
  await page.getByRole('checkbox', { name: '限定每日可操作时段', exact: true }).check()
  await field(page, '窗口开始').fill('21:15')
  await field(page, '窗口结束').fill('08:30')
  await field(page, '每次转生额外操作耗时（分钟）').fill('15')
  const report = region(page, '日程比较')
  await expect(report.getByText(/^搜索完成/)).toBeVisible()
  const first = report.getByText(/^首次转生 /)
  await expect(first).toContainText('首次转生 2026-12-08 21:15')
  const level = (await first.innerText()).match(/· ([\d,]+) 级/)
  expect(level).toBeTruthy()
  // Reconcile the reported level independently. The actual reset occurred
  // later but the player remained at 40,000. Planned and actual spend agree.
  const predicted = BigInt(level![1].replaceAll(',', ''))
  expect(predicted).toBeGreaterThan(40_000n)
  const balanceError = 40_000n ** 3n - predicted ** 3n
  await expect(report).toContainText('2026-12-08 21:30 购齐所选目标')
  await report.getByText('查看领先日程的逐轮账目', { exact: true }).click()
  await expect(report.getByRole('heading', { name: '第 1 轮 · 计划转生' })).toBeVisible()
  const follow = region(page, '日程跟进')
  await follow.getByText('保存并跟进日程', { exact: true }).click()
  await button(page, '冻结这条日程').click()
  await expect(follow).toContainText('最近一次跟进 · 等待实测')
  await page.clock.setFixedTime(new Date('2026-12-08T21:15:40+08:00'))
  await page.reload()
  await expect(report.getByText(/^搜索完成/)).toBeVisible()
  await expect(link(page, '记录当前等级')).toHaveCount(1)
  await expect(button(page, '冻结这条日程')).toHaveCount(0)
  await follow.getByText(/^查看冻结日程与随访误差/).click()
  await expect(follow).toContainText('每日 21:15 至 08:30')
  await link(page, '补记实际转生').click()
  await field(page, '转生时间 · Asia/Shanghai').fill('2026-12-08T21:15:40')
  await field(page, '转生前等级').fill('40000')
  await field(page, '实际到账').fill('64000000000000')
  await button(page, '保存转生').click()
  await expect(page).toHaveURL(/forecast\?view=schedule/)
  await expect(link(page, '补记实际购买')).toBeVisible()

  await page.clock.setFixedTime(new Date('2026-12-08T21:30:40+08:00'))
  await link(page, '补记实际购买').click()
  await field(page, '购买时间 · Asia/Shanghai').fill('2026-12-08T21:30:40')
  await field(page, '强化名称').fill('三项各升 1 点')
  await field(page, '实际花费').fill('47277000000000')
  await field(page, '购买后余额').fill('16723000000000')
  for (const name of ['经验加成', '攻击力', '物法加成', '暴击伤害', '生命值']) {
    const fixed = name === '经验加成' || name === '生命值'
    await field(page, '购买前' + name).fill(fixed ? '0' : '101')
    await field(page, '购买后' + name).fill(fixed ? '0' : '102')
  }
  await button(page, '保存购买').click()
  await expect(follow).toContainText('最近一次跟进 · 已完成核对')
  await page.reload()
  await follow.getByText(/^查看冻结日程与随访误差/).click()
  await expect(follow).toContainText('购齐时间差 +40 秒')
  await expect(follow).toContainText('实际花费 47,277,000,000,000，差 0 原始神力')
  await expect(follow).toContainText(
    '余额差 ' + balanceError.toLocaleString('en-US') + ' 原始神力',
  )
  await noOverflow(page)
  await link(page, '设置').click()
  const saved = await backup(page)
  expect(saved.entries.filter((entry) => entry.kind === 'plan')).toHaveLength(1)
  expect(saved.events.find((e) => e.type === 'upgrade')).toMatchObject({
    rebirthId: saved.events.find((e) => e.type === 'rebirth')?.id,
    costPowerRaw: '47277000000000',
  })
})

test('90 天日程自定间隔可完整回看，结算未知时不虚报零支出', async ({ page }) => {
  await openPlan(page, '日程规划')
  await page.getByText('调整日程与目标', { exact: true }).click()
  await dropdown(page, '搜索期限').selectOption('90')
  await page.getByText('可操作时段与自定日程', { exact: true }).click()
  await field(page, '缺随访时假设日增量（原始神力）').fill('9007199254740993001')
  await field(page, '自定各次转生间隔（天）').fill('3+5+6')
  const report = region(page, '日程比较')
  await expect(report.getByText(/^搜索完成/)).toBeVisible()
  await expect(report).toContainText('2027-03-08 10:00')
  await report.getByText('比较候选与并列日程', { exact: true }).click()
  await report.getByText(/^自定日程 ·/).click()
  await expect(
    report.getByText('计划转生偏移 3 天、8 天、14 天。', { exact: true }),
  ).toBeVisible()
  await expect(report.getByRole('heading', { name: '第 3 轮 · 计划转生' })).toBeVisible()
  await expect(report.getByRole('heading', { name: '截止时的未结算轮' })).toBeVisible()
  await page.getByText('费用、配点与结算', { exact: true }).click()
  await dropdown(page, '预计结算').selectOption('unknown')
  await expect(report.getByText(/^搜索完成/)).toBeVisible()
  await report.getByText('比较候选与并列日程', { exact: true }).click()
  await report.getByText(/^自定日程 · 资料不足/).click()
  await expect(report.getByText(/缺少覆盖此面板与等级的结算依据/)).toBeVisible()
  await expect(report.getByText('预计支出', { exact: true })).toHaveCount(0)
  await expect(report.getByText('预计结余', { exact: true })).toHaveCount(0)
  await noOverflow(page)
})

test('固定日程三次转生，终点残轮和刚重置的 1 级分开计数', async ({ page }) => {
  await openPlan(page, '多轮推演')
  const edit = page.getByText('调整多轮推演', { exact: true })
  await edit.click()
  await dropdown(page, '转生日程').selectOption('fixed')
  await field(page, '距首次转生的小时数').fill('2')
  await field(page, '后续每轮成长小时数').fill('24')
  await field(page, '每次转生后停顿小时数').fill('2')
  await dropdown(page, '后续各轮增长依据').selectOption('manual')
  await field(page, '后续各轮假设速率（AA/天）').fill('1')
  await field(page, '推演时长（小时）').fill('64')
  await page.getByText('逐轮明细', { exact: true }).click()
  const rows = page.getByRole('list', { name: '逐轮推演' }).getByRole('listitem')
  await expect(rows).toHaveCount(4)
  await expect(rows.last()).toContainText('693,361 级')
  await page.reload()
  await page.getByText('逐轮明细', { exact: true }).click()
  await expect(rows.last()).toContainText('未来第 3 轮 · 推演终点')
  await expect(rows.last()).toContainText('未结算')
  await edit.click()
  await field(page, '推演时长（小时）').fill('54')
  await expect(rows.last()).toContainText('未来第 3 轮 · 转生时刻')
  await expect(rows.last()).toContainText('1 级 · 理论神力 1')
  await expect(region(page, '多轮对比')).toContainText('预计转生 3 次')
  await noOverflow(page)
})

test('日程重算期间设置不跳动，手机可直接进入比较结果', async ({ page }) => {
  await openPlan(page, '日程规划')
  await page.getByText('调整日程与目标', { exact: true }).click()
  const report = region(page, '日程比较')
  const controls = region(page, '日程设置')
  const jump = link(page, '查看日程比较')
  const measured = () =>
    controls.evaluate((el) => Math.round(scrollY + el.getBoundingClientRect().top))
  await expect(report.getByText(/^搜索完成/)).toBeVisible()
  const before = await measured()
  const pending = await controls.evaluateHandle((el) => {
    const sample = { top: -1 }
    const watcher = new MutationObserver(() => {
      if (!document.body.textContent?.includes('取消搜索')) return
      sample.top = Math.round(scrollY + el.getBoundingClientRect().top)
      watcher.disconnect()
    })
    watcher.observe(document.body, { childList: true, subtree: true, characterData: true })
    return sample
  })
  await button(page, '重新计算日程').click()
  await expect(report.getByText(/^搜索完成/)).toBeVisible()
  expect((await pending.jsonValue()).top).toBe(before)
  expect(await measured()).toBe(before)
  if ((page.viewportSize()?.width ?? 0) <= 740) {
    expect(
      await report.evaluate((el) => Math.round(scrollY + el.getBoundingClientRect().top)),
    ).toBeGreaterThan(before)
    await jump.click()
    await expect(
      report.getByRole('heading', { name: '日程比较', exact: true }),
    ).toBeInViewport()
    await noOverflow(page)
  } else {
    await expect(jump).toBeHidden()
    expect((await report.boundingBox())!.x).toBeGreaterThan((await controls.boundingBox())!.x)
  }
})
