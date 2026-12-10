import { expect, test } from '@playwright/test'
import { existsSync, readFileSync } from 'node:fs'

const sample = (id: number) =>
  'docs/gameInfo/ocrCase/转生属性case' + id + '.PNG'

test('转生属性实图在本机回填，滚动缺项、手动修改和离线重开保留原值', async ({
  page,
  context,
}) => {
  test.skip(
    [1, 2, 3, 4].some((id) => !existsSync(sample(id))),
    '需要本机转生属性截图样本',
  )
  test.setTimeout(120_000)
  await page.goto('/calculator')
  await expect
    .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller))
    .toBe(true)
  const files = page.getByLabel('选择转生属性截图')
  const attack = page.getByLabel('攻击力原值', { exact: true })
  const bonus = page.getByLabel('物理／法术加成原值', { exact: true })
  const crit = page.getByLabel('暴击伤害原值', { exact: true })
  const exp = page.getByLabel('经验原值', { exact: true })
  const other = page.getByLabel('其他额外项原值', { exact: true })
  await exp.fill('41')
  await other.fill('42')
  await context.setOffline(true)
  const openPicker = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: '识别属性截图' }).click()
  await (await openPicker).setFiles(sample(1))
  await expect(page.getByText(/识别资源尚未就绪/)).toBeVisible()
  await context.setOffline(false)

  await files.setInputFiles(sample(1))
  await expect(attack).toHaveValue('3148', { timeout: 20000 })
  await expect(bonus).toHaveValue('3148')
  await expect(crit).toHaveValue('3096')
  await expect(page.getByText(/已填入 3 项属性/)).toBeVisible()
  await expect(exp).toHaveValue('41')
  await expect(other).toHaveValue('42')
  await context.setOffline(true)
  await page.reload()

  await crit.fill('73')
  await files.setInputFiles(sample(2))
  await expect(page.getByText(/请补填/)).toBeVisible()
  await expect(crit).toHaveValue('73')
  await files.setInputFiles(sample(4))
  await expect(attack).toHaveValue('17000')
  await expect(bonus).toHaveValue('17000')
  await expect(crit).toHaveValue('73')
  await files.setInputFiles([sample(3), sample(4)])
  await attack.fill('819')
  await expect(crit).toHaveValue('17000', { timeout: 20000 })
  await expect(attack).toHaveValue('819')
  await expect(page.getByText(/已保留手填的攻击力/)).toBeVisible()
  await page.reload()
  await expect(attack).toHaveValue('819')
  await expect(exp).toHaveValue('41')
  await expect(other).toHaveValue('42')

  // Construct a mage panel from the real glyphs: swap only the two blue bonus
  // readings. Keep the physical crit much larger to catch choosing max(crit).
  const mageData = await page.evaluate(
    async (base64) => {
      const image = new Image()
      image.src = 'data:image/png;base64,' + base64
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(image, 0, 0)
      for (const [sourceY, destY] of [
        [1602, 1749],
        [1749, 1602],
      ]) {
        ctx.drawImage(image, 279, sourceY, 198, 43, 279, destY, 198, 43)
      }
      return canvas.toDataURL('image/png').split(',')[1]
    },
    readFileSync(sample(1)).toString('base64'),
  )
  await files.setInputFiles({
    name: '法术测试.png',
    mimeType: 'image/png',
    buffer: Buffer.from(mageData, 'base64'),
  })
  await expect(crit).toHaveValue('100', { timeout: 20000 })
  await expect(attack).toHaveValue('3148')
  await expect(bonus).toHaveValue('3148')
  await expect(page.getByText('截图识别来源')).toHaveCount(0)
  await attack.fill('3149')
  await attack.fill('3148')
  await page.getByLabel('观测等级').fill('1000')
  await page.getByLabel('观测时间（北京时间）').fill('2026-12-08T18:00')
  await page.getByRole('button', { name: '保存本次记录' }).click()
  await expect(page.getByText('本次实测已保存。')).toBeVisible()
  await page.goto('/records')
  const saved = page.getByRole('article', { name: '等级记录 1,000 级' })
  await expect(saved).toBeVisible()
  await expect(saved.getByRole('button', { name: '查看来源' })).toHaveCount(0)
  await page.goto('/settings')
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出 JSON 备份' }).click()
  const backup = JSON.parse(
    readFileSync((await (await download).path())!, 'utf8'),
  )
  const evidence = backup.observations[0].attributeOcr
  expect(evidence.bonus.text).toContain('取法术加成 ÷ 1.25，原值 3148')
  expect(evidence.crit.text).toContain('法术测试.png · 法术暴击伤害 100.00%')
  expect(evidence.attack).toBeUndefined()
})
