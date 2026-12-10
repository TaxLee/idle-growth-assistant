import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'

async function downloadBackup(page: Page, slot: string) {
  const pending = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出 JSON 备份' }).click()
  const download = await pending
  expect(download.suggestedFilename()).toContain('档位' + slot)
  return readFile((await download.path())!, 'utf8')
}

async function selectSlot(page: Page, id: string) {
  await page.getByLabel('当前档位').selectOption(id)
  await expect(page.getByRole('banner')).toContainText('档位 ' + id)
  await expect(page.getByLabel('当前档位')).toHaveValue(id)
}

test('单档备份可载入另一档，取消重置保留数据，确认后恢复空档', async ({
  page,
}) => {
  await page.goto('/settings')
  const blank = await downloadBackup(page, '1')
  await page.getByLabel('默认历史与显示时区').selectOption('UTC')
  await page.getByRole('button', { name: '保存默认时区' }).click()
  await expect(page.getByText('已保存默认时区。')).toBeVisible()
  await page.goto('/records')
  await page.getByLabel('历史文本').fill('2026.12.08\n10:02 98765')
  await page.getByRole('button', { name: '预览导入' }).click()
  await page.getByRole('button', { name: '确认导入' }).click()
  await expect(page.getByText(/导入完成/)).toBeVisible()
  await page.getByLabel('等级', { exact: true }).fill('345')
  await page.getByRole('link', { name: '设置', exact: true }).click()
  const backup = await downloadBackup(page, '1')
  const loadFile = () =>
    page.getByLabel('选择备份文件').setInputFiles({
      name: '存档.json',
      mimeType: 'application/json',
      buffer: Buffer.from(backup),
    })
  await loadFile()
  await expect(page.getByRole('heading', { name: '恢复预览' })).toBeVisible()
  // The launcher can serve a newer shell while an older offline worker still controls navigation.
  await page.evaluate(() => {
    document.documentElement.dataset.currentShell = 'launcher'
  })
  await selectSlot(page, '2')
  await expect(page.locator('html')).toHaveAttribute(
    'data-current-shell',
    'launcher',
  )
  await expect(page.getByRole('heading', { name: '恢复预览' })).toHaveCount(0)
  expect(await downloadBackup(page, '2')).toBe(blank)
  await loadFile()
  await page.getByRole('button', { name: '确认恢复' }).click()
  await expect(page.getByText(/恢复完成/)).toBeVisible()
  expect(await downloadBackup(page, '2')).toBe(backup)
  await page.getByRole('link', { name: '记录', exact: true }).click()
  await page.getByLabel('等级', { exact: true }).fill('123456')
  await page.getByRole('button', { name: '保存等级' }).click()
  await expect(page.getByText(/已保存 123,456 级/)).toBeVisible()
  await page.getByRole('link', { name: '设置', exact: true }).click()
  await page.getByLabel('默认历史与显示时区').selectOption('America/New_York')
  await page.getByRole('button', { name: '保存默认时区' }).click()
  await expect(page.getByText('已保存默认时区。')).toBeVisible()
  const second = await downloadBackup(page, '2')
  expect(second).not.toBe(backup)

  const reset = page.getByRole('button', { name: '重置当前档' })
  await reset.click()
  const dialog = page.getByRole('dialog', { name: '重置档位 2？' })
  await dialog.getByRole('button', { name: '取消' }).click()
  expect(await downloadBackup(page, '2')).toBe(second)
  await reset.click()
  await dialog.getByRole('button', { name: '确认重置档位 2' }).click()
  await expect(page.getByRole('link', { name: '添加首条记录' })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute(
    'data-current-shell',
    'launcher',
  )
  await page.getByRole('link', { name: '设置', exact: true }).click()
  expect(await downloadBackup(page, '2')).toBe(blank)
  await selectSlot(page, '1')
  expect(await downloadBackup(page, '1')).toBe(backup)
  await page.goto('/records')
  await expect(page.getByLabel('等级', { exact: true })).toHaveValue('345')
})

test('一个档位的页面数据损坏时仍可切换到其他档位', async ({ page }) => {
  await page.goto('/settings')
  await selectSlot(page, '2')
  await page.evaluate(async () => {
    const open = indexedDB.open('idle-growth-assistant:slot:2')
    await new Promise<void>((resolve, reject) => {
      open.onerror = () => reject(open.error)
      open.onsuccess = () => {
        const database = open.result
        const transaction = database.transaction('workspace', 'readwrite')
        transaction
          .objectStore('workspace')
          .put({ id: 'unknown.field', value: '旧输入' })
        transaction.oncomplete = () => {
          database.close()
          resolve()
        }
        transaction.onerror = () => reject(transaction.error)
      }
    })
  })
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('无法读取本地页面数据')
  await selectSlot(page, '1')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(
    page.getByRole('button', { name: '导出 JSON 备份' }),
  ).toBeEnabled()
})

test('多个标签可各用一档；离线重置同步关闭同档旧预览', async ({
  page,
  context,
}) => {
  await page.goto('/settings')
  await expect(page.getByText(/^离线已就绪/)).toBeVisible()
  const peer = await context.newPage()
  await peer.goto('/settings')
  await selectSlot(peer, '3')
  await peer.getByLabel('恢复方式').selectOption('merge')
  await page.reload()
  await expect(page.getByLabel('当前档位')).toHaveValue('1')
  await expect(page.getByLabel('恢复方式')).toHaveValue('empty')
  await context.setOffline(true)
  const sameSlot = await context.newPage()
  await sameSlot.goto('/settings')
  await expect(sameSlot.getByLabel('当前档位')).toHaveValue('3')
  await expect(sameSlot.getByLabel('恢复方式')).toHaveValue('merge')
  await sameSlot.getByRole('button', { name: '重置当前档' }).click()
  await peer.getByRole('button', { name: '重置当前档' }).click()
  await peer.getByRole('button', { name: '确认重置档位 3' }).click()
  await expect(peer.getByRole('link', { name: '添加首条记录' })).toBeVisible()
  await expect(
    sameSlot.getByRole('link', { name: '添加首条记录' }),
  ).toBeVisible()
  await expect(page.getByLabel('当前档位')).toHaveValue('1')
  await selectSlot(page, '3')
  await expect(page.getByLabel('恢复方式')).toHaveValue('empty')
})

test('切档完成后键盘焦点回到当前档位', async ({ page, browserName }) => {
  await page.goto('/settings')
  const picker = page.getByLabel('当前档位')
  await picker.focus()
  await picker.selectOption('2')
  await expect(page.getByRole('banner')).toContainText('档位 2')
  await expect(picker).toBeFocused()
  const next =
    browserName === 'webkit' && process.platform === 'darwin'
      ? 'Alt+Tab'
      : 'Tab'
  await page.keyboard.press(next)
  await expect(page.getByRole('button', { name: '打开教程' })).toBeFocused()
  await page.reload()
  await expect(picker).toHaveValue('2')
  await expect(picker).not.toBeFocused()
})
