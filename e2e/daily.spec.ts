import {
  test,
  expect,
  field,
  at,
  link,
  button,
  region,
  ready,
  noOverflow,
  record,
  backup,
  selectSlot,
} from './tools'

test('responsive default, legacy link, fallback and offline routes', async ({
  page,
  context,
}) => {
  await page.goto('/')
  await expect(page).toHaveURL(/\/calculator$/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('神力属性计算器')
  await expect(button(page, '保存本次记录')).toBeInViewport()
  await ready(page, true)
  await context.setOffline(true)
  for (const route of ['calculator', 'overview', 'records', 'guides', 'forecast', 'settings']) {
    await page.goto('/' + route)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(
      page.getByRole('navigation', { name: '主导航' }).getByRole('link'),
    ).toHaveCount(5)
    await noOverflow(page)
  }
  await page.goto('/forecast?view=workbook')
  await expect(page).toHaveURL(/\/calculator$/)
})
test('two workbook examples and reset never replace the personal calculator draft', async ({
  page,
}) => {
  await page.goto('/calculator')
  await field(page, '观测等级').fill('45678')
  await field(page, '目标等级').fill('456789')
  await button(page, '试算示例').click()
  const sample = region(page, '作者预测示例')
  await expect(sample).toContainText('15,356,125')
  await expect(sample).toContainText('00 时左右')
  await expect(sample).toContainText('13.582')
  await noOverflow(page)
  await field(page, '攻击力目标').fill('21001')
  await button(page, '重置示例').click()
  await expect(field(page, '攻击力目标')).toHaveValue('18000')
  await button(page, '收益表试算').click()
  const result = region(page, '示例计算结果')
  await expect(result).toContainText('18,540,110')
  await expect(result).toContainText('13.573')
  await button(page, '退出示例').click()
  await expect(field(page, '观测等级')).toHaveValue('45678')
  await expect(field(page, '目标等级')).toHaveValue('456789')
  await page.reload()
  await expect(field(page, '目标等级')).toHaveValue('456789')
  await expect(page.locator('.account')).toHaveAccessibleName(/0 条记录/)
})
test('offline practice and all ten tutorial chapters are isolated from my history', async ({
  page,
  context,
}) => {
  await ready(page, true)
  await context.setOffline(true)
  await link(page, '计算器').click()
  await field(page, '目标等级').fill('12345678')
  await button(page, '3 步上手').click()
  const modal = page.getByRole('dialog')
  await expect(modal).toHaveAccessibleName('快速上手')
  await button(page, '下一步').click()
  await expect(field(page, '练习等级')).toBeEditable()
  await button(page, '看看变化').click()
  await expect(button(page, '开始记录我的成长')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(modal).toHaveCount(0)
  await link(page, '设置').click()
  await button(page, '打开教程').click()
  await expect(modal).toHaveAccessibleName('使用教程')
  for (let i = 1; i <= 10; i++) {
    await expect(modal.getByRole('region', { name: '当前步骤说明' })).toBeVisible()
    await noOverflow(page)
    await button(page, i === 10 ? '完成教程' : '下一步').click()
  }
  await expect(modal).toHaveCount(0)
  await link(page, '计算器').click()
  await expect(field(page, '目标等级')).toHaveValue('12345678')
  await link(page, '设置').click()
  const data = await backup(page)
  expect(data.observations).toEqual([])
  expect(data.entries).toEqual([])
})
test('offline opening search with full-width letters, linked action and slot-local query', async ({
  page,
  context,
}) => {
  await ready(page)
  await context.setOffline(true)
  await link(page, '攻略').click()
  await field(page, '搜索攻略').fill('ＯＣＲ　战斗')
  await page.getByText('怎样从战斗截图录入等级？').click()
  await expect(link(page, '去截图录入')).toBeVisible()
  await noOverflow(page)
  await page.reload()
  await expect(field(page, '搜索攻略')).toHaveValue('ＯＣＲ　战斗')
  await link(page, '设置').click()
  await selectSlot(page, '2')
  await link(page, '攻略').click()
  await expect(field(page, '搜索攻略')).toHaveValue('')
})
test('a correction in the second tab cannot convert the first tab’s unsaved reading to an edit', async ({
  page,
  context,
}) => {
  await page.goto('/calculator')
  await record(page, '10', at('10:00'))
  await button(page, '记当前等级').click()
  await field(page, '观测等级').fill('20')
  await field(page, '观测时间（北京时间）').fill(at('11:00'))
  const tab = await context.newPage()
  await tab.goto('/calculator')
  await expect(field(tab, '观测等级')).toHaveValue('20')
  await button(tab, '修正上次').click()
  await expect(field(tab, '观测等级')).toHaveValue('10')
  await expect(page.getByText(/另一页面更新了草稿/)).toBeVisible()
  await expect(field(page, '观测等级')).toHaveValue('20')
  await expect(button(page, '保存修改')).toHaveCount(0)
  await tab.close()
})
test('skin preview cancels with Escape and fixed theme persists only in chosen slot', async ({
  page,
}) => {
  await page.goto('/settings#skin-heading')
  const manual = page.getByRole('radio', { name: '手动选择' })
  await manual.check()
  const tiles = page.getByRole('group', { name: '九种秘境' }).getByRole('button')
  await expect(tiles).toHaveCount(9)
  await tiles.nth(1).click()
  const root = page.locator('html')
  await expect(root).toHaveAttribute('data-realm-skin', /.+/)
  await tiles.nth(1).press('Escape')
  await expect(root).not.toHaveAttribute('data-realm-skin', /.+/)
  await manual.check()
  await tiles.nth(3).click()
  await button(page, '确认并固定').click()
  await expect(button(page, '更换固定皮肤')).toBeVisible()
  const id = await root.getAttribute('data-realm-skin')
  await noOverflow(page)
  await page.reload()
  await expect(root).toHaveAttribute('data-realm-skin', id!)
  await selectSlot(page, '2')
  await expect(root).not.toHaveAttribute('data-realm-skin', /.+/)
})
test('rolling the clock back keeps later measurements in history, out of the live model', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-10T15:00:00+08:00'))
  await page.goto('/calculator')
  await record(page, '10', at('14:00'))
  await page.clock.setFixedTime(new Date('2026-12-10T13:00:00+08:00'))
  await page.reload()
  await expect(field(page, '观测等级')).toHaveValue('10')
  await expect(region(page, '最近实测变化')).toHaveCount(0)
  await expect(page.getByText(/最近实测 · 10 级/)).toHaveCount(0)
  await link(page, '设置').click()
  expect((await backup(page)).observations).toHaveLength(1)
})

test('收到另一窗口的修正提示后再输入，切页和重开仍保留本窗口的输入', async ({
  page,
  context,
}) => {
  await page.goto('/calculator')
  await record(page, '10', at('10:00'))
  const tab = await context.newPage()
  await tab.goto('/calculator')
  await button(tab, '修正上次').click()
  await expect(button(tab, '保存修改')).toBeVisible()
  const reloadDraft = button(page, '读取最新草稿')
  await expect(reloadDraft).toBeVisible()
  await button(page, '修正上次').click()
  const level = field(page, '观测等级')
  await level.fill('12')
  await link(page, '设置').click()
  await link(page, '计算器').click()
  await expect(level).toHaveValue('12')
  await expect(reloadDraft).toBeVisible()
  await page.reload()
  await expect(level).toHaveValue('12')
  await expect(field(tab, '观测等级')).toHaveValue('10')
  await expect(button(page, '保存修改')).toBeDisabled()
  await reloadDraft.click()
  await expect(level).toHaveValue('10')
  await expect(reloadDraft).toHaveCount(0)
  await tab.close()
})
