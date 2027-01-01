import {
  button,
  expect,
  field,
  importText,
  link,
  noOverflow,
  ready,
  region,
  restore,
  test,
} from './tools'

// Exercise the archive's Shanghai clock on a device using another local time.
test.use({ timezoneId: 'America/Los_Angeles' })

test('实测截点同时支持达标、神力门槛和指定时刻，切换估算方式只影响自定义情景', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-08T10:02:00+08:00'))
  await importText(page)
  await link(page, '预测').click()
  const output = region(page, '历史预测结果')
  await field(page, '预测目标等级').fill('14,000,000级')
  await expect(output).toContainText('12,904,900 级')
  await expect(output).toContainText('约 37.7 小时')
  await expect(output).toContainText('跨轮拟合')
  await expect(output).toContainText('378.707 AA/天')
  await expect(output).toContainText('预计到达时间 2026-12-09 23 时左右')
  await expect(output).toContainText('届时距目标约 378,705 级')
  await expect(output).not.toContainText('14,281,142')
  await page.getByRole('combobox', { name: '预测类型', exact: true }).selectOption('power')
  await page.getByRole('combobox', { name: '目标神力单位', exact: true }).selectOption('BB')
  await field(page, '目标理论神力').fill('3')
  await expect(output).toContainText('最低等级 14,422,496 级')
  await expect(output).toContainText('约 53.8 小时')
  await page.getByRole('combobox', { name: '目标神力单位', exact: true }).selectOption('K')
  await field(page, '目标理论神力').fill('1')
  await expect(output).toContainText('最低等级 100 级')
  await expect(output).toContainText('记录时已达到 · 0 小时')
  await page.getByRole('combobox', { name: '预测类型', exact: true }).selectOption('time')
  await page.getByRole('combobox', { name: '时间输入方式', exact: true }).selectOption('at')
  const at = field(page, '预计到（Asia/Shanghai）')
  await at.fill('2026-12-08T09:59')
  await expect(output).toContainText('请选择末次实测或之后的时间')
  await at.fill('2026-12-09T10:02')
  await expect(output).toContainText('预计 13,621,295 级')
  await expect(output).toContainText('预计理论神力 2.527 BB')
  await link(page, '应用自定义取样').click()
  const mode = page.getByRole('combobox', { name: '估算方式', exact: true })
  for (const [value, level] of [
    ['AUTO_BASELINE', '13,621,343'],
    ['SEGMENT_AVG', '13,582,720'],
    ['LATEST_ADJACENT', '13,621,118'],
    ['UNIMODAL_TAIL', '13,616,494'],
  ]) {
    await mode.selectOption(value)
    await expect(output).toContainText('预计 ' + level + ' 级')
  }
  await link(page, '本轮预测').click()
  await expect(output).toContainText('预计 13,621,295 级')
  await expect(mode).toHaveCount(0)
  await noOverflow(page)
})

test('手动速率、过期提醒、原始神力与错误纠正可以重开复算', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-03T15:00:00+08:00'))
  await importText(page)
  await link(page, '预测').click()
  await field(page, '预测目标等级').fill('6000000')
  await link(page, '应用自定义取样').click()
  const output = region(page, '历史预测结果')
  await page
    .getByRole('combobox', { name: '估算方式', exact: true })
    .selectOption('MANUAL_SCENARIO')
  const rate = field(page, '假设速率（AA/天）')
  await rate.fill('0')
  await expect(output.getByRole('alert')).toContainText('大于零')
  await expect(output).not.toContainText('预计到达时间')
  await rate.fill('108.4231076')
  await expect(output).toContainText('约 7.8 小时')
  await expect(output).toContainText('预计到达时间 2026-11-03 21 时左右')
  await output.getByText('调整估算范围', { exact: true }).click()
  await field(page, '多久没记等级就提醒（小时）').fill('1')
  await expect(output).toContainText('该补记等级了')
  await page.getByRole('combobox', { name: '预测类型', exact: true }).selectOption('time')
  await expect(output).toContainText('预计 6,613,041 级')
  await output.getByText('原始理论神力', { exact: true }).click()
  await expect(output.getByText('289203567437936427921', { exact: true })).toBeVisible()
  await page.reload()
  await expect(rate).toHaveValue('108.4231076')
  await expect(output).toContainText('预计 6,613,041 级')
  await noOverflow(page)
})

test('计算器目标自动跟随，独立目标可跨页保留、清空和恢复同步', async ({ page }) => {
  await page.goto('/forecast')
  await link(page, '核对计算器目标').click()
  await expect(page).toHaveURL(/\/calculator#goal$/)
  const calc = field(page, '目标等级')
  const target = field(page, '预测目标等级')
  await calc.fill('14000000')
  await link(page, '预测').click()
  await expect(target).toHaveValue('14000000')
  await target.fill('15000000')
  await link(page, '计算器').click()
  await calc.fill('16000000')
  await link(page, '预测').click()
  await expect(target).toHaveValue('15000000')
  await page.reload()
  await expect(target).toHaveValue('15000000')
  await target.clear()
  await target.blur()
  await expect(target).toHaveValue('16000000')
  await target.fill('0')
  await expect(region(page, '历史预测结果').getByRole('alert')).toContainText('输入待核对')
  await button(page, '跟随计算器').click()
  await expect(target).toHaveValue('16000000')
  await link(page, '调整计算器目标').click()
  await calc.clear()
  await link(page, '预测').click()
  await expect(target).toHaveValue('')
  await expect(link(page, '记录当前等级')).toBeVisible()
})

test('断网保存概览与本轮的两个 24 小时预测，重开分别核对实测和插值', async ({
  page,
  context,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-08T15:45:47+08:00'))
  await ready(page)
  await context.setOffline(true)
  await importText(page)
  await link(page, '概览').click()
  // The chart includes 47 seconds beyond the fixed minute of the saved check.
  await expect(region(page, '增长效率与目标预测')).toContainText('13,782,111 级')
  await expect(region(page, '增长效率与目标预测')).toContainText('13,781,749 级')
  const nextDay = page.getByRole('button', { name: '保存 2026-12-09 15:45 的预测' })
  await expect(nextDay).toHaveText('保存次日预测')
  await nextDay.click()
  await expect(button(page, '已保存预测')).toBeDisabled()
  await expect(region(page, '预测对账')).toContainText('等待目标时刻')
  await link(page, '预测').click()
  await expect(region(page, '历史预测结果')).toContainText('预计 13,621,295 级')
  await page.getByRole('button', { name: /^保存 .* 的预测$/ }).click()
  await expect(button(page, '已保存预测')).toBeDisabled()
  await expect(button(page, '查看全部 2 份对账')).toBeVisible()
  await page.clock.setFixedTime(new Date('2026-12-09T15:45:00+08:00'))
  await page.reload()
  await button(page, '查看全部 2 份对账').click()
  const receipts = region(page, '预测对账').getByRole('article')
  await expect(receipts).toHaveCount(2)
  const exact = receipts.filter({ hasText: '对账时刻 · 2026-12-09 15:45' })
  await expect(exact).toContainText('预测 13,781,749 级')
  await expect(exact).toContainText('实测比预测高 15,511 级')
  const estimated = receipts.filter({ hasText: '对账时刻 · 2026-12-09 10:02' })
  await expect(estimated).toContainText('预测 13,621,295 级')
  await expect(estimated).toContainText('插值比预测高 7,532 级')
  await estimated.getByText('核对记录', { exact: true }).click()
  await expect(estimated).toContainText('对账记录 2026-12-09 00:10')
  await noOverflow(page)
})

test('过期查询只有一次补记入口，保存后回到原时长，本轮目标仍在', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-14T15:00:00+08:00'))
  await importText(page, '2026.12.13\n02:00 1\n07:00 820000\n09:00 980000')
  await link(page, '预测').click()
  await field(page, '预测目标等级').fill('1000000')
  await expect(page.getByRole('button', { name: /^保存 .* 的预测$/ })).toHaveCount(0)
  await page.getByRole('combobox', { name: '预测类型', exact: true }).selectOption('time')
  const hours = field(page, '从上次记录起经过的小时数')
  const output = region(page, '历史预测结果')
  await hours.fill('26')
  await expect(output).toContainText('原预计时刻已过')
  const add = link(page, '补记当前等级')
  await expect(add).toHaveCount(1)
  await expect(link(page, '记录当前等级')).toHaveCount(0)
  await expect(add).toHaveAttribute(
    'href',
    '/calculator?from=forecast&view=query&quick=1#observation',
  )
  await add.click()
  await expect(field(page, '观测时间（北京时间）')).toHaveValue(/^2026-12-14T15:00(:00)?$/)
  await field(page, '观测等级').fill('1100000')
  await button(page, '保存本次记录').click()
  await expect(page).toHaveURL(/\/forecast\?view=query$/)
  await expect(hours).toHaveValue('26')
  await expect(output).toContainText('1,100,000 级')
  await expect(add).toHaveCount(0)
  await link(page, '本轮预测').click()
  await expect(field(page, '预测目标等级')).toHaveValue('1000000')
  await expect(output).toContainText('记录时已达到')
})

test('断网保存手填情景和指定时间的次日结果，重开后补录历史并核对原预测', async ({
  page,
  context,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-11T03:00:00+08:00'))
  await ready(page)
  await context.setOffline(true)
  await importText(page, '2026.12.11\n02:00:15 1000000')
  await link(page, '预测').click()
  await link(page, '应用自定义取样').click()
  // The type selector also exists on the outgoing page, where it navigates to query.
  await expect(region(page, '情景设置')).toBeVisible()
  await page.getByRole('combobox', { name: '预测类型', exact: true }).selectOption('time')
  await page
    .getByRole('combobox', { name: '估算方式', exact: true })
    .selectOption('MANUAL_SCENARIO')
  await field(page, '假设速率（AA/天）').fill('7e0')
  const output = region(page, '历史预测结果')
  await expect(output).toContainText('预计 2,000,000 级')
  await page.getByRole('button', { name: /^保存 .* 的预测$/ }).click()
  await expect(button(page, '已保存预测')).toBeDisabled()
  await link(page, '恢复默认估算').click()
  await page.getByRole('combobox', { name: '时间输入方式', exact: true }).selectOption('at')
  const time = field(page, '预计到（Asia/Shanghai）')
  await time.fill('2026-12-12T02:00:14')
  await expect(page.getByRole('button', { name: /^保存 .* 的预测$/ })).toHaveCount(0)
  await time.fill('2026-12-12T02:00:15')
  await page.getByRole('button', { name: /^保存 .* 的预测$/ }).click()
  await expect(button(page, '已保存预测')).toBeDisabled()
  await page.clock.setFixedTime(new Date('2026-12-12T03:00:00+08:00'))
  await page.reload()
  await expect(output).toContainText('原预计时刻已过')
  await expect(page.getByRole('button', { name: /^保存 .* 的预测$/ })).toHaveCount(0)
  const checks = region(page, '预测对账')
  await checks.getByRole('link', { name: '补录历史等级' }).click()
  await expect(page).toHaveURL(/\/records\?from=forecast&view=query&add=history#entry$/)
  await expect(field(page, '记录时间')).toHaveValue('')
  await field(page, '记录时间').fill('2026-12-12T02:00:15')
  await field(page, '等级').fill('2000007')
  await button(page, '保存等级').click()
  await expect(page).toHaveURL(/\/forecast\?view=query$/)
  await expect(time).toHaveValue('2026-12-12T02:00:15')
  await link(page, '应用自定义取样').click()
  await expect(field(page, '假设速率（AA/天）')).toHaveValue('7e0')
  await button(page, '查看全部 2 份对账').click()
  const receipts = checks.getByRole('article')
  await expect(receipts).toHaveCount(2)
  await expect(receipts.filter({ hasText: '预测 2,000,000 级' })).toContainText(
    '实测比预测高 7 级',
  )
  await noOverflow(page)
})

test('旧档混合玩家编号保留前导零，不能预测、保存或借助手动情景绕过', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-11T03:00:00+08:00'))
  await page.goto('/settings')
  const timeZone = 'Asia/Shanghai'
  const legacy = {
    schemaVersion: 14,
    settings: { timeZone },
    events: [],
    sources: [],
    workspace: [],
    historyRevision: 2,
    balances: [],
    deletions: [],
    planTrials: [],
    forecastChecks: [],
    validationRuns: [],
    observations: ['001', '1'].map((playerId, i) => ({
      id: 'read-' + i,
      source: 'manual',
      sequence: i + 1,
      playerId,
      level: i ? '1700000' : '1600000',
      time: {
        timestamp: Date.parse('2026-12-11T00:00:00+08:00') + i * 7200000,
        precision: 'minute',
        timeZone,
      },
    })),
  }
  await restore(page, legacy, 'empty', 2)
  await link(page, '预测').click()
  const output = region(page, '历史预测结果')
  await expect(output.getByRole('alert')).toContainText('玩家 ID')
  await expect(page.getByRole('button', { name: /^保存 .* 的预测$/ })).toHaveCount(0)
  await link(page, '应用自定义取样').click()
  await field(page, '预测目标等级').fill('2000000')
  await page
    .getByRole('combobox', { name: '估算方式', exact: true })
    .selectOption('MANUAL_SCENARIO')
  await field(page, '假设速率（AA/天）').fill('10')
  await expect(output.getByRole('alert')).toContainText('玩家 ID')
  await expect(output).not.toContainText('预计到达时间')
  await link(page, '核对玩家记录').click()
  await expect(page).toHaveURL(/\/records\?from=forecast&view=custom#history$/)
  await expect(page.getByText(/记录中有不同的玩家 ID/)).toBeVisible()
})

test('同档同目标在计算器、概览、预测页与神力查询共享首达时刻，断网保留原时长', async ({
  page,
  context,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-03T00:32:00+08:00'))
  await ready(page)
  await importText(page)
  await link(page, '查看概览').click()
  await context.setOffline(true)
  await link(page, '计算器').click()
  await field(page, '目标等级').fill('6000000')
  const calc = region(page, '按已存记录 · 预计达成（北京时间）')
  await expect(calc).toContainText('约 2.1 小时')
  await expect(calc).toContainText('跨轮拟合')
  await link(page, '概览').click()
  const overview = region(page, '增长效率与目标预测')
  await expect(overview).toContainText('约 2.1 小时')
  await expect(overview).toContainText('8,056,448 级')
  await link(page, '预测').click()
  await page.reload()
  const panel = region(page, '历史预测结果')
  await expect(panel).toContainText('8,056,448 级')
  await expect(panel).toContainText('约 2.1 小时')
  await page.getByRole('combobox', { name: '预测类型', exact: true }).selectOption('power')
  await page.getByRole('combobox', { name: '目标神力单位', exact: true }).selectOption('AA')
  await field(page, '目标理论神力').fill('216')
  await expect(panel).toContainText('最低等级 6,000,000 级')
  await expect(panel).toContainText('约 2.1 小时')
  await noOverflow(page)
})

for (const scenario of ['全标注', '本轮双标注', '单标注'] as const) {
  test(
    '换秘境后离线三图、目标与独立页按实测标签选择历史轮次 · ' + scenario,
    async ({ page, context }) => {
      const start = Date.parse('2026-12-01T00:00:00+08:00')
      const timeZone = 'Asia/Shanghai'
      const observations = Array.from({ length: 4 }, (_, r) =>
        (r === 3 ? [1, 600000, 1000000, 1300000, 1500000] : [1, 1000000, 1300000, 1500000]).map(
          (level, j) => ({
            id: 'test-' + r + '-' + j,
            sequence: 5 * r + j + 1,
            source: 'manual',
            level: String(level),
            observedRealm:
              r === 3 && j >= 2
                ? scenario !== '单标注' || j === 2
                  ? '虚无 I'
                  : undefined
                : scenario === '全标注'
                  ? '遗忘 IV'
                  : undefined,
            time: {
              timestamp: start + (80 * r + (r === 3 ? 12 : 24) * j) * 3600000,
              precision: 'minute',
              timeZone,
            },
          }),
        ),
      ).flat()
      await page.clock.setFixedTime(new Date(observations.at(-1)!.time.timestamp))
      await ready(page)
      await restore(
        page,
        {
          schemaVersion: 14,
          settings: { timeZone },
          historyRevision: 17,
          observations,
          events: [],
          sources: [],
          workspace: [],
          balances: [],
          deletions: [],
          planTrials: [],
          forecastChecks: [],
          validationRuns: [],
        },
        'empty',
        17,
      )
      await context.setOffline(true)
      await page.goto('/calculator')
      await field(page, '目标等级').fill('2000000')
      const calc = region(page, '按已存记录 · 预计达成（北京时间）')
      if (scenario === '单标注') {
        await expect(calc).toContainText('未标注秘境')
        await expect(calc).not.toContainText('跨轮拟合')
        await link(page, '概览').click()
        await expect(region(page, '增长效率与目标预测')).toContainText('未标注秘境')
        await link(page, '预测').click()
        await expect(region(page, '历史预测结果')).toContainText('未标注秘境')
        await noOverflow(page)
        return
      }
      const note =
        scenario === '全标注' ? '跨秘境只参考已标注轮次' : '部分历史未标注秘境，仅参考提速趋势'
      const basis = calc.locator('details').filter({ hasText: '跨轮拟合' })
      await expect(basis.locator('summary')).toBeVisible()
      await expect(basis.locator('p')).toBeHidden()
      if (scenario !== '全标注')
        await expect(basis.locator('summary')).toContainText('未标注秘境')
      await basis.locator('summary').click()
      await expect(basis.locator('p')).toBeVisible()
      await expect(calc).toContainText(note)
      await expect(calc).toContainText('约 43.1 小时')
      await link(page, '概览').click()
      const card = region(page, '增长效率与目标预测')
      await expect(card).toContainText('约 43.1 小时')
      await expect(card).toContainText('1,808,181 级')
      const pane = region(page, '成长曲线')
      await expect(pane.getByRole('link', { name: '查看跨轮预测依据' })).toHaveAttribute(
        'href',
        '/overview#forecast',
      )
      await expect(card).toContainText('参考第 1、2、3 轮')
      await expect(card).toContainText(note)
      await pane.getByRole('button', { name: '三图', exact: true }).click()
      for (const name of ['理论神力曲线', '等级变化曲线', '神力增速曲线']) {
        const panel = region(page, name)
        await panel.getByRole('group', { name: /绘图区/ }).press('End')
        await expect(panel.locator('output')).toContainText(
          name === '神力增速曲线' ? '107.764 T/小时' : '1,808,181 级',
        )
      }
      await noOverflow(page)
      await link(page, '预测').click()
      await page.reload()
      const result = region(page, '历史预测结果')
      for (const text of [note, '约 43.1 小时', '1,808,181 级'])
        await expect(result).toContainText(text)
      await noOverflow(page)
    },
  )
}

test('自定义最短间隔过滤末段短测并说明达标与指定时间的估算依据', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-11T12:06:00+08:00'))
  await importText(
    page,
    '2026.12.11\n00:00 1000000\n06:00 1100000\n12:00 1200000\n12:05 1300000',
  )
  await link(page, '预测').click()
  await link(page, '应用自定义取样').click()
  const result = region(page, '历史预测结果')
  await result.getByText('调整估算范围', { exact: true }).click()
  await field(page, '排除不超过几分钟的间隔').fill('60')
  await page.getByRole('combobox', { name: '预测类型', exact: true }).selectOption('time')
  await expect(result).toContainText('1,558,434 级')
  await expect(result).toContainText('1.588 AA/天')
  await expect(result).toContainText('本档实测与作者先验')
  await noOverflow(page)
})

test('宽屏并排核对达标和次日预测，手机先读到达时间', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-08T10:02:00+08:00'))
  await importText(page)
  await link(page, '预测').click()
  const goal = field(page, '预测目标等级')
  await goal.fill('14000000')
  const result = region(page, '预测结果')
  const eta = result.locator('.fc-arrival .metric')
  const tomorrow = result.locator('.fc-daily .metric')
  await expect(eta).toBeVisible()
  await expect(tomorrow).toBeVisible()
  const time = await eta.innerText(),
    next = await tomorrow.innerText()
  for (const width of [1280, 360]) {
    await page.setViewportSize({ width, height: 800 })
    await expect
      .poll(
        async () => {
          const a = await eta.boundingBox(),
            b = await tomorrow.boundingBox(),
            c = await goal.boundingBox()
          if (!a || !b || !c) return false
          return width === 1280
            ? c.x + c.width < a.x && a.x + a.width < b.x && Math.abs(a.y - b.y) < 32
            : c.y < a.y && a.y < b.y && a.y + a.height < 800
        },
        { timeout: 2600 },
      )
      .toBe(true)
    await expect(eta).toHaveText(time)
    await expect(tomorrow).toHaveText(next)
    await noOverflow(page)
  }
})
