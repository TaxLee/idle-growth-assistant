import type { Page } from '@playwright/test'

export async function fillWorkbook(page: Page) {
  await page.getByLabel('观测等级', { exact: true }).fill('12601184')
  await page.getByLabel('每分钟经验收益').fill('57.43')
  await page.getByLabel('转生时间（北京时间）').fill('2026-12-02T09:27')
  await page.getByLabel('观测时间（北京时间）').fill('2026-12-08T00:50:12')
  for (const [name, origin, target] of [
    ['经验', '16900', '23140'],
    ['攻击力', '16200', '17800'],
    ['物理／法术加成', '16200', '17800'],
    ['暴击伤害', '16200', '17800'],
    ['其他额外项', '12000', '14000'],
  ]) {
    await page.getByLabel(name + '原值').fill(origin)
    if (name !== '经验') await page.getByLabel(name + '目标').fill(target)
  }
}
