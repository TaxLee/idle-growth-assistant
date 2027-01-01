import type { Page } from '@playwright/test'
import { at, backup, button, expect, field, link, region, test } from './tools'

const history = (page: Page) => region(page, '本地历史')
const rows = (page: Page) => history(page).getByRole('article')
const select = (page: Page, name: string) => page.getByRole('combobox', { name, exact: true })

async function submitLevel(page: Page, level: string, time = at('10:00')) {
  await field(page, '等级').fill(level)
  await field(page, '记录时间').fill(time)
  await button(page, '保存等级').click()
}

test('同刻高等级、转生和 1 级只配对一次，再记独立的 1 级才另开一轮', async ({ page }) => {
  await page.goto('/records')
  await submitLevel(page, '800')
  await expect(history(page)).toContainText('1 条等级记录 · 共 1 轮')
  await link(page, '转生与购买').click()
  await link(page, '记转生').click()
  await field(page, '转生时间 · Asia/Shanghai').fill(at('10:00'))
  await field(page, '转生前等级').fill('800')
  await button(page, '保存转生').click()
  await expect(history(page)).toHaveCount(0)
  await link(page, '返回记录').click()
  await expect(history(page)).toContainText('1 条等级记录 · 共 2 轮')

  await field(page, '备注（选填）').fill('第一笔起点')
  await submitLevel(page, '1')
  await button(page, '对应第 1 条').click()
  await expect(history(page)).toContainText('2 条等级记录 · 共 2 轮')
  await expect(rows(page)).toHaveText([
    /^800 级/,
    /^转生 · 1 级.*已与同刻1 级配对/s,
    /^1 级.*第一笔起点.*已与同刻转生配对/s,
  ])

  await submitLevel(page, '1')
  await button(page, '独立记录，保留两条').click()
  await button(page, '跳过').click()
  await expect(history(page)).toContainText('3 条等级记录 · 共 3 轮')
  await page.reload()
  await expect(rows(page)).toHaveCount(4)
  await expect(rows(page).filter({ hasText: '已与同刻转生配对' })).toHaveCount(1)
  await expect(rows(page).last()).not.toContainText('配对')
  await link(page, '全部历史').click()
  await page.getByText('筛选', { exact: true }).click()
  await select(page, '按周期筛选').selectOption({ label: '第 3 轮' })
  await expect(rows(page)).toHaveCount(1)
  await expect(rows(page)).toHaveAccessibleName(/^1 级 · 2026-12-10 10:00/)
})

test('同刻两笔保留先后且不测速，确认前移后重开仍能发现下降', async ({ page }) => {
  await page.goto('/records')
  await submitLevel(page, '10')
  await expect(rows(page)).toHaveCount(1)
  await submitLevel(page, '12')
  await expect(rows(page)).toHaveText([/^10 级/, /^12 级/])
  const report = region(page, '本轮成长')
  await expect(report).toContainText('两笔记录在同一时刻，保留先后顺序，暂不测速。')
  await expect(report).not.toContainText(/每小时|\/小时|Infinity|NaN/)
  await rows(page).last().getByRole('button', { name: '前移', exact: true }).click()
  await expect(history(page)).toContainText('移至「10 级」之前')
  await expect(rows(page)).toHaveText([/^10 级/, /^12 级/])
  await button(page, '确认前移').click()
  await expect(rows(page)).toHaveText([/^12 级/, /^10 级/])
  await page.reload()
  await expect(history(page)).toContainText('上次记录 10 级')
  await expect(
    history(page).getByRole('group', { name: '核对下降 · 12 级 → 10 级' }),
  ).toBeVisible()
  await rows(page).first().getByRole('button', { name: '后移', exact: true }).click()
  await button(page, '确认后移').click()
  await expect(rows(page)).toHaveText([/^10 级/, /^12 级/])
  await expect(history(page)).not.toContainText('次等级下降需要核对')
})

test('只知日期的秘境和异能不指定轮次，255% 保留为显示值，当天不比较速度', async ({ page }) => {
  await page.goto('/records')
  const day = '2026-12-10'
  for (const kind of ['秘境变化', '异能变化']) {
    await page.getByText('记录环境变化', { exact: true }).click()
    await link(page, kind).click()
    if (kind === '秘境变化') {
      await select(page, '秘境').selectOption({ label: '遗忘次元' })
      await select(page, '遗忘次元阶段').selectOption({ label: '异能 IV' })
    } else {
      await field(page, '异能阶级').fill('四阶')
      await field(page, '经验加成显示值（选填）').fill('255%')
    }
    await field(page, '只确定日期').check()
    await field(page, '记录日期').fill(day)
    await button(page, '保存事件').click()
    await expect(
      history(page).getByRole('article', { name: new RegExp('^' + kind) }),
    ).toBeVisible()
  }
  await submitLevel(page, '10')
  await expect(rows(page)).toHaveCount(3)
  await submitLevel(page, '12', at('10:30'))
  await expect(region(page, '本轮成长')).toContainText(
    '两笔实测的条件有变或时间不明，不比较速度。',
  )
  await link(page, '全部历史').click()
  await page.getByText('筛选', { exact: true }).click()
  await select(page, '按类型筛选').selectOption('date')
  await expect(rows(page)).toHaveCount(2)
  await expect(rows(page).first()).toHaveAccessibleName(
    '秘境变化 · 遗忘次元 · 异能 IV · 2026-12-10（仅日期）',
  )
  await expect(rows(page).last()).toHaveAccessibleName('异能变化 · 四阶 · 2026-12-10（仅日期）')
  await rows(page).last().getByText('详情与修订').click()
  await expect(rows(page).last()).toContainText('经验加成显示值 255%')
  await select(page, '按周期筛选').selectOption({ label: '第 1 轮' })
  await expect(history(page)).toContainText('仅日期的事件无法确定具体轮次。')
  await expect(rows(page)).toHaveCount(0)
  await link(page, '设置').click()
  const saved = await backup(page)
  expect(saved.events.map((e) => e.time)).toEqual([
    { date: day, precision: 'date', timeZone: 'Asia/Shanghai' },
    { date: day, precision: 'date', timeZone: 'Asia/Shanghai' },
  ])
  expect(saved.events.find((e) => e.type === 'talent_change')).toMatchObject({
    expBonusDisplay: '255%',
  })
})

test('账本以实际到账累加原有余额，扣除关联购买的花费，保留超大整数尾数', async ({ page }) => {
  await page.goto('/records#ledger')
  await link(page, '记转生').click()
  await field(page, '转生时间 · Asia/Shanghai').fill(at('10:00'))
  await field(page, '转生前等级').fill('1000000')
  await field(page, '结算前余额').fill('75')
  await field(page, '实际到账').fill('1.2')
  await select(page, '实际到账单位').selectOption('AA')
  await button(page, '保存转生').click()
  const book = region(page, '转生与购买')
  await book.getByText('1.200 AA', { exact: true }).click()
  await expect(book.getByText('原始神力 1200000000000000075', { exact: true })).toBeVisible()
  await link(page, '关联购买').click()
  await field(page, '购买时间 · Asia/Shanghai').fill(at('10:05'))
  await field(page, '强化名称').fill('攻击力提升')
  await field(page, '实际花费').fill('0.5')
  await select(page, '实际花费单位').selectOption('AA')
  await button(page, '保存购买').click()
  await expect(book).toContainText('攻击力提升')
  await page.reload()
  await book.getByText('700.000 T', { exact: true }).click()
  await expect(book.getByText('原始神力 700000000000000075', { exact: true })).toBeVisible()
  await link(page, '概览').click()
  const settlement = region(page, '本轮待办')
  await settlement.getByText('本轮实际到账 1.200 AA').click()
  await expect(settlement.getByText('原始神力 1200000000000000000')).toBeVisible()
  await link(page, '设置').click()
  const saved = await backup(page)
  const reset = saved.events.find((e) => e.type === 'rebirth')
  expect(reset).toMatchObject({
    confirmedFinalLevel: '1000000',
    actualSettledPowerRaw: '1200000000000000000',
  })
  expect(saved.events.find((e) => e.type === 'upgrade')).toMatchObject({
    costPowerRaw: '500000000000000000',
    rebirthId: reset?.id,
  })
  expect(saved.balances).toMatchObject([
    { eventId: reset?.id, phase: 'beforeSettlement', versions: [{ powerRaw: '75' }] },
  ])
})

test('重开后撤销等级修订，删除后仍能核对原值和修订链', async ({ page }) => {
  await page.goto('/records')
  await submitLevel(page, '12')
  await rows(page).getByRole('link', { name: '编辑' }).click()
  await expect(button(page, '保存修改')).toBeVisible()
  await expect(field(page, '等级')).toHaveValue('12')
  await field(page, '等级').fill('11')
  await button(page, '保存修改').click()
  await expect(rows(page)).toHaveAccessibleName(/^11 级/)
  await page.reload()
  await rows(page).getByText('详情与修订 · 1 次').click()
  await expect(rows(page)).toContainText('第 1 版 · 12 级')
  await button(page, '撤销上次修改').click()
  await button(page, '确认撤销修改').click()
  await expect(rows(page)).toHaveAccessibleName(/^12 级/)
  await page.reload()
  await expect(rows(page)).toContainText('理论神力 1,728')
  await rows(page).getByRole('button', { name: '删除', exact: true }).click()
  await button(page, '确认删除').click()
  await expect(history(page)).toContainText('已删除的记录 · 1 条')
  await page.reload()
  await expect(history(page)).toContainText('0 条等级记录 · 共 0 轮')
  await history(page).getByText('已删除的记录 · 1 条').click()
  await history(page)
    .getByText(/^12 级 · .* 删除$/)
    .click()
  await expect(history(page).getByText('第 1 版 · 12 级')).toBeVisible()
  await expect(history(page).getByText('第 2 版 · 11 级')).toBeVisible()
  await link(page, '设置').click()
  const saved = await backup(page)
  expect(saved.observations).toEqual([])
  expect(saved.deletions).toMatchObject([
    {
      kind: 'observation',
      row: { level: '12', revisions: [{ row: { level: '12' } }, { row: { level: '11' } }] },
    },
  ])
})
