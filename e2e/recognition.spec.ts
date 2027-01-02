import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { test, expect, button, field, region, ready, noOverflow, backup, link } from './tools'

async function offline(page: Page) {
  await ready(page, true)
  await page.context().setOffline(true)
  await page.goto('/calculator')
  await expect(button(page, '识别战斗截图')).toBeEnabled()
  expect(await page.evaluate(() => navigator.onLine)).toBe(false)
}

// Only the rate is inside an OCR region. The large number in the centre
// must not be mistaken for the character level. This PNG has no EXIF date.
async function syntheticImage(page: Page) {
  const encoded = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 1200
    canvas.height = 2400
    const ctx = canvas.getContext('2d')
    if (!ctx) throw Error('无法创建测试图片')
    ctx.fillStyle = '#101522'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.textAlign = 'center'
    ctx.fillStyle = '#fff'
    ctx.font = 'bold 68px Arial, sans-serif'
    ctx.fillText('999999', 600, 1000)
    ctx.font = '36px Arial, sans-serif'
    ctx.fillText('12345', 210, 1375)
    return canvas.toDataURL().split(',')[1]
  })
  return { name: 'sample.png', mimeType: 'image/png', buffer: Buffer.from(encoded, 'base64') }
}

const review = (page: Page) => region(page, '战斗截图识别')
const choose = (page: Page) => field(page, '选择战斗截图')

test('断网首选图，拒绝空文件、取消识别及重选均保留手填值', async ({ page }) => {
  test.setTimeout(65000)
  await offline(page)
  const sample = await syntheticImage(page)
  const draft = field(page, '观测等级')
  await draft.fill('72')
  await button(page, '识别战斗截图').click()
  await choose(page).setInputFiles({ ...sample, buffer: Buffer.alloc(0) })
  await expect(review(page).getByRole('alert')).toContainText('空文件')
  await choose(page).setInputFiles({ ...sample, buffer: Buffer.from('invalid PNG') })
  await expect(review(page).getByRole('alert')).toContainText('无法打开截图', {
    timeout: 30000,
  })
  await expect(draft).toHaveValue('72')
  await choose(page).setInputFiles(sample)
  await button(page, '取消识别').click()
  await expect(review(page)).toHaveCount(0)
  await expect(draft).toHaveValue('72')
  await expect(button(page, '保存本次记录')).toBeEnabled()

  await button(page, '识别战斗截图').click()
  await choose(page).setInputFiles(sample)
  const card = review(page)
  await expect(card.getByText('核对战斗截图')).toBeVisible({ timeout: 30000 })
  await expect(card.getByLabel('角色等级')).toHaveValue('')
  await expect(card.getByLabel('每分钟经验', { exact: true })).toHaveValue('12345')
  await expect(card).toContainText('原始时间取自')
  await expect(draft).toHaveValue('72')
  await expect(button(page, '保存本次记录')).toBeDisabled()
  await card.getByLabel('角色等级').fill('73')
  await expect(card.getByLabel('已核对截图时间')).toHaveCount(0)
  await expect(button(page, '确认填入')).toBeEnabled()
  await noOverflow(page)
  await button(page, '取消').click()
  await expect(review(page)).toHaveCount(0)
  await page.reload()
  await expect(draft).toHaveValue('72')
  await expect(field(page, '每分钟经验收益')).toHaveValue('')
  await expect(page.locator('.account')).toHaveAccessibleName(/，0 条记录$/)
})

const directory = process.env.JOURNAL_OCR_CASES
const photos = ['转生属性截图1.PNG', '转生属性截图2.PNG'].map((name) =>
  join(process.cwd(), 'fixtures', name),
)
const hasPanelPhotos = photos.some((path) => existsSync(path))
if (directory || hasPanelPhotos) test.use({ trace: 'off', screenshot: 'off', video: 'off' })

test.describe('本机转生属性截图', () => {
  test.skip(!hasPanelPhotos, '当前副本没有本机转生截图样例')

  test('离线单图只读可见项，双图顺序不影响五项原值，确认后才回填', async ({ page }) => {
    test.setTimeout(150000)
    await offline(page)
    const table = page.getByRole('table', { name: '五项属性原值和目标' })
    const card = region(page, '转生截图识别')
    const fields = [
      ['经验加成', '经验', '27536'],
      ['攻击力', '攻击力', '22200'],
      ['物法加成', '物理／法术加成', '22200'],
      ['暴击伤害', '暴击伤害', '22200'],
      ['生命值', '生命值', '15382'],
    ] as const
    await button(page, '识别属性截图').click()
    await table.getByLabel('攻击力目标').fill('24000')
    async function check(files: string[], missing: string[] = []) {
      await card.getByLabel('选择转生截图').setInputFiles(files)
      await expect(card.getByText('核对转生截图')).toBeVisible({ timeout: 30000 })
      for (const [name, column, expected] of fields) {
        const preview = card.getByLabel(name + '原值')
        if (missing.includes(name)) {
          await expect(preview).toBeDisabled()
          await expect(preview).toHaveValue('')
        } else {
          await expect(preview).toBeEnabled()
          await expect(preview).toHaveValue(expected)
        }
        await expect(table.getByLabel(column + '原值')).toHaveValue('')
      }
    }
    await check([photos[0]], ['经验加成', '攻击力'])
    await button(page, '重新选图').click()
    await check([photos[1]], ['暴击伤害', '生命值'])
    await button(page, '重新选图').click()
    await check(photos.toReversed())
    await button(page, '重新选图').click()
    await check(photos)
    await noOverflow(page)
    await button(page, '确认填入').click()
    await expect(card).toHaveCount(0)
    await expect(table.getByLabel('经验原值')).toBeFocused()
    for (const [, column, expected] of fields)
      await expect(table.getByLabel(column + '原值')).toHaveValue(expected)
    await expect(table.getByLabel('攻击力目标')).toHaveValue('24000')
    await expect(page.locator('.account')).toHaveAccessibleName(/，0 条记录$/)
    await noOverflow(page)
    await page.reload()
    await expect(table).toBeVisible()
    for (const [, column, expected] of fields)
      await expect(table.getByLabel(column + '原值')).toHaveValue(expected)
  })
})

// The optional directory may contain unrelated images. Never enumerate it.
// Only the seven versioned reference inputs are allowed in this suite.
const examples = [
  { file: 'CA5B9D5A5E323945FCAF976BB422D8E5.PNG', level: '330' },
  { file: 'C7C4EAD52ECED95F3F46F6B33BDEF7FE.PNG', level: '27953' },
  { file: '39274120C2147E226163925101AE194A.PNG', level: '238845' },
  { file: 'DDD3F044E3B5D1A9C2DBFAED974FBBEB.PNG', level: '278856' },
  { file: '271DDBDA6A3A01D4759FEFC5BFF307CA.PNG', level: '937519' },
  { file: '4E08DF7F5B539A5A7DEF3D703C9A173C.PNG', level: '1975014' },
  { file: 'IMG_5704.PNG', level: '13282894' },
] as const

async function reference(directory: string, file: (typeof examples)[number]['file']) {
  const buffer = await readFile(join(directory, file)).catch(() => {
    throw Error('缺少指定的战斗截图测试样本 ' + file)
  })
  return { name: 'battle.png', mimeType: 'image/png', buffer }
}

if (directory)
  test.describe('本机战斗截图样本', () => {
    test('离线核对各阶段等级与经验，重新选择不会写入表单或记录', async ({ page }, info) => {
      const cases = info.project.name === 'chromium' ? examples : [examples[0], examples[6]]
      test.setTimeout(40000 + 30000 * cases.length)
      await offline(page)
      await button(page, '识别战斗截图').click()
      const card = review(page)
      for (const sample of cases) {
        await test.step(sample.level + ' 级', async () => {
          await choose(page).setInputFiles(await reference(directory, sample.file))
          await expect(card.getByText('核对战斗截图')).toBeVisible({ timeout: 30000 })
          await expect(card.getByLabel('角色等级')).toHaveValue(sample.level)
          if (sample.level === '330' || sample.level === '13282894') {
            const early = sample.level === '330'
            await expect(card.getByLabel('每分钟经验', { exact: true })).toHaveValue(
              early ? '92.62' : '62.54',
            )
            await expect(card.getByLabel('经验单位')).toHaveValue(early ? 'M' : 'CC')
          }
          await button(page, '重新选图').click()
          await expect(choose(page)).toBeAttached()
          await expect(field(page, '观测等级')).toHaveValue('')
          await expect(page.locator('.account')).toHaveAccessibleName(/，0 条记录$/)
        })
      }
    })

    test('确认后仅回填，离线重开后保存，再从记录页选择同图不会重复', async ({ page }) => {
      test.setTimeout(100000)
      await offline(page)
      const battle = await reference(directory, 'IMG_5704.PNG')
      await button(page, '识别战斗截图').click()
      await choose(page).setInputFiles(battle)
      const card = review(page)
      const instant = '2026-12-08T22:44:51'
      await expect(card.getByLabel('角色等级')).toHaveValue('13282894', { timeout: 30000 })
      await expect(card.getByLabel('截图时间（Asia/Shanghai）')).toHaveValue(instant)
      await expect(card).toContainText('图片拍摄或创建时间')
      await expect(card.getByLabel('关卡（层）')).toHaveValue('208999')
      await expect(card.getByLabel('经验修正（%）')).toHaveValue('1549444')
      await noOverflow(page)
      await button(page, '确认填入').click()
      await expect(field(page, '观测等级')).toHaveValue('13282894')
      await expect(field(page, '每分钟经验收益')).toHaveValue('62.54')
      await expect(page.locator('.account')).toHaveAccessibleName(/，0 条记录$/)
      await page.reload()
      await expect(field(page, '观测等级')).toHaveValue('13282894')
      await expect(field(page, '观测时间（北京时间）')).toHaveValue(instant)
      await expect(page.getByRole('combobox', { name: '经验单位', exact: true })).toHaveValue(
        'CC',
      )
      await expect(page.locator('.account')).toHaveAccessibleName(/，0 条记录$/)
      await button(page, '保存本次记录').click()
      await expect(page.getByText('本次实测已保存。', { exact: true })).toBeVisible()
      await page.goto('/records')
      const row = page.getByRole('article', { name: /^13,282,894 级/ })
      await expect(row).toContainText('22:44:51')
      await button(page, '截图录入').click()
      await choose(page).setInputFiles({ ...battle, name: 'renamed.png' })
      await expect(card.getByLabel('角色等级')).toHaveValue('13282894', { timeout: 30000 })
      await expect(card).toContainText('同刻不测速')
      await button(page, '确认填入').click()
      await expect(field(page, '等级')).toHaveValue('13282894')
      await button(page, '保存等级').click()
      await expect(page.locator('.toast[role=status]')).toContainText(
        '已有相同记录，未重复保存。',
      )
      await page.reload()
      await expect(row).toHaveCount(1)
      await link(page, '设置').click()
      const data = await backup(page)
      expect(data.observations).toHaveLength(1)
      const [saved] = data.observations
      expect(saved.source).toBe('screenshot')
      expect(saved.level).toBe('13282894')
      expect(saved.time.timestamp).toBe(Date.parse(instant + '+08:00'))
      expect(saved.calculatorReading).toMatchObject({
        experiencePerMinute: '62.54',
        experienceUnit: 'CC',
      })
      expect(saved.screenshotText?.includes('截图 battle.png')).toBe(true)
      expect(JSON.stringify(data).includes('data:image/')).toBe(false)
    })
  })

for (const entry of ['计算器', '记录'] as const) {
  test(entry + '离线选图无拍摄时间，手改为相邻一分钟直接填入和保存', async ({ page }) => {
    await offline(page)
    await field(page, '观测等级').fill('100')
    await field(page, '观测时间（北京时间）').fill('2026-12-01T08:00:00')
    await button(page, '保存本次记录').click()
    await expect(page.locator('.account')).toHaveAccessibleName(/，1 条记录$/)
    if (entry === '记录') await page.goto('/records')
    else await button(page, '记当前等级').click()
    const sample = await syntheticImage(page)
    await button(page, entry === '记录' ? '截图录入' : '识别战斗截图').click()
    await choose(page).setInputFiles(sample)
    const card = review(page)
    await expect(card.getByLabel('角色等级')).toBeVisible({ timeout: 30000 })
    await card.getByLabel('角色等级').fill('120')
    await card.getByLabel('截图时间（Asia/Shanghai）').fill('2026-12-01T08:01:00')
    await expect(card.getByLabel('已核对截图时间')).toHaveCount(0)
    await button(page, '确认填入').click()
    await expect(page.locator('.account')).toHaveAccessibleName(/，1 条记录$/)
    await expect(page.getByLabel('已核对截图时间')).toHaveCount(0)
    await button(page, entry === '记录' ? '保存等级' : '保存本次记录').click()
    await expect(page.locator('.account')).toHaveAccessibleName(/，2 条记录$/)
    await link(page, '设置').click()
    const data = await backup(page)
    expect(data.observations[1]).toMatchObject({
      level: '120',
      source: 'screenshot',
      time: { timestamp: Date.parse('2026-12-01T08:01:00+08:00') },
    })
    expect(data.observations[1].screenshotText).toContain('时间取自')
  })
}
