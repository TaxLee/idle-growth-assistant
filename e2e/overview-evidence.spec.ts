import { button, expect, field, link, noOverflow, region, restore, test } from './tools'

const zone = 'Asia/Shanghai'
const hour = 3600000
const start = Date.parse('2026-12-01T00:00:00+08:00')
const instant = (offset: number) => ({
  timestamp: start + offset * hour,
  precision: 'minute',
  timeZone: zone,
})
function archive(pairs: [number, number][]) {
  return {
    schemaVersion: 4,
    settings: { timeZone: zone },
    workspace: [],
    sources: [],
    deletions: [],
    observations: pairs.map(([hours, level], i) => ({
      id: 'r' + i,
      level: String(level),
      sequence: i + 2,
      time: instant(hours),
      source: 'manual',
    })),
    events: [
      {
        id: 'realm',
        source: 'manual',
        sequence: 0,
        time: instant(0),
        type: 'realm_change',
        realmName: '混沌次元',
      },
      {
        id: 'talent',
        source: 'manual',
        sequence: 1,
        time: instant(0),
        type: 'talent_change',
        talentTier: 'I',
      },
    ],
  }
}

test('从旧档恢复同条件两轮及未来读数，区分神力增速与升级速度并定位核对', async ({ page }) => {
  await page.clock.setFixedTime(new Date(start + 31 * hour))
  await page.goto('/settings')
  await restore(
    page,
    archive([
      [0, 1],
      [6, 1000],
      [24, 1],
      [30, 2000],
      [36, 4000],
    ]),
    'empty',
    7,
  )
  await link(page, '概览').click()
  await expect(region(page, '最后观测')).toContainText('2,000 级')
  await page.locator('.ov-same-age > summary').click()
  await expect(region(page, '与上轮同一时刻比')).toContainText('100.10%')
  await expect(page.getByText(/1 条观测的时间晚于现在/)).toBeVisible()
  await page.getByRole('link', { name: /查看(跨轮)?预测依据/ }).click()
  await expect(page.getByRole('heading', { name: '增长效率与目标预测' })).toBeFocused()
  await page.getByText('与上轮的神力增速对比', { exact: true }).click()
  const pace = region(page, '上一轮速度对比')
  await expect(pace).toContainText('+700%')
  await expect(pace).toContainText('2026-12-01 00:00 至 2026-12-01 06:00')
  await expect(pace).toContainText('2026-12-02 00:00 至 2026-12-02 06:00')
  await noOverflow(page)
  await link(page, '成长回顾').click()
  await button(page, '生成转生成绩单纪念图').click()
  const preview = page.getByRole('dialog', { name: '成长纪念图' })
  await expect(preview.getByRole('img')).toHaveAttribute(
    'alt',
    /最高里程碑 1,000 级.*首次记到用时 6 小时/,
  )
  await page.keyboard.press('Escape')
  await link(page, '核对时间和时区').click()
  await expect(page).toHaveURL(/\/records\?record=r4&slot=1#history$/)
  await expect(page.getByRole('article', { name: /^4,000 级/ })).toBeVisible()
})

test('查看秒数推进当前预测而次日对账仍按分钟保存，目标有误可直接改正', async ({ page }) => {
  await page.clock.setFixedTime(new Date(start + 2 * hour + 59000))
  await page.goto('/settings')
  await restore(
    page,
    archive([
      [1, 1000000],
      [2, 2000000],
    ]),
    'empty',
    4,
  )
  await link(page, '计算器').click()
  await field(page, '目标等级').fill('12x')
  await field(page, '目标等级').blur()
  await link(page, '概览').click()
  await link(page, '核对计算器目标').click()
  await expect(field(page, '目标等级')).toHaveValue('12x')
  await field(page, '目标等级').fill('2005000')
  await field(page, '目标等级').blur()
  await link(page, '概览').click()
  const forecast = region(page, '增长效率与目标预测')
  await expect(forecast).toContainText('2,009,514 级')
  await expect(forecast).toContainText('2026-12-01 02:00:59')
  await expect(forecast).toContainText('已过预计时刻，待实测')
  await expect(forecast).toContainText('对账时刻 2026-12-02 02:00 ·')
  await noOverflow(page)
})
