import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'

async function schedule(page: Page) {
  await page
    .getByRole('navigation', { name: '主导航' })
    .getByRole('link', { name: '预测', exact: true })
    .click()
  await page.getByRole('link', { name: '日程规划', exact: true }).click()
}
test('RP-10 断网冷开日程，90 天比较、逐轮账目、分别达标、实际转生与跨档重算', async ({
  page,
  context,
}) => {
  const now = new Date('2026-12-08T10:02:00+08:00')
  await page.clock.setFixedTime(now)
  await page.goto('/settings')
  await expect(page.getByText(/^离线已就绪/)).toBeVisible()
  await context.setOffline(true)
  const offline = await context.newPage()
  await page.close()
  await offline.clock.setFixedTime(now)
  expect(
    (await offline.goto('/forecast?view=schedule'))?.fromServiceWorker(),
  ).toBe(true)
  await expect(
    offline.getByText('先记录本档等级，再到计算器填写三维原值。'),
  ).toBeVisible()
  await offline.getByRole('link', { name: '补记等级' }).click()
  await offline.getByLabel('等级', { exact: true }).fill('1000000')
  await offline.getByRole('button', { name: '保存等级', exact: true }).click()
  await expect(
    offline.getByRole('article', { name: '等级记录 1,000,000 级' }),
  ).toBeVisible()
  await offline.goto('/calculator')
  for (const name of ['攻击力', '暴击伤害', '物理／法术加成'])
    await offline.getByLabel(name + '原值').fill('0')
  await schedule(offline)
  await expect(offline.getByText(/^搜索完成/)).toBeVisible()
  await expect(
    offline.getByRole('button', { name: '重新计算日程' }),
  ).toBeEnabled()
  await offline.getByLabel('搜索期限').selectOption('90')
  await offline.getByText('可操作时段与自定日程', { exact: true }).click()
  await offline.getByLabel(/缺随访时假设/).fill('100000000000000')
  await offline.getByLabel(/自定各次转生间隔/).fill('3+5+6')
  await offline.getByLabel(/每次转生额外操作耗时/).fill('15')
  await offline.getByLabel(/限定每日可操作/).check()
  await expect(offline.getByText(/^搜索完成/)).toBeVisible()
  await expect(
    offline.getByText('查看计算依据与搜索范围', { exact: true }),
  ).toHaveCount(0)
  await offline.getByText('查看领先日程的逐轮账目', { exact: true }).click()
  await expect(
    offline.getByRole('heading', { name: '第 1 轮 · 计划转生' }).first(),
  ).toBeVisible()
  await offline.getByText('比较候选与并列日程', { exact: true }).click()
  await offline.getByText(/^自定日程 · /).click()
  await expect(
    offline.getByText('计划转生偏移 3 天、8 天、14 天。'),
  ).toBeVisible()
  expect(
    await offline.evaluate(
      () =>
        document.documentElement.scrollWidth <=
        document.documentElement.clientWidth,
    ),
  ).toBe(true)
  await offline.getByLabel('规划目标').selectOption('target')
  await offline.getByLabel('三维共同目标').fill('1')
  await expect(
    offline.getByRole('heading', { name: /已评估方案中 · 0.25 小时达标/ }),
  ).toBeVisible()
  await offline.getByLabel('逐项设置目标').check()
  await offline.getByLabel('攻击力目标', { exact: true }).fill('2')
  await expect(
    offline.getByRole('heading', { name: /已评估方案中/ }),
  ).toBeVisible()
  await expect(offline.getByText(/^搜索完成/)).toBeVisible()
  await offline.getByRole('link', { name: '补记等级' }).click()
  await offline.clock.setFixedTime(new Date(now.getTime() + 60000))
  await offline.getByLabel('等级', { exact: true }).fill('1')
  await offline.getByRole('button', { name: '保存等级', exact: true }).click()
  await offline.getByRole('button', { name: /跳过/ }).click()
  await expect(
    offline.getByRole('article', { name: '等级记录 1 级', exact: true }),
  ).toBeVisible()
  await schedule(offline)
  await expect(offline.getByText(/从最后实测.*1 级起算/)).toBeVisible()
  await offline.goto('/settings')
  await offline.getByLabel('当前档位').selectOption('2')
  await schedule(offline)
  await expect(
    offline.getByText('先记录本档等级，再到计算器填写三维原值。'),
  ).toBeVisible()
  await offline.goto('/settings')
  await offline.getByLabel('当前档位').selectOption('1')
  await schedule(offline)
  await offline.reload()
  await expect(offline.getByText(/从最后实测.*1 级起算/)).toBeVisible()
})

test('RP-07 查看七天日程的逐轮等级与九十天日程的资金门槛', async ({
  page,
  context,
}) => {
  const start = Date.UTC(2026, 10, 1, 2),
    day = 86400000
  const panel = { exp: '0', attack: '0', crit: '0', bonus: '0', other: '0' }
  const observations = [
    [0, 1],
    [7, 60],
    [8, 1],
    [15, 90],
    [16, 1],
    [17, 8],
  ].map(([t, level]) => ({
    id: 'sample-' + t,
    source: 'manual',
    sequence: 1,
    level: String(level),
    observedRealm: '遗忘 IV',
    observedPanel: panel,
    ...(t === 17 ? { observedBalanceRaw: '0' } : {}),
    time: {
      precision: 'second',
      timestamp: start + t * day,
      timeZone: 'Asia/Shanghai',
    },
  }))
  await page.clock.setFixedTime(new Date(start + 17 * day))
  await page.goto('/settings')
  await expect(page.getByText(/^离线已就绪/)).toBeVisible()
  await context.setOffline(true)
  const backup = {
    schemaVersion: 7,
    observations,
    events: [],
    balances: [],
    sources: [],
    workspace: [],
    deletions: [],
    settings: { timeZone: 'Asia/Shanghai' },
  }
  await page.getByLabel('选择备份文件').setInputFiles({
    name: '同龄对照.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(backup)),
  })
  await page.getByRole('button', { name: '确认恢复' }).click()
  await expect(page.getByText(/恢复完成/)).toBeVisible()
  await schedule(page)
  await page.getByText('比较候选与并列日程', { exact: true }).click()
  await page.getByText(/^首个可操作时刻转生，再等到末次 ·/).click()
  await expect(
    page.getByRole('heading', { name: '第 2 轮 · 计划转生' }).first(),
  ).toBeVisible()
  await expect(page.getByText(/末端 77 级，理论神力/).first()).toBeVisible()
  await expect(page.getByText(/sample-15|同龄理论神力中位数/)).toHaveCount(0)
  await page.getByLabel('搜索期限').selectOption('90')
  await expect(page.getByText(/^搜索完成/)).toBeVisible()
  await page.getByText('比较候选与并列日程', { exact: true }).click()
  await page.getByText(/^首个可操作时刻转生，再等到末次 ·/).click()
  await expect(page.getByText(/沿用本轮预计日增量/).first()).toBeVisible()
  await expect(
    page.getByRole('heading', { name: '第 2 轮 · 计划转生' }).first(),
  ).toBeVisible()
})

test('日程意图随档保存：v6 离线即时刷新、补录返回、切档与备份恢复', async ({
  page,
  context,
}) => {
  const now = Date.parse('2026-12-08T10:02:00+08:00')
  await page.clock.setFixedTime(new Date(now))
  await page.goto('/settings')
  await expect(page.getByText(/^离线已就绪/)).toBeVisible()
  await context.setOffline(true)
  const restore = async (payload: Buffer) => {
    await page.getByLabel('选择备份文件').setInputFiles({
      name: '日程备份.json',
      mimeType: 'application/json',
      buffer: payload,
    })
    await page.getByRole('button', { name: '确认恢复' }).click()
    await expect(page.getByText(/恢复完成/)).toBeVisible()
  }
  await restore(
    Buffer.from(
      JSON.stringify({
        schemaVersion: 6,
        observations: [
          {
            id: 'prior',
            level: '3000',
            time: {
              timestamp: now - 3600000,
              timeZone: 'Asia/Shanghai',
              precision: 'second',
            },
            sequence: 1,
            source: 'manual',
          },
        ],
        events: [],
        sources: [],
        workspace: [],
        deletions: [],
        balances: [],
        settings: { timeZone: 'Asia/Shanghai' },
      }),
    ),
  )
  await schedule(page)
  const preset = page.getByLabel('搜索期限'),
    days = page.getByLabel('自定天数'),
    mode = page.getByLabel('规划目标'),
    common = page.getByLabel('三维共同目标')
  await expect(mode).toHaveValue('deadline')
  await expect(preset).toHaveValue('7')
  await preset.selectOption('custom')
  await days.fill('14')
  await mode.selectOption('target')
  await common.fill('3')
  await page.reload()
  await expect(mode).toHaveValue('target')
  await expect(preset).toHaveValue('custom')
  await expect(days).toHaveValue('14')
  await expect(common).toHaveValue('3')
  await page.getByRole('link', { name: '补记等级' }).click()
  await page.getByLabel('等级', { exact: true }).fill('4000')
  await page.getByRole('button', { name: '保存等级', exact: true }).click()
  await expect(
    page.getByRole('article', { name: '等级记录 4,000 级' }),
  ).toBeVisible()
  await page.goto('/calculator')
  for (const name of ['攻击力', '暴击伤害', '物理／法术加成'])
    await page.getByLabel(name + '原值').fill('3')
  await schedule(page)
  await expect(
    page.getByRole('heading', { name: '按起点面板已达标 · 0 小时' }),
  ).toBeVisible()
  await expect(days).toHaveValue('14')
  await preset.selectOption('30')
  await preset.selectOption('custom')
  await expect(days).toHaveValue('14')
  const advanced = page.getByText('可操作时段与自定日程', { exact: true })
  const limited = page.getByLabel(/限定每日可操作/),
    open = page.getByLabel('窗口开始'),
    close = page.getByLabel('窗口结束')
  const overhead = page.getByLabel(/每次转生额外操作耗时/),
    intervals = page.getByLabel(/自定各次转生间隔/),
    fallback = page.getByLabel(/缺随访时假设/)
  await advanced.click()
  await limited.check()
  await open.fill('09:15')
  await close.fill('21:40')
  await overhead.fill('12')
  await intervals.fill('3+5+6')
  await fallback.fill('9007199254740993001')
  await mode.selectOption('deadline')
  await page.reload()
  await expect(mode).toHaveValue('deadline')
  async function verifyOptions() {
    await expect(preset).toHaveValue('custom')
    await expect(days).toHaveValue('14')
    await advanced.click()
    await expect(limited).toBeChecked()
    await expect(open).toHaveValue('09:15')
    await expect(close).toHaveValue('21:40')
    await expect(overhead).toHaveValue('12')
    await expect(intervals).toHaveValue('3+5+6')
    await expect(fallback).toHaveValue('9007199254740993001')
  }
  await verifyOptions()
  await mode.selectOption('target')
  await page.goto('/settings')
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出 JSON 备份' }).click()
  const saved = await readFile((await (await download).path())!)
  await page.getByLabel('当前档位').selectOption('2')
  await schedule(page)
  await expect(mode).toHaveValue('deadline')
  await expect(preset).toHaveValue('7')
  await page.goto('/settings')
  await restore(saved)
  await schedule(page)
  await expect(mode).toHaveValue('target')
  await expect(common).toHaveValue('3')
  await verifyOptions()
  await days.fill('9')
  await page.goto('/settings')
  await page.getByLabel('当前档位').selectOption('1')
  await schedule(page)
  await expect(days).toHaveValue('14')
  await page.getByRole('link', { name: '三维达标', exact: true }).click()
  await expect(common).toHaveValue('3')
  await common.fill('4')
  await page.getByRole('link', { name: '日程规划', exact: true }).click()
  await expect(common).toHaveValue('4')
  await expect(days).toHaveValue('14')
})

test('RP-10 离线真录起点、冻结日程、补记实际转生并在重启后跟进', async ({
  page,
  context,
}) => {
  const at = Date.parse('2026-12-08T10:00:00+08:00')
  await page.clock.setFixedTime(new Date(at))
  await page.goto('/settings')
  await expect(page.getByText(/^离线已就绪/)).toBeVisible()
  // A genuine v7 backup includes known-time provenance but no forecast tickets.
  const fields = {
    source: 'manual',
    sequence: 2,
    time: { timeZone: 'Asia/Shanghai', precision: 'minute' },
  }
  const fact = (id: string, time: number) => ({
    ...fields,
    id,
    firstKnownAt: time,
    time: { ...fields.time, timestamp: time },
  })
  const p = { exp: '0', attack: '101', crit: '101', bonus: '101', other: '0' }
  const backup = {
    schemaVersion: 7,
    observations: [
      {
        ...fact('prior', at - 3600000),
        level: '39900',
        observedPanel: p,
        observedBalanceRaw: '0',
      },
    ],
    events: [
      {
        ...fact('environment', at - 3 * 86400000),
        type: 'realm_change',
        realmName: '遗忘 IV',
      },
      {
        ...fact('version', at - 3 * 86400000 + 60000),
        type: 'version_change',
        gameVersion: '测试版',
      },
      { ...fact('start', at - 2 * 86400000), type: 'rebirth' },
    ],
    settings: { timeZone: 'Asia/Shanghai' },
    balances: [],
    sources: [],
    workspace: [],
    deletions: [],
  }
  await page.getByLabel('选择备份文件').setInputFiles({
    name: '旧档.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(backup)),
  })
  await page.getByRole('button', { name: '确认恢复' }).click()
  await expect(page.getByText(/恢复完成/)).toBeVisible()
  await context.setOffline(true)
  const cold = await context.newPage()
  await page.close()
  await cold.clock.setFixedTime(new Date(at))
  await cold.goto('/records')
  await cold.getByLabel('等级', { exact: true }).fill('40000')
  await cold.getByRole('button', { name: '保存等级', exact: true }).click()
  await expect(
    cold.getByRole('article', { name: '等级记录 40,000 级' }),
  ).toBeVisible()
  await schedule(cold)
  await cold.getByLabel('规划目标').selectOption('target')
  await cold.getByLabel('三维共同目标').fill('102')
  await cold.getByText('费用、配点与结算', { exact: true }).click()
  await cold.getByLabel('配点顺序').selectOption('priority')
  await cold.getByLabel('经验先加到').fill('0.01')
  await cold.getByText('保存并跟进日程', { exact: true }).click()
  await expect(cold.getByText(/经验回执只支持整数/)).toHaveCount(0)
  await cold.clock.setFixedTime(new Date(at + 15000))
  await cold.getByRole('button', { name: '冻结这条日程' }).click()
  await expect(cold.getByText(/最近一次跟进 ·/)).toBeVisible()
  await cold.reload()
  await cold.getByRole('link', { name: '补记等级' }).click()
  await cold.clock.setFixedTime(new Date(at + 40000))
  await cold.getByLabel('等级', { exact: true }).fill('1')
  await cold.getByRole('button', { name: '保存等级', exact: true }).click()
  await expect(
    cold.getByRole('article', { name: '等级记录 1 级', exact: true }).first(),
  ).toBeVisible()
  await schedule(cold)
  await expect(
    cold.getByText(/最近一次跟进 · 已保存日程，尚无完整实测可对照/),
  ).toBeVisible()
  await cold.getByText(/查看冻结日程与随访误差/).click()
  await expect(cold.getByText(/经验回执只支持整数/)).toHaveCount(0)
  await cold.getByText('预计转生与购买', { exact: true }).click()
  await expect(cold.getByText(/第 1 次预计 .* 级，预计结算/)).toBeVisible()
  await expect(cold.getByText(/预测所用记录|记录来源/)).toHaveCount(0)
  expect(
    await cold.evaluate(
      () =>
        document.documentElement.scrollWidth <=
        document.documentElement.clientWidth,
    ),
  ).toBe(true)
})
