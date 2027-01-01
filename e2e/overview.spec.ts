import { readFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import {
  button,
  expect,
  field,
  history,
  importText,
  link,
  noOverflow,
  ready,
  region,
  test,
} from './tools'

const observationMinute = '2026-12-08T10:02:00+08:00'
// The public TXT is grouped by day, newest day first, then oldest time first.
const publicPrefix = history
  .slice(history.indexOf('2026.12.08'))
  .replace(/^20:57\s+13228000\s*$/m, '')
async function loadRounds(page: Page) {
  await page.clock.setFixedTime(new Date(observationMinute))
  await importText(page, publicPrefix)
  await link(page, '查看概览').click()
  await expect(region(page, '最后观测')).toContainText('12,904,900 级')
}

async function downloadCard(page: Page, title: string) {
  const trigger = button(page, '生成' + title + '纪念图')
  await trigger.press('Enter')
  const dialog = page.getByRole('dialog', { name: '成长纪念图' })
  const image = dialog.getByRole('img', { name: title + '纪念图预览' })
  await expect(image).toHaveJSProperty('naturalWidth', 1080)
  await expect(image).toHaveJSProperty('naturalHeight', 1350)
  const source = await image.getAttribute('src')
  expect(source?.startsWith('data:image/png;base64,')).toBe(true)
  const pending = page.waitForEvent('download')
  await dialog.getByRole('link', { name: '下载 PNG 图片' }).click()
  const file = await pending
  expect(file.suggestedFilename()).toBe('无限升级-' + title + '.png')
  const bytes = await readFile(await file.path())
  expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
  expect(bytes.readUInt32BE(16)).toBe(1080)
  expect(bytes.readUInt32BE(20)).toBe(1350)
  expect(bytes.equals(Buffer.from(source?.split(',')[1] ?? '', 'base64'))).toBe(true)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(trigger).toBeFocused()
}

test('离线录入身份，查看同轮增量、目标和往期成绩，下载三张匿名纪念图', async ({
  page,
  context,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-08T12:00:00+08:00'))
  await page.addInitScript(() => {
    const draw = CanvasRenderingContext2D.prototype.fillText
    const texts: string[] = []
    CanvasRenderingContext2D.prototype.fillText = function (message, x, y, width) {
      if (this.canvas.width === 1080 && this.canvas.height === 1350) {
        texts.push(message)
        document.documentElement.dataset.pngText = texts.join('\n')
      }
      if (width === undefined) draw.call(this, message, x, y)
      else draw.call(this, message, x, y, width)
    }
  })
  await ready(page)
  await context.setOffline(true)
  await importText(
    page,
    '2026.12.08\n01:00 1\n04:00 1050000\n05:00 1\n07:00 1090000\n08:00 1\n09:00 820000',
  )
  await link(page, '查看概览').click()
  const measured = region(page, '最后观测')
  const exact = measured.getByRole('button', { name: /理论神力/ })
  await expect(exact).toHaveAttribute('aria-expanded', 'false')
  await exact.press('Enter')
  await expect(measured.getByText('原始神力 551368000000000000')).toBeVisible()
  await exact.press('Space')
  await expect(exact).toHaveAttribute('aria-expanded', 'false')
  await link(page, '记录等级').click()
  await field(page, '等级').fill('980000')
  await field(page, '记录时间').fill('2026-12-08T10:00')
  await page.getByText('战斗信息与秘境（选填）', { exact: true }).click()
  await field(page, '玩家名').fill('晴岚云海')
  await field(page, '玩家 ID').fill('007615832')
  await field(page, '备注（选填）').fill('仅限本人查看')
  await button(page, '保存等级').click()
  await expect(region(page, '刚保存的等级')).toContainText('980,000 级')
  await expect(page.getByRole('heading', { name: /第 3 轮.*晴岚云海/ })).toBeVisible()
  await expect(page.getByText('同轮龄比上轮低 110,000 级')).toBeVisible()
  await link(page, '去计算器填写目标').click()
  await field(page, '目标等级').fill('1000000')
  await field(page, '目标等级').blur()
  await expect(region(page, '最近实测变化')).toContainText('距目标还差 20,000 级')
  await link(page, '概览').click()
  await link(page, '本轮详情').click()
  const report = region(page, '本轮成长')
  await expect(report).toContainText('最近 1 小时升了 16 万级')
  await expect(report).toContainText('新增理论神力 +389.824 T')
  await expect(report).toContainText('距目标还差 20,000 级')
  await report.getByText('查看战报依据').click()
  await expect(report.getByText(/新增理论神力 389,824,000,000,000,000/)).toBeVisible()
  await downloadCard(page, '挂机战报')
  await link(page, '成长回顾').click()
  await expect(region(page, '转生成绩单')).toContainText('比第 1 轮少用 1 小时')
  await downloadCard(page, '转生成绩单')
  await button(page, '长期成长档案').click()
  await expect(region(page, '长期成长档案')).toContainText('7 条实测 · 已记 3 个转生起点')
  await downloadCard(page, '长期成长档案')
  const labels = await page.locator('html').getAttribute('data-png-text')
  for (const title of ['挂机战报', '转生成绩单', '长期成长档案', '389.824 T'])
    expect(labels).toContain(title)
  expect(labels).not.toMatch(/晴岚云海|007615832|仅限本人查看|档位|来源/)
  await noOverflow(page)
})

test('公开历史 17 轮切换图表、核对精确原值，全部周期明细分页和整点对齐联动', async ({
  page,
}, info) => {
  await loadRounds(page)
  await link(page, '成长回顾').click()
  const marks = region(page, '我的成长足迹')
  await expect(marks).toContainText('第 17 轮比第 15 轮少用了 90.1 小时')
  await expect(marks).toContainText('个人最佳 · 第 17 轮 · 71 小时')
  await field(page, '切换里程碑').selectOption('5000000')
  await expect(marks.getByRole('listitem').last()).toContainText('10 小时')
  await marks.getByText('查看记录依据').click()
  await expect(marks).toContainText('首次记到')
  await expect(marks).toContainText('段内拟合')
  await marks.getByText('查看记录依据').click()
  await link(page, '实测曲线').click()
  const pane = region(page, '成长曲线')
  const power = region(page, '理论神力曲线')
  const level = region(page, '等级变化曲线')
  const speed = region(page, '神力增速曲线')
  await expect(power).toContainText('14 条等级记录')
  if (info.project.use.isMobile) {
    await expect(level).toHaveCount(0)
    await expect(speed).toHaveCount(0)
  }
  await pane.getByRole('button', { name: '神力', exact: true }).click()
  await pane.getByRole('button', { name: '收起预测' }).click()
  const area = power.getByRole('group', { name: /理论神力绘图区/ })
  await expect(area.locator('canvas').first()).toBeVisible()
  if (info.project.use.hasTouch) await area.tap()
  else await area.click()
  await expect(power.locator('output')).toContainText('实测')
  await area.press('End')
  await expect(power.locator('output')).toContainText('12,904,900 级')
  await power.getByText('原始观测（14）').click()
  await expect(power.getByText('原始神力 2149136156304649000000')).toBeVisible()
  await pane.getByRole('button', { name: '全部周期' }).click()
  await expect(power).toContainText('335 条等级记录')
  await expect(power.getByRole('listitem')).toHaveCount(20)
  await power.getByRole('button', { name: '下一页', exact: true }).click()
  await expect(power).toContainText('2 / 17')
  await power.getByText('原始观测（335）').click()
  await pane.getByRole('button', { name: '等级', exact: true }).click()
  await expect(power).toHaveCount(0)
  await expect(level).toContainText('335 条等级记录')
  await pane.getByRole('button', { name: '增速', exact: true }).click()
  await expect(speed.locator('canvas').first()).toBeVisible()
  await button(page, '曲线只比较最近两轮').click()
  await pane.getByRole('button', { name: '三图', exact: true }).click()
  await expect(pane.getByLabel('按转生后小时对齐')).toBeChecked()
  for (const panel of [power, level, speed]) {
    await expect(panel.locator('canvas').first()).toBeVisible()
  }
  const comparison = region(page, '同轮龄对比')
  await comparison.getByText('选择轮次（2/17）').click()
  await comparison.getByRole('checkbox', { name: '第 15 轮', exact: true }).check()
  await expect(comparison).toContainText('选择轮次（3/17）')
  await comparison.getByLabel('按 1 小时查看拟合数据').check()
  await comparison
    .getByRole('combobox', { name: '对照基准', exact: true })
    .selectOption({ label: '第 17 轮' })
  await field(page, '比较轮龄（小时）').fill('12')
  await expect(comparison.getByRole('rowheader')).toHaveCount(3)
  await expect(comparison.getByRole('table')).toContainText('转生后 12 h · 相对第 17 轮')
  await level.getByRole('group', { name: /等级变化绘图区/ }).press('ArrowRight')
  await expect(field(page, '比较轮龄（小时）')).toHaveValue('13')
  for (const panel of [power, level, speed]) await expect(panel).toContainText('转生后 13 h')
  await noOverflow(page)
})

test('档案往返保留结束轮次、展开状态、键盘焦点和滚动位置，可从最快用时定位原记录', async ({
  page,
}) => {
  await loadRounds(page)
  await link(page, '成长回顾').click()
  const picker = page.getByRole('combobox', { name: '回顾已结束轮次', exact: true })
  const selection = picker.locator('option:checked')
  await expect(selection).toHaveText('第 16 轮')
  await picker.selectOption({ label: '第 2 轮' })
  const archive = region(page, '长期成长档案')
  const open = button(page, '长期成长档案')
  await open.click()
  await expect(archive).toContainText('335 条实测 · 已记 17 个转生起点')
  const best = archive.getByRole('link', { name: '查看千万级最佳实测，第 17 轮' })
  await expect(best).toBeVisible()
  await button(page, '转生成绩单').click()
  await expect(selection).toHaveText('第 2 轮')
  await open.click()
  const first = button(page, '查看第 1 轮成绩单')
  await expect(first).toHaveCount(0)
  await button(page, '展开全部轮次').click()
  await first.evaluate((e) => e.scrollIntoView({ block: 'center' }))
  const y = await first.evaluate((e) => e.getBoundingClientRect().top)
  await first.press('Enter')
  await expect(picker).toBeFocused()
  await expect(picker).toBeInViewport()
  await expect(selection).toHaveText('第 1 轮')
  await open.click()
  await expect(first).toBeFocused()
  await expect(first).toBeInViewport()
  await expect
    .poll(() => first.evaluate((e, top) => Math.abs(e.getBoundingClientRect().top - top), y))
    .toBeLessThan(6)
  await expect(button(page, '只看最近五轮')).toBeVisible()
  await best.click()
  await expect(page).toHaveURL(/\/records\?record=.+&slot=1#history$/)
  await expect(page.getByRole('article', { name: /^10,374,471 级/ })).toBeVisible()
  await noOverflow(page)
})

test('本轮下降先暂停比较，从战报定位并修正原记录后恢复里程碑和同轮龄比较', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-08T12:00:00+08:00'))
  await importText(
    page,
    '2026.12.08\n00:00 1\n04:00 1050000\n05:00 1\n07:00 1150000\n08:00 900000',
  )
  await link(page, '查看概览').click()
  await link(page, '成长回顾').click()
  const marks = region(page, '我的成长足迹')
  await expect(marks).toContainText('待核对')
  await expect(marks).not.toContainText('少用了')
  await link(page, '本轮详情').click()
  const report = region(page, '本轮成长')
  await expect(report).toContainText('1,150,000 级 → 900,000 级')
  await expect(button(page, '生成挂机战报纪念图')).toHaveCount(0)
  await report.getByRole('link', { name: '核对等级下降' }).click()
  const group = page.getByRole('group', { name: /核对下降.*900,000/ })
  await expect(group).toBeFocused()
  await group.getByRole('button', { name: '核对并编辑' }).click()
  await expect(field(page, '等级')).toHaveValue('900000')
  await field(page, '等级').fill('1160000')
  await button(page, '保存修改').click()
  await expect(region(page, '刚保存的等级')).toContainText('1,160,000 级')
  await link(page, '成长回顾').click()
  await expect(marks).toContainText('第 2 轮比第 1 轮少用了 2.1 小时')
  await expect(marks).toContainText('个人最佳 · 第 2 轮 · 1.3 小时')
  await expect(marks).not.toContainText('待核对')
  await link(page, '本轮详情').click()
  await expect(report).toContainText('最近 1 小时升了 1 万级')
  await page.locator('.ov-same-age > summary').click()
  await expect(region(page, '与上轮同一时刻比')).toContainText('平均升级速度比上轮快')
  await noOverflow(page)
})
