import { expect, type Page } from '@playwright/test'

export async function mergeLegacyRealm(
  page: Page,
  realmName: string,
  at: string,
) {
  const timeZone = 'Asia/Shanghai'
  const time =
    at.length === 10
      ? { precision: 'date', date: at, timeZone }
      : { precision: 'minute', timestamp: Date.parse(at + '+08:00'), timeZone }
  const backup = {
    schemaVersion: 7,
    observations: [],
    events: [
      {
        id: 'legacy-realm-' + at,
        source: 'manual',
        sequence: 1,
        type: 'realm_change',
        realmName,
        time,
      },
    ],
    balances: [],
    sources: [],
    workspace: [],
    deletions: [],
    settings: { timeZone },
  }
  await page.goto('/settings')
  await page.getByLabel('恢复方式').selectOption('merge')
  await page.getByLabel('选择备份文件').setInputFiles({
    name: '旧档秘境.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(backup)),
  })
  await page.getByRole('button', { name: '确认恢复' }).click()
  await expect(page.getByText(/恢复完成/)).toBeVisible()
}
