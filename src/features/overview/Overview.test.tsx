// @vitest-environment jsdom
import { useState } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { MemoryRouter } from 'react-router'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { blank } from '../../domain/model'
import { visibleTimeline } from '../../domain/timeline'
import { HOUR, parseInstant } from '../../domain/time'
import Overview from '../overview'

let data = blank()
const start = parseInstant('2026-12-08 00:00').timestamp
const now = start + 12 * HOUR + 15000
const write = vi.fn()
vi.mock('../../app/context', () => ({
  useApp: () => ({
    line: visibleTimeline(data, now),
    data,
    slot: '1',
    asOf: now,
    record: write,
    snapshot: { data },
    tutorial: vi.fn(),
  }),
  useFields: () => {
    const [fields, replace] = useState({})
    return { fields, set: (k: string, v: string) => replace({ ...fields, [k]: v }) }
  },
}))
vi.mock('../curves', () => ({
  default: ({ horizonHours }: { horizonHours: number }) => (
    <div id="curves">曲线范围 {horizonHours}</div>
  ),
}))
vi.mock('../ledger', () => ({ CurrentSettlement: () => null }))
beforeEach(() => {
  data = blank()
  write.mockClear()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})
function page(path = '/overview') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Overview />
    </MemoryRouter>,
  )
}
function input(...levels: number[]) {
  data.observations = levels.map((level, i) => ({
    level: String(level),
    sequence: i,
    id: 'r' + i,
    source: 'manual',
    time: { timestamp: start + i * HOUR, timeZone: 'Asia/Shanghai', precision: 'minute' },
  }))
}

test('空档入口和入门提示不会往存档写入成长数据', () => {
  page()
  expect(screen.getByRole('heading', { name: '尚无等级记录' })).toBeTruthy()
  expect(screen.getByRole('link', { name: '添加首条记录' }).getAttribute('href')).toContain(
    'from=overview',
  )
  fireEvent.click(screen.getByRole('button', { name: '收起入门提示' }))
  expect(screen.queryByRole('region', { name: '第一次用成长助手' })).toBeNull()
  expect(write).not.toHaveBeenCalled()
})
test('尚无已发生的观测时保留时间核对入口，隐藏还未获知的未来记录', () => {
  input(10, 20)
  data.observations[0].time.timestamp = now + HOUR
  data.observations[1].time.timestamp = now + 2 * HOUR
  data.observations[1].firstKnownAt = now + HOUR
  page()
  expect(screen.getByText(/1 条观测的时间晚于现在/)).toBeTruthy()
  expect(screen.getByRole('heading', { name: '已存观测均在未来' })).toBeTruthy()
  expect(screen.queryByRole('region', { name: '最后观测' })).toBeNull()
  expect(screen.queryByRole('link', { name: '添加首条记录' })).toBeNull()
})
test('只记了转生时不把自动起点当成实测，保留目标，实际到账按实填金额合计', () => {
  data.events = [
    {
      id: 'rebirth',
      time: { timestamp: start, timeZone: 'Asia/Shanghai', precision: 'minute' },
      type: 'rebirth',
      actualSettledPowerRaw: '0',
      source: 'manual',
      sequence: 1,
    },
  ]
  data.drafts.calculator = JSON.stringify({ levelOverride: '1000' })
  page()
  fireEvent.click(screen.getByRole('link', { name: '本轮详情' }))
  const state = screen.getByRole('region', { name: '本轮状态' })
  expect(state.textContent).toContain('历次实际结算合计（1 笔）0')
  const growth = screen.getByRole('region', { name: '本轮成长' })
  expect(growth.textContent).toContain('目标 1,000 级')
  expect(growth.textContent).not.toContain('已达标')
  expect(within(growth).queryByRole('progressbar')).toBeNull()
  expect(within(growth).getByRole('link', { name: '改目标' })).toBeTruthy()
})
test('补记回执按档位和编号显示，最新观测不被替换，标题按最后一个可见名字', () => {
  input(1, 2, 3, 1, 7)
  data.observations[3].playerName = '云朵'
  data.observations.push({
    ...data.observations[4],
    id: 'later',
    playerName: '明天',
    time: { ...data.observations[4].time, timestamp: now + 60000 },
  })
  page('/overview?record=r1&slot=1')
  expect(screen.getByRole('region', { name: '刚保存的等级' }).textContent).toContain('2 级')
  expect(screen.getByRole('region', { name: '最后观测' }).textContent).toContain('7 级')
  expect(screen.getByRole('heading', { name: /第 2 轮.*云朵/ })).toBeTruthy()
  expect(screen.queryByText(/明天/)).toBeNull()
  expect(screen.getByText(/1 条观测的时间晚于现在/)).toBeTruthy()
  expect(screen.getByRole('link', { name: '核对时间和时区' }).getAttribute('href')).toBe(
    '/records?record=later&slot=1#history',
  )
  expect(screen.getByRole('region', { name: '与上轮同一时刻比' }).textContent).toContain(
    '500.00%',
  )
  cleanup()
  page('/overview?record=r1&slot=2')
  expect(screen.queryByRole('region', { name: '刚保存的等级' })).toBeNull()
})
test('同一时刻的最近实测保留来源顺序，末条新玩家编号不沿用无编号的旧名字', () => {
  input(10, 2000, 3000, 4000)
  for (const row of data.observations.slice(1)) row.time.timestamp = start + HOUR
  data.observations[0].playerName = '云朵'
  data.observations[3].playerId = '007'
  page()
  fireEvent.click(screen.getByRole('link', { name: '本轮详情' }))
  const recent = screen.getByRole('region', { name: '最近等级记录' })
  expect(
    within(recent)
      .getAllByRole('listitem')
      .map((li) => li.querySelector('strong')?.textContent?.trim()),
  ).toEqual(['2,000 级', '3,000 级', '4,000 级'])
  expect(screen.queryByRole('heading', { name: /云朵/ })).toBeNull()
})
test('记录之后生效的异能、显示百分数和待补记状态独立于实测', () => {
  input(10)
  data.events = ['II', 'IV', 'V'].map((tier, i) => ({
    id: 'event-' + i,
    sequence: i,
    source: 'manual',
    type: 'talent_change',
    time: { ...data.observations[0].time, timestamp: start + [-1, 1, 20][i] * HOUR },
    talentTier: tier,
    expBonusDisplay: ['20%', '255%', '300%'][i],
  }))
  page()
  fireEvent.click(screen.getByRole('link', { name: '本轮详情' }))
  const state = screen.getByRole('region', { name: '本轮状态' })
  expect(state.textContent).toContain('当前异能IV')
  expect(state.textContent).toContain('255%')
  expect(state.textContent).not.toMatch(/300%|20%/)
  expect(state.textContent).toContain('请补记')
})
test('目标无效时可直达计算器核对，页内跳转覆盖回顾、详情、曲线和历史', () => {
  input(1, 12)
  data.drafts.calculator = JSON.stringify({ levelOverride: '12x' })
  page()
  const forecast = screen.getByRole('region', { name: '增长效率与目标预测' })
  expect(forecast.textContent).not.toContain('尚未设置')
  expect(
    within(forecast).getByRole('link', { name: '核对计算器目标' }).getAttribute('href'),
  ).toBe('/calculator#goal')
  const jumps = screen.getByRole('navigation', { name: '概览内导航' })
  expect(
    within(jumps)
      .getAllByRole('link')
      .map((a) => a.getAttribute('href')),
  ).toEqual([
    '/overview#curves',
    '/overview#report',
    '/overview#growth-review',
    '/records#history',
  ])
})
test('当前预测按实际查看秒数计算，次日对账仍对齐整分钟', () => {
  input(1000000, 2000000)
  data.observations.forEach((row, i) => {
    row.time.timestamp = now - 59000 - (1 - i) * HOUR
    row.time.precision = 'second'
  })
  data.drafts.calculator = JSON.stringify({ levelOverride: '2005000' })
  page()
  const current = screen.getByRole('heading', { name: '当前预测' }).parentElement!
  expect(current.textContent).toContain('2,009,514 级')
  expect(current.textContent).toContain('12:00:15')
  const forecast = screen.getByRole('region', { name: '增长效率与目标预测' })
  expect(forecast.textContent).toContain('已过预计时刻，待实测')
  expect(forecast.textContent).toContain('对账时刻 2026-12-09 12:00 ·')
  expect(forecast.textContent).toContain('2026-12-09 12:00:15')
  fireEvent.click(within(forecast).getByRole('button', { name: '6 小时' }))
  expect(forecast.textContent).toContain('2026-12-08 18:00:15')
  expect(forecast.textContent).toContain('对账时刻 2026-12-09 12:00 ·')
  expect(within(forecast).getByRole('link', { name: '调整计算器目标' })).toBeTruthy()
})
test('已知相同秘境和异能时分别显示等级差与按日折算的理论神力增速和两轮窗口', () => {
  input(1, 1000, 1, 2000)
  data.observations.forEach((row, i) => {
    row.time.timestamp = start - 24 * HOUR + [0, 6, 24, 30][i] * HOUR
  })
  const event = { time: data.observations[0].time, source: 'manual' as const, sequence: 0 }
  data.events = [
    { ...event, id: 'a', type: 'realm_change', realmName: '混沌次元' },
    { ...event, id: 'b', type: 'talent_change', talentTier: 'I' },
  ]
  page()
  const comparison = screen.getByRole('region', { name: '上一轮速度对比' })
  expect(comparison.textContent).toContain('+700%')
  expect(comparison.textContent).toContain('AA/天')
  expect(comparison.textContent).toContain('2026-12-07 00:00 至 2026-12-07 06:00')
  expect(comparison.textContent).toContain('2026-12-08 00:00 至 2026-12-08 06:00')
  expect(screen.getByRole('region', { name: '与上轮同一时刻比' }).textContent).toContain(
    '100.10%',
  )
  cleanup()
  data.events.push({
    ...event,
    time: data.observations[2].time,
    id: 'c',
    type: 'realm_change',
    realmName: '遗忘次元',
  })
  page()
  expect(screen.queryByRole('region', { name: '上一轮速度对比' })).toBeNull()
  expect(screen.getByText(/两轮秘境不同/)).toBeTruthy()
  expect(screen.getByRole('region', { name: '增长效率与目标预测' }).textContent).toContain(
    '不可直接比较',
  )
})
test('本轮下降待核对时保留目标但暂停达标进度和快慢结论', () => {
  input(1, 1100000, 900000)
  data.drafts.calculator = JSON.stringify({ levelOverride: '800000' })
  page()
  fireEvent.click(screen.getByRole('link', { name: '本轮详情' }))
  const report = screen.getByRole('region', { name: '本轮成长' })
  expect(within(report).queryByRole('progressbar')).toBeNull()
  expect(report.textContent).not.toContain('已达标')
  expect(report.textContent).toContain('核对后')
  expect(within(report).getByRole('link', { name: '改目标' })).toBeTruthy()
  const forecast = screen.getByRole('region', { name: '增长效率与目标预测' })
  expect(forecast.textContent).toContain('800,000 级')
  expect(forecast.textContent).not.toContain('记录时已达到')
  expect(forecast.textContent).toContain('下降待核对')
})
test('六个时段联动曲线，24 小时保存固定在查看分钟，目标来自计算器', () => {
  input(1000000, 1500000, 1650000)
  data.drafts.calculator = JSON.stringify({ levelOverride: '2000000' })
  data.drafts.forecast = JSON.stringify({ goal: '4000000' })
  page()
  const region = screen.getByRole('region', { name: '增长效率与目标预测' })
  expect(region.textContent).toContain('2,000,000 级')
  expect(region.textContent).toContain('2026-12-09 12:00')
  for (const [name, amount] of [
    ['6 小时', 6],
    ['12 小时', 12],
    ['24 小时', 24],
    ['2 天', 48],
    ['10 天', 240],
    ['5 天', 120],
  ] as const) {
    const button = within(region).getByRole('button', { name })
    fireEvent.click(button)
    expect(button.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByText('曲线范围 ' + amount)).toBeTruthy()
  }
  expect(screen.getByText('曲线范围 120')).toBeTruthy()
  expect(region.textContent).toContain('2026-12-13 12:00')
  vi.spyOn(Date, 'now').mockReturnValue(now)
  fireEvent.click(screen.getByRole('button', { name: /^保存 .* 的预测$/ }))
  expect(write).toHaveBeenCalledTimes(1)
  const entry = write.mock.calls[0][0]
  expect(JSON.parse(entry.payload)).toMatchObject({
    targetAt: now - 15000 + 24 * HOUR,
    scope: 'overview',
    originLevel: '1650000',
  })
})

test('初估单独列出完整对账底数，手动保存使用相同底数，提醒可按档收起', () => {
  input(1000000)
  page()
  const panel = screen.getByRole('region', { name: '增长效率与目标预测' })
  vi.spyOn(Date, 'now').mockReturnValue(now)
  fireEvent.click(screen.getByRole('button', { name: /^保存 .* 的预测$/ }))
  expect(write).toHaveBeenCalledTimes(1)
  const expected = JSON.parse(write.mock.calls[0][0].payload).level
  expect(panel.textContent).toContain(
    '对账时刻 2026-12-09 12:00 · 预计 ' + Number(expected).toLocaleString('en-US') + ' 级',
  )
  expect(panel.textContent).not.toContain('较远时段')
  fireEvent.click(screen.getByRole('button', { name: '不再提醒' }))
  expect(screen.queryByRole('link', { name: '备份本档' })).toBeNull()
})

test('概览默认只展示实测、目标预测与曲线，战报和回顾按需调用', () => {
  input(1, 1000, 1, 2000)
  data.drafts.calculator = JSON.stringify({ levelOverride: '3000' })
  page()
  expect(screen.queryByRole('region', { name: '本轮成长' })).toBeNull()
  expect(screen.queryByRole('region', { name: '成长回顾' })).toBeNull()
  expect(screen.getByRole('region', { name: '增长效率与目标预测' }).textContent).toContain(
    '距目标还差 1,000 级',
  )
  fireEvent.click(screen.getByRole('link', { name: '本轮详情' }))
  expect(screen.getByRole('region', { name: '本轮成长' })).toBeTruthy()
  fireEvent.click(screen.getByRole('link', { name: '成长回顾' }))
  expect(screen.getByRole('region', { name: '成长回顾' })).toBeTruthy()
  fireEvent.click(screen.getByRole('link', { name: '实测曲线' }))
  expect(screen.getByText('曲线范围 24')).toBeTruthy()
  expect(write).not.toHaveBeenCalled()
})

test('已过预计时刻仅提示待补测，末次实测的差额与当前推算分开', () => {
  input(39900, 40000)
  data.observations[0].time.timestamp = now - 13 * HOUR
  data.observations[1].time.timestamp = now - 12 * HOUR
  data.drafts.calculator = JSON.stringify({ levelOverride: '42000' })
  page()
  const area = screen.getByRole('region', { name: '增长效率与目标预测' })
  expect(area.textContent).toContain('末次实测距目标还差 2,000 级')
  expect(area.textContent).toContain('已过预计时刻，待实测')
  expect(area.textContent).not.toContain('预计已达标')
})
test('同一档内出现多个玩家时，概览不按最后一个玩家的等级计算个人差额', () => {
  input(1, 39900, 40000)
  data.observations.forEach((row, i) => {
    row.playerId = i === 2 ? '02' : '01'
  })
  data.drafts.calculator = JSON.stringify({ levelOverride: '42000' })
  page()
  const area = screen.getByRole('region', { name: '增长效率与目标预测' })
  expect(area.textContent).not.toContain('距目标还差')
  expect(area.textContent).not.toContain('记录时已达到')
  expect(area.textContent).toContain('玩家')
})

test('概览将记录入口和实测放在一起，精确值按需展开，过期目标不重复给出补记入口', () => {
  input(1000000, 2000000)
  data.drafts.calculator = JSON.stringify({ levelOverride: '2000100' })
  page()
  const card = screen.getByRole('region', { name: /第 1 轮/ })
  const action = within(card).getByRole('link', { name: '记录等级' })
  expect(action.getAttribute('href')).toBe('/records?from=overview')
  const forecast = screen.getByRole('region', { name: '增长效率与目标预测' })
  expect(forecast.textContent).toContain('已过预计时刻，待实测')
  expect(screen.queryByRole('link', { name: '记录当前等级' })).toBeNull()
  const toggle = within(card).getByRole('button', { name: /理论神力/ })
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(toggle)
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
  expect(document.getElementById(toggle.getAttribute('aria-controls')!)?.textContent).toContain(
    '原始神力 8000000000000000000',
  )
  expect(write).not.toHaveBeenCalled()
})
