import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
const steps = [
  ['计算器', '用战斗截图记下这次收益'],
  ['计算器', '看看这次加点要花多少神力'],
  ['等级记录', '转生时记一条 1 级'],
  ['成长预测', '离目标等级还有多久？'],
  ['成长预测', '三维什么时候能加到位？'],
  ['成长预测', '继续挂机，还是分几轮转生？'],
  ['本地存档', '离线记，换设备也能接着用'],
] as const

async function backup(page: Page) {
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出 JSON 备份' }).click()
  return readFile((await (await download).path())!, 'utf8')
}

test('新手在空档离线读完每条气泡，各页高亮实际案例，退出仍是原页面', async ({
  page,
  context,
}, info) => {
  test.setTimeout(90_000)
  await page.addInitScript(() => {
    if (location.pathname !== '/tutorial.html') return
    for (const [api, methods] of [
      [IDBFactory.prototype, ['open', 'deleteDatabase']],
      [Storage.prototype, ['setItem', 'removeItem', 'clear']],
    ] as const) {
      for (const method of methods)
        Object.defineProperty(api, method, {
          value: () => {
            document.documentElement.dataset.storageAttempt = method
            throw new Error('教学案例意外访问本地存储：' + method)
          },
        })
    }
  })
  await page.goto('/overview')
  const launch = page.getByRole('button', { name: '打开教程' })
  const tutorial = page.getByRole('region', { name: '第一次用成长助手' })
  await expect(tutorial).toBeVisible()
  await expect
    .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller))
    .toBe(true)
  await context.setOffline(true)
  await launch.scrollIntoViewIfNeeded()
  const scroll = await page.evaluate(() => scrollY)
  await launch.click()
  const dialog = page.getByRole('dialog', { name: '使用教程' })
  const frame = dialog.frameLocator('iframe')
  const bubble = frame.getByRole('complementary', { name: '当前步骤说明' })
  const previous = bubble.getByRole('button', { name: '上一步', exact: true })
  const next = bubble.getByRole('button', { name: '下一步', exact: true })
  await expect(previous).toBeDisabled()
  const target = frame.locator('.case-target')
  for (const [i, [chapter, title]] of steps.entries()) {
    await expect(bubble.locator('option:checked')).toHaveText(chapter)
    await expect(bubble.getByRole('heading')).toHaveText(title)
    await expect(bubble.locator('.case-counter')).toHaveText(
      `第 ${i + 1} / 7 步`,
    )
    await expect(target, title).toBeInViewport()
    await expect(frame.locator('.case-screen')).toHaveAttribute('inert', '')
    if (i === 0) {
      await expect(
        target.getByText('识别战斗截图', { exact: true }),
      ).toBeVisible()
      await expect(
        target.getByText('保存本次记录', { exact: true }),
      ).toBeVisible()
      await page.screenshot({ path: info.outputPath('case-calculator.png') })
    } else if (i === 1) {
      await expect(
        target.getByText('识别属性截图', { exact: true }),
      ).toBeVisible()
      await expect(
        target.locator('input[aria-label="攻击力目标"]'),
      ).toHaveValue('17800')
      await expect(target.locator('.attribute-quote').first()).toContainText(
        /涨幅.*%/,
      )
    } else if (i === 2) {
      await expect(target.getByLabel('等级', { exact: true })).toHaveValue('1')
    } else if (i === 3) {
      await expect(target).toContainText('预计到达时间')
      await expect(target).toContainText(/实测后 24 小时.*预计 [0-9,]+ 级/)
    } else if (i === 4) {
      await expect(target).toContainText(/最低结算等级 [0-9,]+ 级/)
      await expect(target).toContainText('建议')
    } else if (i === 5) {
      await expect(target).toContainText('按日程合计')
    } else {
      await expect(
        target.getByText('导出 JSON 备份', { exact: true }),
      ).toBeVisible()
      await expect(target.getByText('载入存档', { exact: true })).toBeVisible()
    }
    if (i < steps.length - 1) await next.click()
  }
  expect(
    await frame.locator('html').getAttribute('data-storage-attempt'),
  ).toBeNull()
  await bubble.getByRole('button', { name: '完成教程' }).click()
  await expect(page).toHaveURL('/overview')
  await expect(tutorial).toBeVisible()
  await expect(launch).toBeFocused()
  expect(Math.abs((await page.evaluate(() => scrollY)) - scroll)).toBeLessThan(
    3,
  )
  await expect(page.getByRole('link', { name: '添加首条记录' })).toBeVisible()
  await page.getByRole('link', { name: '设置', exact: true }).click()
  const saved = JSON.parse(await backup(page))
  for (const key of [
    'events',
    'observations',
    'sources',
    'deletions',
    'workspace',
  ])
    expect(saved[key]).toEqual([])
})

test('设置可重复学习，前后翻条和跳页保留原档、草稿、筛选、未提交的界面和其他档', async ({
  page,
}) => {
  await page.goto('/records')
  await page.getByLabel('历史文本').fill('2026.12.08\n10:02 321')
  await page.getByRole('button', { name: '预览导入' }).click()
  await page.getByRole('button', { name: '确认导入' }).click()
  await expect(page.getByText(/导入完成/)).toBeVisible()
  await page.getByRole('link', { name: '设置', exact: true }).click()
  const first = await backup(page)
  await page.getByLabel('当前档位').selectOption('2')
  await page.getByRole('link', { name: '记录', exact: true }).click()
  await page.getByLabel('等级', { exact: true }).fill('789')
  await page.getByRole('link', { name: '设置', exact: true }).click()
  await page.getByLabel('恢复方式').selectOption('merge')
  const second = await backup(page)
  await page.getByLabel('默认历史与显示时区').selectOption('America/New_York')
  await page.getByLabel('选择备份文件').setInputFiles({
    name: 'player.json',
    mimeType: 'application/json',
    buffer: Buffer.from(first),
  })
  await expect(page.getByRole('heading', { name: '恢复预览' })).toBeVisible()
  const url = page.url()
  const launch = page.getByRole('button', { name: '打开教程' })
  for (let run = 0; run < 2; run++) {
    await launch.click()
    const frame = page.frameLocator('iframe[title="玩家等级记录示例"]')
    const bubble = frame.getByRole('complementary', { name: '当前步骤说明' })
    const heading = bubble.getByRole('heading')
    await expect(heading).toHaveText(steps[0][1])
    await bubble.getByRole('combobox').selectOption({ label: '成长预测' })
    await expect(heading).toHaveText(steps[3][1])
    await bubble.getByRole('button', { name: '上一步' }).click()
    await expect(heading).toHaveText(steps[2][1])
    await bubble.getByRole('button', { name: '下一步' }).click()
    await expect(heading).toHaveText(steps[3][1])
    await bubble.getByRole('combobox').selectOption({ label: '本地存档' })
    await expect(heading).toHaveText(steps[6][1])
    if (run === 0)
      await bubble.getByRole('button', { name: '完成教程' }).press('Escape')
    else await page.getByRole('button', { name: '退出教程' }).click()
    await expect(launch).toBeFocused()
    await expect(page).toHaveURL(url)
    await expect(page.getByLabel('当前档位')).toHaveValue('2')
    await expect(page.getByLabel('默认历史与显示时区')).toHaveValue(
      'America/New_York',
    )
    await expect(page.getByRole('heading', { name: '恢复预览' })).toBeVisible()
  }
  expect(await backup(page)).toBe(second)
  await page.getByLabel('当前档位').selectOption('1')
  expect(await backup(page)).toBe(first)
})
