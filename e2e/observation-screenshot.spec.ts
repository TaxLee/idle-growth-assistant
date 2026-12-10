import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'

const directory = 'docs/gameInfo/ocrCase/'
const battle = directory + 'IMG_5704.PNG'
const early = directory + 'CA5B9D5A5E323945FCAF976BB422D8E5.PNG'

test('战斗截图回填观测，保存一次即同步到记录，刷新和重新选择同图不重复', async ({
  page,
  context,
}) => {
  await page.goto('/calculator')
  const records = await context.newPage()
  await records.goto('/records')
  const observation = page.getByRole('region', { name: '观测与经验收益' })
  const save = observation.getByRole('button', { name: '保存本次记录' })
  const level = observation.getByLabel('观测等级')
  const amount = observation.getByLabel('每分钟经验收益')
  const unit = observation.getByLabel('经验单位')
  const time = observation.getByLabel('观测时间（北京时间）')
  const picker = page.waitForEvent('filechooser')
  await observation.getByRole('button', { name: '识别战斗截图' }).click()
  await (await picker).setFiles(battle)
  await expect(level).toHaveValue('13282894', { timeout: 25000 })
  await expect(amount).toHaveValue('62.54')
  await expect(unit).toHaveValue('CC')
  await expect(time).toHaveValue('2026-12-08T22:44:51')
  await expect(records.getByRole('article')).toHaveCount(0)
  await context.setOffline(true)
  await page.reload()
  await expect(amount).toHaveValue('62.54')
  await save.click()
  const row = records.getByRole('article', { name: '等级记录 13,282,894 级' })
  await expect(row).toContainText('22:44:51')
  await expect(row).toContainText('每分钟经验 62.54 CC')
  await observation.getByLabel('选择战斗截图').setInputFiles(battle)
  await expect(observation.getByText('识别完成。')).toBeVisible()
  await save.click()
  await expect(observation.getByText('这次实测已经保存。')).toBeVisible()
  await expect(records.getByRole('article')).toHaveCount(1)

  await observation.getByLabel('选择战斗截图').setInputFiles(early)
  await expect(level).toHaveValue('330', { timeout: 20000 })
  await expect(amount).toHaveValue('92.62')
  await expect(unit).toHaveValue('M')
  await save.click()
  await expect(
    records.getByRole('article', { name: '等级记录 330 级' }),
  ).toContainText('每分钟经验 92.62 M')
  await records.goto('/settings')
  const download = records.waitForEvent('download')
  await records.getByRole('button', { name: '导出 JSON 备份' }).click()
  const result = JSON.parse(
    readFileSync((await (await download).path())!, 'utf8'),
  )
  const original = result.observations.find(
    (o: { level: string }) => o.level === '13282894',
  )
  expect(original.source).toBe('screenshot')
  expect(original.screenshotText).toContain('IMG_5704.PNG')
})

test('截图缺项可手填，识别期间的修改保留，旧经验不会带入新观测', async ({
  page,
}) => {
  await page.goto('/calculator')
  const panel = page.getByRole('region', { name: '观测与经验收益' })
  await panel.getByLabel('每分钟经验收益').fill('99.99')
  const screenshot = await page.evaluate(async (base64) => {
    const image = new Image()
    image.src = 'data:image/png;base64,' + base64
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(image, 0, 0)
    ctx.fillRect(0, image.height * 0.52, image.width * 0.42, image.height * 0.1)
    return canvas.toDataURL('image/png').split(',')[1]
  }, readFileSync(battle).toString('base64'))
  await panel.getByLabel('选择战斗截图').setInputFiles({
    name: '遮挡经验.png',
    mimeType: 'image/png',
    buffer: Buffer.from(screenshot, 'base64'),
  })
  await panel.getByLabel('观测等级').fill('12345')
  await expect(panel.getByText('请补填每分钟经验收益。')).toBeVisible({
    timeout: 25000,
  })
  await expect(panel.getByLabel('观测等级')).toHaveValue('12345')
  await expect(panel.getByLabel('每分钟经验收益')).toBeEmpty()
  await panel.getByLabel('每分钟经验收益').fill('12')
  await panel.getByRole('button', { name: '保存本次记录' }).click()
  await expect(panel.getByText('本次实测已保存。')).toBeVisible()
})

test('计算器保存 1 级时用观测时间开轮，跳过后估计转生前等级，重复保存不再询问', async ({
  page,
}) => {
  await page.goto('/calculator')
  const panel = page.getByRole('region', { name: '观测与经验收益' })
  const level = panel.getByLabel('观测等级')
  const time = panel.getByLabel('观测时间（北京时间）')
  const save = panel.getByRole('button', { name: '保存本次记录' })
  await level.fill('1024')
  await time.fill('2026-11-01T12:00')
  await save.click()
  await expect(panel.getByText('本次实测已保存。')).toBeVisible()
  // The previous round's date was left in the workbook when the player rebirthed.
  await panel.getByLabel('转生时间（北京时间）').fill('2026-10-01T12:00')
  await time.fill('2026-11-02T12:00')
  await level.fill('1')
  await save.click()
  const prompt = page.getByRole('dialog', { name: '转生前是多少级？' })
  await expect(prompt).toBeVisible()
  await expect(prompt).toContainText('1,024')
  await prompt.getByRole('button', { name: '跳过' }).click()
  await expect(prompt).toHaveCount(0)
  await expect(panel.getByLabel('转生时间（北京时间）')).toHaveValue(
    /^2026-11-02T12:00/,
  )
  await page.reload()
  await save.click()
  await expect(panel.getByText('这次实测已经保存。')).toBeVisible()
  await expect(prompt).toHaveCount(0)
  await page.goto('/records')
  await expect(
    page.getByRole('article', { name: '等级记录 1 级' }),
  ).toContainText('1,024')
})
