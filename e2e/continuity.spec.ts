import {
  test,
  expect,
  record,
  at,
  field,
  button,
  link,
  region,
  ready,
  selectSlot,
  restore,
  backup,
  noOverflow,
} from './tools'

test('offline demo preserves correction, exact rates, multiple slots, reopens and repeat merge', async ({
  page,
  context,
}) => {
  await ready(page)
  await context.setOffline(true)
  await link(page, '计算器').click()
  await record(page, '10', at('10:00'))
  const outcome = region(page, '最近实测变化')
  await expect(outcome).toContainText('1,000')
  await button(page, '记当前等级').click()
  await record(page, '12', at('10:30'))
  await expect(outcome).toContainText('728')
  await expect(outcome).toContainText('1,456')
  await button(page, '修正上次').click()
  await field(page, '观测等级').fill('11')
  await button(page, '保存修改').click()
  await expect(outcome).toContainText('331')
  await expect(outcome).toContainText('662')
  await field(page, '目标等级').fill('9876543')
  await page.reload()
  await expect(field(page, '目标等级')).toHaveValue('9876543')
  await expect(outcome).toContainText('662')
  await noOverflow(page)
  await link(page, '设置').click()
  const saved = await backup(page)
  expect(saved.schemaVersion).toBe(15)
  expect(saved.observations.map((row) => row.level)).toEqual(['10', '11'])
  expect(saved.observations[1].revisions?.[0].row).toMatchObject({ level: '12' })
  expect(saved.entries.filter((row) => row.kind === 'validation')).toHaveLength(2)
  await selectSlot(page, '2')
  await expect(region(page, '存档管理')).toContainText('0 条等级记录')
  await restore(page, saved, 'empty', 2)
  await field(page, '恢复方式').selectOption('merge')
  await field(page, '选择备份文件').setInputFiles({
    name: '相同备份.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(saved)),
  })
  const unchanged = region(page, '恢复预览')
  await expect(unchanged).toContainText('内容与本档一致，无需改动')
  await expect(button(page, '确认恢复')).toHaveCount(0)
  await unchanged.getByRole('button', { name: '关闭' }).click()
  await expect(unchanged).toHaveCount(0)
  expect(await backup(page)).toEqual(saved)
  await link(page, '计算器').click()
  await field(page, '目标等级').fill('22')
  await link(page, '设置').click()
  await selectSlot(page, '1')
  await link(page, '计算器').click()
  await expect(field(page, '目标等级')).toHaveValue('9876543')
  await noOverflow(page)
})
test('opening an older editor never overwrites another tab or clears its draft', async ({
  page,
  context,
}) => {
  await page.goto('/records')
  const level = field(page, '等级')
  await expect(level).toBeEnabled()
  const tab = await context.newPage()
  await tab.goto('/records')
  const other = field(tab, '等级')
  await expect(other).toBeEnabled()
  await level.fill('4567')
  await expect(other).toBeDisabled()
  await expect(other).toHaveValue('')
  await button(page, '保存等级').click()
  await expect(other).toBeEnabled()
  await expect(tab.getByRole('article', { name: /^4,567 级/ })).toHaveCount(1)
  await other.fill('1234')
  await expect(level).toBeDisabled()
  await button(page, '载入最新草稿').click()
  await expect(level).toHaveValue('1234')
  await tab.close()
})
test('slot isolation survives corrupted file preview and untouched native data', async ({
  page,
}) => {
  await page.goto('/calculator')
  await record(page, '9007199254740993', at('10:00'))
  await link(page, '设置').click()
  const saved = await backup(page)
  expect(saved.observations[0].level).toBe('9007199254740993')
  const bad = structuredClone(saved)
  bad.observations[0].level = '0'
  await field(page, '恢复方式').selectOption('merge')
  await field(page, '选择备份文件').setInputFiles({
    name: 'broken.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(bad)),
  })
  await expect(region(page, '本地备份').getByRole('alert')).toBeVisible()
  await expect(button(page, '确认恢复')).toHaveCount(0)
  expect(await backup(page)).toEqual(saved)
})
