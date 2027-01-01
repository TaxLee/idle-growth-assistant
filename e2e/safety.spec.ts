import { readFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { receiptFixture } from '../scripts/receipt-fixture.mjs'
import {
  at,
  backup,
  button,
  expect,
  field,
  link,
  record,
  region,
  restore,
  selectSlot,
  test,
} from './tools'

async function sourceBackup(page: Page) {
  await page.goto('/calculator')
  await record(page, '731', at('10:00'))
  await link(page, '设置').click()
  return backup(page)
}

async function preview(
  page: Page,
  source: Awaited<ReturnType<typeof backup>>,
  mode: 'empty' | 'merge',
) {
  await field(page, '恢复方式').selectOption(mode)
  await field(page, '选择备份文件').setInputFiles({
    name: 'temporary.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(source)),
  })
  await expect(region(page, '恢复预览')).toContainText('新增 1 条')
  await expect(button(page, '确认恢复')).toBeEnabled()
}

test('a second tab changing the destination invalidates the open restore preview', async ({
  page,
  context,
}) => {
  const source = await sourceBackup(page)
  await selectSlot(page, '2')
  await preview(page, source, 'empty')
  const panel = region(page, '恢复预览')
  const tab = await context.newPage()
  await tab.goto('/settings')
  await expect(field(tab, '当前档位')).toHaveValue('2')
  await tab.getByText('默认时区', { exact: true }).click()
  await tab
    .getByRole('combobox', { name: '默认历史与显示时区', exact: true })
    .selectOption('UTC')
  await button(tab, '保存默认时区').click()
  await expect(region(tab, '存档管理')).toContainText('已保存默认时区')
  await expect(panel.getByRole('alert')).toContainText('请重新选择文件核对')
  await expect(button(page, '确认恢复')).toHaveCount(0)
  await panel.getByRole('button', { name: '取消' }).click()
  const untouched = await backup(page)
  expect(untouched.settings.timeZone).toBe('UTC')
  expect(untouched.observations).toEqual([])
  await tab.close()
  await restore(page, source, 'merge', 1)
  const merged = await backup(page)
  expect(merged.settings.timeZone).toBe('UTC')
  expect(merged.observations).toEqual(source.observations)
})

test('conflicting calculator goals survive reload until the older tab explicitly accepts the stored draft', async ({
  page,
  context,
}) => {
  await page.goto('/calculator')
  const goal = field(page, '目标等级')
  await goal.fill('7012345')
  const tab = await context.newPage()
  await tab.goto('/calculator')
  const other = field(tab, '目标等级')
  await expect(other).toHaveValue('7012345')
  await other.fill('8123456')
  const conflict = button(page, '读取最新草稿')
  await expect(conflict).toBeVisible()
  await expect(goal).toHaveValue('7012345')
  await page.reload()
  await expect(conflict).toBeVisible()
  await expect(goal).toHaveValue('7012345')
  await expect(other).toHaveValue('8123456')
  await conflict.click()
  await expect(conflict).toHaveCount(0)
  await expect(goal).toHaveValue('8123456')
  await tab.close()
  await page.reload()
  await expect(goal).toHaveValue('8123456')
})

test('a draft-only change after opening the reset dialog cancels the old confirmation', async ({
  page,
  context,
}) => {
  const source = await sourceBackup(page)
  await page.getByText('危险操作', { exact: true }).click()
  await button(page, '重置当前档').click()
  const confirm = button(page, '确认重置档位 1')
  await expect(confirm).toBeVisible()
  const tab = await context.newPage()
  await tab.goto('/calculator')
  await field(tab, '目标等级').fill('9321456')
  await link(tab, '设置').click()
  const changed = await backup(tab)
  expect(changed.observations).toEqual(source.observations)
  expect(changed.drafts).not.toEqual(source.drafts)
  await confirm.click()
  await expect(page.locator('.settings-risk').getByRole('alert')).toContainText(
    '重置已取消。本档或草稿已更新',
  )
  await tab.close()
  await page.reload()
  expect(await backup(page)).toEqual(changed)
  await link(page, '计算器').click()
  await expect(field(page, '目标等级')).toHaveValue('9321456')
})

test('aborting a merge after writing its new content rolls back the whole slot and allows a fresh retry', async ({
  page,
}) => {
  const source = await sourceBackup(page)
  await selectSlot(page, '2')
  await link(page, '计算器').click()
  await record(page, '417', at('09:00'))
  await link(page, '设置').click()
  const before = await backup(page)
  await preview(page, source, 'merge')
  // Interrupt just this page's pending commit, after the content and draft
  // writes have succeeded but while the final revision update is pending.
  const probe = await page.evaluateHandle(() => {
    const put = IDBObjectStore.prototype.put
    const result = { interrupted: false }
    let staged: IDBTransaction | undefined
    IDBObjectStore.prototype.put = function (
      this: IDBObjectStore,
      ...args: Parameters<IDBObjectStore['put']>
    ) {
      const request = put.apply(this, args)
      const tx = this.transaction
      if (tx.mode === 'readwrite' && this.name === 'content') {
        request.addEventListener('success', () => {
          staged = tx
        })
      }
      if (tx === staged && this.name === 'control') {
        IDBObjectStore.prototype.put = put
        tx.abort()
        result.interrupted = true
      }
      return request
    }
    return result
  })
  await button(page, '确认恢复').click()
  await expect(region(page, '本地备份').getByRole('alert')).toContainText('恢复已取消')
  expect(await probe.jsonValue()).toEqual({ interrupted: true })
  await page.reload()
  expect(await backup(page)).toEqual(before)
  await restore(page, source, 'merge', 1)
  const after = await backup(page)
  expect(after.observations.map((row) => row.level).sort()).toEqual(['417', '731'])
  expect(after.drafts).toEqual(before.drafts)
})

test('resetting a temporary slot offers cancel and backup first, then clears only that slot and its feedback', async ({
  page,
}) => {
  const original = await sourceBackup(page)
  const message = page.getByRole('textbox', { name: '反馈内容', exact: true })
  await page.getByText('问题反馈与改进建议', { exact: true }).click()
  await message.fill('第一档反馈')
  await selectSlot(page, '3')
  await page.getByText('问题反馈与改进建议', { exact: true }).click()
  await expect(message).toHaveValue('')
  await link(page, '计算器').click()
  await record(page, '846', at('11:00'))
  await link(page, '设置').click()
  await page.getByText('问题反馈与改进建议', { exact: true }).click()
  await message.fill('临时档反馈')
  await page.getByText('危险操作', { exact: true }).click()
  const reset = button(page, '重置当前档')
  await reset.click()
  const dialog = page.getByRole('dialog', { name: '重置档位 3？' })
  await expect(dialog).toContainText('1 条等级记录')
  await expect(dialog).toContainText('重置无法撤销')
  await dialog.getByRole('button', { name: '取消' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(message).toHaveValue('临时档反馈')
  await reset.click()
  const download = page.waitForEvent('download')
  await button(page, '先备份并退出').click()
  const text = await readFile(await (await download).path(), 'utf8')
  expect(text).not.toContain('临时档反馈')
  await expect(dialog).toHaveCount(0)
  await expect(region(page, '本地备份')).toContainText('备份已生成')
  const kept = await backup(page)
  expect(kept.observations.map((row) => row.level)).toEqual(['846'])
  expect(JSON.parse(text)).toEqual(kept)

  await reset.click()
  await button(page, '确认重置档位 3').click()
  await expect(page.locator('.toast[role=status]')).toContainText('已重置档位 3')
  await expect(page).toHaveURL(/\/overview$/)
  await link(page, '设置').click()
  await page.getByText('问题反馈与改进建议', { exact: true }).click()
  await expect(message).toHaveValue('')
  await expect(region(page, '本地备份')).toContainText('暂无生成记录')
  const cleared = await backup(page)
  expect(cleared).toMatchObject({ observations: [], entries: [] })
  expect(cleared.drafts).toEqual({})
  await selectSlot(page, '1')
  await expect(message).toHaveValue('第一档反馈')
  expect(await backup(page)).toEqual(original)
})

test('离线预览大备份切换合并方式，确认前保留原档，恢复后完整回读长草稿', async ({
  page,
  context,
}) => {
  const source = await sourceBackup(page)
  const long = '本机'.repeat(280000)
  source.drafts.review = long
  await selectSlot(page, '2')
  await expect(region(page, '安装与离线')).toContainText('截图识别可离线使用', {
    timeout: 25000,
  })
  await context.setOffline(true)
  await preview(page, source, 'empty')
  await field(page, '恢复方式').selectOption('merge')
  await expect(region(page, '恢复预览')).toContainText('新增 1 条')
  await expect(page.locator('.account')).toContainText('0 条记录')
  await region(page, '恢复预览').getByRole('button', { name: '取消' }).click()
  const untouched = await backup(page)
  expect(untouched.observations).toHaveLength(0)
  expect(untouched.drafts.review).toBeUndefined()
  await preview(page, source, 'merge')
  await button(page, '确认恢复').click()
  await expect(page.locator('.account')).toContainText('1 条记录')
  await page.reload()
  const actual = await backup(page)
  expect(actual.observations).toEqual(source.observations)
  expect(actual.drafts.review === long).toBe(true)
})

test('离线恢复 350 份旧预测，第二页落盘后中断仍保留原档，重试后重开能读回全部签发输入', async ({
  page,
  context,
}) => {
  const first = await sourceBackup(page)
  await selectSlot(page, '2')
  await expect(region(page, '安装与离线')).toContainText('截图识别可离线使用', {
    timeout: 25000,
  })
  await context.setOffline(true)
  const before = await backup(page)
  const content = receiptFixture(350)
  const original = JSON.parse(content) as typeof before
  await field(page, '恢复方式').selectOption('empty')
  await field(page, '选择备份文件').setInputFiles({
    name: '350.json',
    mimeType: 'application/json',
    buffer: Buffer.from(content),
  })
  await expect(region(page, '恢复预览')).toContainText('新增 350 条')
  const probe = await page.evaluateHandle(() => {
    const put = IDBObjectStore.prototype.put
    const result = { completed: 0, aborted: false, oneTransaction: true }
    let first: IDBTransaction | undefined
    IDBObjectStore.prototype.put = function (
      this: IDBObjectStore,
      ...args: Parameters<IDBObjectStore['put']>
    ) {
      const request = put.apply(this, args)
      if (this.name === 'content') {
        const tx = this.transaction
        first ??= tx
        if (first !== tx) result.oneTransaction = false
        request.addEventListener('success', () => {
          if (++result.completed !== 2) return
          IDBObjectStore.prototype.put = put
          tx.abort()
          result.aborted = true
        })
      }
      return request
    }
    return result
  })
  await button(page, '确认恢复').click()
  await expect(region(page, '本地备份').getByRole('alert')).toContainText('恢复已取消')
  expect(await probe.jsonValue()).toEqual({ completed: 2, aborted: true, oneTransaction: true })
  await page.reload()
  expect(await backup(page)).toEqual(before)
  await restore(page, original, 'empty', 350)
  await page.reload()
  const after = await backup(page)
  expect(after.observations).toEqual(original.observations)
  expect(after.validationRuns).toHaveLength(350)
  expect(JSON.stringify(after.validationRuns) === JSON.stringify(original.validationRuns)).toBe(
    true,
  )
  await selectSlot(page, '1')
  expect(await backup(page)).toEqual(first)
})

async function pendingLevel(page: Page, mode: 'empty' | 'merge', blocked = false, peer?: Page) {
  // A and B share the test clock, their IndexedDB and nothing from a real profile.
  await page.clock.install({ time: new Date('2027-01-01T08:00:00+08:00') })
  const source = await sourceBackup(page)
  await selectSlot(page, '2')
  await preview(page, source, mode)
  const a = await page.context().newPage()
  if (blocked)
    await a.addInitScript(() => {
      Object.defineProperty(window, 'sessionStorage', {
        get() {
          throw new DOMException('Disabled', 'SecurityError')
        },
      })
    })
  await a.goto('/calculator')
  await expect(a.locator('.account')).toContainText('档位 2')
  const level = field(a, '观测等级')
  await expect(level).toHaveValue('')
  if (peer) {
    await peer.goto('/calculator')
    await expect(field(peer, '观测等级')).toHaveValue('')
  }
  await page.clock.pauseAt(new Date('2027-01-01T08:10:00+08:00'))
  await level.fill('7654321')
  await page.clock.runFor(60)
  await expect(level).toHaveValue('7654321')
  if (!blocked)
    expect(await a.evaluate(() => sessionStorage.getItem('growth-next:editing:2:0'))).toContain(
      '7654321',
    )
  await expect(button(page, '确认恢复')).toBeEnabled()
  return { a, level, source }
}

async function finishRestore(page: Page, a: Page) {
  await button(page, '确认恢复').click()
  await expect(page.locator('.account')).toContainText('1 条记录')
  await page.clock.runFor(30) // Deliver Dexie's subscription before the 120 ms write.
  await expect(a.locator('.account')).toContainText('1 条记录')
  await page.clock.runFor(500)
  await page.clock.resume()
}

for (const mode of ['empty', 'merge'] as const) {
  test('跨页未提交等级只供查看，不写回新档 · ' + mode, async ({ page }) => {
    const { a, level, source } = await pendingLevel(page, mode)
    await finishRestore(page, a)
    await expect(level).not.toHaveValue('7654321')
    await expect(button(page, '查看旧输入')).toHaveCount(0)
    const restored = await backup(page)
    expect(restored.observations).toEqual(source.observations)
    expect(JSON.stringify(restored)).not.toContain('7654321')
    const view = button(a, '查看旧输入')
    await expect(view).toBeVisible({ timeout: 2500 })
    await expect(a.getByText('7654321', { exact: true })).toHaveCount(0)
    await level.fill('8888888')
    await expect
      .poll(() => a.evaluate(() => sessionStorage.getItem('growth-next:editing:2:1')))
      .toBeNull()
    await a.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (text: string) => {
            document.title = text
          },
        },
      })
    })
    await view.click()
    const dialog = a.getByRole('dialog', { name: '档位 2 · 恢复前的输入' })
    await expect(dialog.getByRole('textbox', { name: '观测等级', exact: true })).toHaveValue(
      '7654321',
    )
    await expect(
      dialog.getByRole('textbox', { name: '观测等级', exact: true }),
    ).not.toBeEditable()
    await button(a, '复制观测等级').click()
    await expect(a).toHaveTitle('7654321')
    await dialog.getByRole('button', { name: '关闭' }).click()
    await expect(level).toHaveValue('8888888')
    await a.reload()
    await expect(level).toHaveValue('8888888')
    await view.click()
    await button(a, '丢弃旧输入').click()
    await expect(view).toHaveCount(0)
    await a.reload()
    await expect(level).toHaveValue('8888888')
    await expect(view).toHaveCount(0)
    expect(JSON.stringify(await backup(page))).not.toContain('7654321')
  })
}

test('跨页未提交输入在会话存储不可用时仅供本页临时核对', async ({ page }) => {
  const { a, level } = await pendingLevel(page, 'merge', true)
  await finishRestore(page, a)
  await expect(level).not.toHaveValue('7654321')
  await expect(a.getByText(/刷新后将丢失/)).toBeVisible()
  await button(a, '查看旧输入').click()
  const dialog = a.getByRole('dialog')
  await a.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }))
  await button(a, '复制观测等级').click()
  await expect(dialog).toContainText('手动复制')
  await expect(dialog.getByRole('textbox', { name: '观测等级', exact: true })).toHaveValue(
    '7654321',
  )
  await a.reload()
  await expect(level).not.toHaveValue('7654321')
  await expect(button(a, '查看旧输入')).toHaveCount(0)
  expect(JSON.stringify(await backup(page))).not.toContain('7654321')
})

test('跨页未提交输入在切档时隔离，重置后关闭正在查看的旧输入并清除本档临时值', async ({
  page,
}) => {
  const { a, level } = await pendingLevel(page, 'empty')
  await finishRestore(page, a)
  const view = button(a, '查看旧输入')
  await expect(view).toBeVisible()
  await link(a, '设置').click()
  await selectSlot(a, '1')
  await expect(view).toHaveCount(0)
  await selectSlot(a, '2')
  await view.click()
  const dialog = a.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await page.getByText('危险操作', { exact: true }).click()
  await button(page, '重置当前档').click()
  await button(page, '确认重置档位 2').click()
  await expect(a.locator('.account')).toContainText('0 条记录')
  await expect(dialog).toHaveCount(0)
  await expect(view).toHaveCount(0)
  expect(await a.evaluate(() => JSON.stringify(sessionStorage))).not.toContain('7654321')
  await a.reload()
  await link(a, '计算器').click()
  await expect(level).toHaveValue('')
  await expect(view).toHaveCount(0)
})

test('跨页未提交等级遇到直接重置，清除旧输入且不留入口', async ({ page }) => {
  const { a, level } = await pendingLevel(page, 'empty')
  await region(page, '恢复预览').getByRole('button', { name: '取消' }).click()
  await page.getByText('危险操作', { exact: true }).click()
  await button(page, '重置当前档').click()
  await button(page, '确认重置档位 2').click()
  await expect(page).toHaveURL(/\/overview$/)
  await page.clock.resume()
  await expect(level).toHaveValue('')
  await expect(button(a, '查看旧输入')).toHaveCount(0)
  expect(await a.evaluate(() => JSON.stringify(sessionStorage))).not.toContain('7654321')
})

test('跨页未提交输入遇到取消恢复或无变化合并，继续正常保存和切档', async ({ page }) => {
  const { a, level } = await pendingLevel(page, 'merge')
  await region(page, '恢复预览').getByRole('button', { name: '取消' }).click()
  const before = await backup(page)
  expect(before.drafts).toEqual({})
  await field(page, '选择备份文件').setInputFiles({
    name: 'same.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(before)),
  })
  await expect(region(page, '恢复预览')).toContainText(/没有变化|无需改动/)
  await expect(button(page, '确认恢复')).toHaveCount(0)
  await region(page, '恢复预览').getByRole('button', { name: '关闭' }).click()
  await page.clock.resume()
  await link(a, '设置').click()
  await selectSlot(a, '1')
  await selectSlot(a, '2')
  await link(a, '计算器').click()
  await expect(level).toHaveValue('7654321')
  await expect(button(a, '查看旧输入')).toHaveCount(0)
  expect((await backup(page)).drafts.calculator).toContain('7654321')
})

test('跨页未提交输入过期时关闭弹窗，刷新后不再显示', async ({ page }) => {
  const { a, level } = await pendingLevel(page, 'merge')
  await finishRestore(page, a)
  const view = button(a, '查看旧输入')
  await view.click()
  await expect(a.getByRole('dialog')).toBeVisible()
  await page.clock.fastForward(30 * 60_000)
  await expect(a.getByRole('dialog')).toHaveCount(0)
  await expect(view).toHaveCount(0)
  expect(await a.evaluate(() => JSON.stringify(sessionStorage))).not.toContain('7654321')
  await a.reload()
  await expect(level).not.toHaveValue('7654321')
  await expect(view).toHaveCount(0)
})

test('跨页未提交输入同时编辑同一等级，各页只能查看自己的值', async ({ page }) => {
  const c = await page.context().newPage()
  const { a, level } = await pendingLevel(page, 'merge', false, c)
  const third = field(c, '观测等级')
  await expect(third).toHaveValue('')
  await third.fill('6666666')
  await finishRestore(page, a)
  await expect(c.locator('.account')).toContainText('1 条记录')
  for (const [tab, value] of [
    [a, '7654321'],
    [c, '6666666'],
  ] as const) {
    await button(tab, '查看旧输入').click()
    const dialog = tab.getByRole('dialog')
    await expect(dialog.getByRole('textbox', { name: '观测等级', exact: true })).toHaveValue(
      value,
    )
    await button(tab, '丢弃旧输入').click()
  }
  await expect(level).not.toHaveValue('7654321')
  await expect(third).not.toHaveValue('6666666')
  expect(JSON.stringify(await backup(page))).not.toMatch(/7654321|6666666/)
})
