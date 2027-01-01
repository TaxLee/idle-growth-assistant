// @vitest-environment jsdom
import { useState, type ReactNode } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { blank, type Journal } from '../../domain/model'
import type { PlanRequest, PlanReply } from '../../domain/planner'
import { schedule } from '../../domain/planner'
import { HOUR, ZONE } from '../../domain/time'
import { timeline } from '../../domain/timeline'
import { readFields } from '../../app/drafts'
import Planning from '../planning'
import type { Draft, View } from './form'

const instant = Date.parse('2026-12-01T12:00+08:00')
const calc = {
  'current.exp': '20500',
  'current.attack': '17000',
  'current.bonus': '17000',
  'current.crit': '17000',
  'current.other': '12190',
  'target.attack': '18000',
  'target.bonus': '18000',
  'target.crit': '18000',
  'target.other': '14000',
  experienceOverride: '23000',
}
let data: Journal = blank(),
  asOf = instant
vi.mock('../../app/context', () => ({
  readFields: (data: Journal, key: string) => readFields(data, key),
  useApp: () => ({
    data,
    asOf,
    slot: '1',
    snapshot: { slot: '1', generation: 0, revision: 0, data },
    line: timeline(data, asOf),
  }),
  useFields: (key: string) => {
    const [fields, update] = useState<Draft>(() => readFields(data, key))
    function patch(change: Draft) {
      update((prev) => ({ ...prev, ...change }))
    }
    return {
      fields,
      replace: update,
      patch,
      set: (k: string, v: string) => patch({ [k]: v }),
      conflict: false,
    }
  },
}))
vi.mock('../planFollowup', () => ({
  PlanFollowup: ({ children }: { children?: ReactNode }) => (
    <>
      {children}
      <aside>已冻结的日程</aside>
    </>
  ),
}))
const screenFor = (view: View) => (
  <MemoryRouter>
    <Planning view={view} />
  </MemoryRouter>
)
function open(view: View) {
  return render(screenFor(view))
}
function set(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
}
function load() {
  data.drafts.calculator = JSON.stringify(calc)
  data.observations = ['11500000', '12000000'].map((level, i) => ({
    id: 'r' + i,
    source: 'manual',
    sequence: i + 2,
    level,
    time: { timestamp: instant - (1 - i) * 6 * HOUR, precision: 'second', timeZone: ZONE },
  }))
}
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  data = blank()
  asOf = instant
})

test('空档可从属性页直接补原值，日程缺输入仍可看跟进', () => {
  const view = open('attributes')
  expect(screen.getByRole('link', { name: '填写属性原值' }).getAttribute('href')).toBe(
    '/calculator?from=forecast&view=attributes#attributes',
  )
  view.rerender(screenFor('schedule'))
  expect(screen.getByText('已冻结的日程')).toBeTruthy()
  expect(screen.getByRole('link', { name: '补记等级' }).getAttribute('href')).toContain(
    'view=schedule',
  )
})

test('三项/五维编辑、联动恢复、超精度输入不误报预算', () => {
  load()
  const { container } = open('attributes')
  expect(container.textContent).toContain('15,356,125 级')
  set('规划范围', 'stats')
  expect(container.textContent).toContain('实测已过估算门槛')
  expect(container.textContent).toContain('11,129,752 级')
  set('规划范围', 'all')
  set('生命值目标', '12190.5')
  expect(screen.getByRole('alert').textContent).toContain('生命值目标须为非负整数')
  expect(screen.queryByText('转生前核对')).toBeNull()
  set('生命值目标', '12190')
  set('经验加成目标', '20500')
  expect(container.textContent).toContain('11,129,752 级')
  fireEvent.click(screen.getByRole('button', { name: '恢复计算器目标' }))
  expect(container.textContent).toContain('15,356,125 级')
  expect(JSON.parse(data.drafts.calculator)).toEqual(calc)
})

test('旧档沿用自定天数，指定转生间隔能展开逐轮账目', async () => {
  load()
  data.workspace = [
    { id: 'plan.horizonPreset', value: 'custom' },
    { id: 'plan.customDays', value: '14' },
    { id: 'plan.intervals', value: '3+5+6' },
    { id: 'plan.policy', value: 'stats' },
  ]
  vi.stubGlobal(
    'Worker',
    class {
      onmessage?: (event: { data: PlanReply }) => void
      postMessage({ line, input }: PlanRequest) {
        this.onmessage?.({ data: { result: schedule(line, input) } })
      }
      terminate() {}
    },
  )
  open('schedule')
  expect((screen.getByLabelText('自定天数') as HTMLInputElement).value).toBe('14')
  const earlier = screen.getByLabelText('搜索期限')
  fireEvent.change(earlier, { target: { value: '30' } })
  fireEvent.change(earlier, { target: { value: 'custom' } })
  expect((screen.getByLabelText('自定天数') as HTMLInputElement).value).toBe('14')
  await screen.findByText(/^搜索完成/)
  expect(screen.getByText(/^搜索完成/).textContent).toContain('只比较了部分组合')
  const scope = screen.getByText(/^搜索完成/).closest('details')!
  expect(scope.open).toBe(false)
  expect(scope.querySelector('summary')?.textContent).toContain('只比较了部分组合')
  expect(scope.textContent).toContain('常规候选间隔')
  fireEvent.click(screen.getByText('比较候选与并列日程'))
  fireEvent.click(await screen.findByText(/^自定日程 ·/))
  await screen.findByText(/3 天、8 天、14 天/)
})

test('多轮固定日程保留未结算残轮，终点在重置时只显示 1 级', async () => {
  load()
  data.drafts.plan = JSON.stringify({
    'rounds.schedule': 'fixed',
    'rounds.wait': '2',
    'rounds.duration': '24',
    'rounds.pause': '2',
    'rounds.growth': 'manual',
    'rounds.rate': '1',
    'rounds.horizon': '64',
  })
  open('rounds')
  expect(screen.queryByRole('list', { name: '逐轮推演' })).toBeNull()
  expect(screen.getByRole('heading', { name: /^理论神力/ })).toBeTruthy()
  fireEvent.click(screen.getByText('逐轮明细'))
  const rows = await screen.findByRole('list', { name: '逐轮推演' })
  expect(rows.lastElementChild?.textContent).toContain('693,361 级')
  set('推演时长（小时）', '54')
  expect(rows.lastElementChild?.textContent).toContain('1 级')
  expect(rows.lastElementChild?.textContent).toContain('转生时刻')
})

test('多轮自动首转沿用所选三维门槛，计算器和预测页的手填等级依次优先', () => {
  load()
  data.workspace = [{ id: 'plan.policy', value: 'stats' }]
  const view = open('rounds')
  const report = screen.getByRole('region', { name: '多轮对比' })
  expect(report.textContent).toContain('目标 11,129,752 级。实测已达标')
  expect(report.textContent).toContain('只升三维预算')
  expect(report.textContent).toContain('预计首转 2026-12-01 12:00')
  data.drafts.calculator = JSON.stringify({ ...calc, levelOverride: '12345678' })
  view.rerender(screenFor('rounds'))
  expect(report.textContent).toContain('计算器手填等级')
  expect(report.textContent).toContain('目标 12,345,678 级。本轮预计')
  data.drafts.forecast = JSON.stringify({ goal: '12345700' })
  view.rerender(screenFor('rounds'))
  expect(report.textContent).toContain('预测页手填等级')
  expect(report.textContent).toContain('目标 12,345,700 级。本轮预计')
  set('转生日程', 'fixed')
  set('距首次转生的小时数', '0')
  set('后续各轮增长依据', 'manual')
  set('后续各轮假设速率（AA/天）', '0')
  expect(report.textContent).toContain('最高等级还差 345,700 级')
})

test('切换到自定优先项带入本档现值，恢复五维后留存的自定数值不覆盖计算器', () => {
  load()
  open('attributes')
  set('规划范围', 'priority')
  const exp = () => (screen.getByLabelText('经验加成目标') as HTMLInputElement).value
  expect(exp()).toBe('23000')
  set('经验加成目标', '24000')
  set('规划范围', 'all')
  expect(exp()).toBe('23000')
  set('规划范围', 'priority')
  expect(exp()).toBe('24000')
})

test('过期仅留一个返回本场景的复测入口，实测已经达到时不重复催记', () => {
  load()
  data.drafts.forecast = JSON.stringify({ goal: '13000000' })
  asOf = instant + 48 * HOUR
  const view = open('rounds')
  expect(screen.getByRole('link', { name: '记录当前等级' }).getAttribute('href')).toContain(
    'view=rounds',
  )
  data.drafts.forecast = JSON.stringify({ goal: '12000000' })
  asOf = instant + 60000
  view.rerender(screenFor('rounds'))
  expect(screen.queryByRole('link', { name: '记录当前等级' })).toBeNull()
  expect(view.container.textContent).toContain('实测已达标')
})

test('同档记录出现不同玩家 ID 时三个入口均停止规划', () => {
  load()
  data.observations[0].playerId = '001'
  data.observations[1].playerId = '1'
  const view = open('attributes')
  for (const name of ['attributes', 'schedule', 'rounds'] as const) {
    view.rerender(screenFor(name))
    expect(screen.getByRole('alert').textContent).toContain('不同玩家 ID')
    expect(screen.queryByText('转生前核对')).toBeNull()
    expect(screen.queryByText('调整多轮推演')).toBeNull()
  }
})

test('缺少结算依据的步骤不伪造零支出或购买后的结余', async () => {
  load()
  data.drafts.plan = JSON.stringify({ payout: 'unknown', intervals: '1' })
  vi.stubGlobal(
    'Worker',
    class {
      onmessage?: (event: { data: PlanReply }) => void
      postMessage({ line, input }: PlanRequest) {
        this.onmessage?.({ data: { result: schedule(line, input) } })
      }
      terminate() {}
    },
  )
  open('schedule')
  fireEvent.click(await screen.findByText('比较候选与并列日程'))
  fireEvent.click(await screen.findByText(/^自定日程 ·/))
  const row = await screen.findByText(/缺少覆盖此面板与等级的结算依据/)
  expect(row.parentElement?.textContent).not.toContain('预计支出')
  expect(row.parentElement?.textContent).not.toContain('预计结余')
})

test('配对门槛已越界时显示历史区间和待核实状态，自动首转不使用该门槛', () => {
  const time = (h: number) => ({
    timestamp: instant + (h - 4) * HOUR,
    timeZone: ZONE,
    precision: 'second' as const,
  })
  const panel = { attack: '0', bonus: '0', crit: '0', exp: '0', other: '0' }
  data.observations = [
    {
      id: 'first',
      sequence: 2,
      source: 'manual',
      time: time(0),
      level: '2',
      observedPanel: panel,
      observedRealm: '遗忘 IV',
    },
    {
      id: 'last',
      sequence: 2,
      source: 'manual',
      time: time(4),
      level: '3000',
      observedBalanceRaw: '0',
    },
  ]
  data.events = [
    {
      id: 'version',
      sequence: 1,
      source: 'manual',
      time: time(0),
      type: 'version_change',
      gameVersion: '1',
    },
  ]
  for (const [h, l] of [
    [1, 2000],
    [2, 2100],
    [3, 2050],
  ])
    data.events.push({
      id: 'r' + h,
      sequence: 1,
      source: 'manual',
      time: time(h),
      type: 'rebirth',
      actualSettledPowerRaw: String(l ** 3),
      confirmedFinalLevel: String(l),
    })
  data.drafts.plan = JSON.stringify({ payout: 'paired', policy: 'stats', common: '1' })
  const view = open('attributes')
  const report = screen.getByRole('region', { name: '转生前核对' })
  expect(report.textContent).toContain('2,000 至 2,100 级')
  expect(report.textContent).toContain('历史门槛 2,081 级')
  expect(report.textContent).toContain('当前到账待核实')
  expect(report.textContent).not.toContain('实测已过')
  view.rerender(screenFor('rounds'))
  expect(screen.getByRole('region', { name: '多轮对比' }).textContent).not.toContain(
    '按目标等级首转',
  )
})

test('有效的日程折起编辑区，操作耗时错误就地提示，不显示无关预测', () => {
  load()
  const { container } = open('schedule')
  const settings = screen.getByText('调整日程与目标').closest('details')!
  expect(settings.open).toBe(false)
  fireEvent.click(screen.getByText('调整日程与目标'))
  fireEvent.click(screen.getByText('可操作时段与自定日程'))
  set('每次转生额外操作耗时（分钟）', '15.5')
  const input = screen.getByLabelText('每次转生额外操作耗时（分钟）')
  expect(input.getAttribute('aria-invalid')).toBe('true')
  expect(input.closest('details')?.open).toBe(true)
  expect(input.closest('details')?.textContent).toContain('请填写非负整数')
  expect(container.textContent).not.toContain('实测后 24 小时预计')
  set('每次转生额外操作耗时（分钟）', '15')
  expect(settings.open).toBe(true)
})

test('多轮同一时长两项合计并排，结算与残轮分列，精确原值可核对未舍入的差额', () => {
  load()
  data.drafts.plan = JSON.stringify({
    'rounds.schedule': 'fixed',
    'rounds.wait': '12',
    'rounds.duration': '72',
    'rounds.horizon': '48',
    'rounds.growth': 'current_rate',
  })
  open('rounds')
  const totals = screen.getByLabelText('同一时长的理论神力')
  expect(Array.from(totals.querySelectorAll('dt'), (el) => el.textContent)).toEqual([
    '按日程合计',
    '持续挂机',
  ])
  const parts = screen.getByLabelText('按日程合计的构成')
  expect(Array.from(parts.querySelectorAll('dt'), (el) => el.textContent)).toEqual([
    '预计结算合计',
    '终点未结算',
  ])
  const details = screen.getByText('推演依据与原值').closest('details')!
  expect(details.open).toBe(false)
  fireEvent.click(screen.getByText('推演依据与原值'))
  const [total, kept, delta] = Array.from(details.querySelectorAll('dd'), (el) =>
    BigInt(el.textContent!.replaceAll(',', '')),
  )
  expect(total - kept).toBe(delta)
})

test('多轮推演设置只保留一个入口，输入出错自动展开，改正后保持展开', () => {
  load()
  data.drafts.plan = JSON.stringify({ 'rounds.schedule': 'fixed', 'rounds.horizon': '-1' })
  open('rounds')
  const controls = screen.getByText('调整多轮推演').closest('details')!
  expect(controls.open).toBe(true)
  expect(screen.queryByRole('heading', { name: '推演设置' })).toBeNull()
  expect(controls.contains(screen.getByRole('alert'))).toBe(true)
  set('推演时长（小时）', '48')
  expect(controls.open).toBe(true)
  expect(screen.queryByRole('alert')).toBeNull()
})

test('历史轮长不足时提供自填日程的选择，用户切换前保留原设定', () => {
  load()
  data.observations[0].level = '1'

  data.events = [
    {
      type: 'realm_change',
      id: 'realm',
      realmName: '混沌次元',
      time: data.observations[0].time,
      sequence: 0,
      source: 'manual',
    },
  ]
  data.drafts.plan = JSON.stringify({
    'rounds.schedule': 'historical',
    'rounds.horizon': '336',
  })
  open('rounds')
  expect(screen.getByRole('alert').textContent).toContain('自填日程')
  const schedule = screen.getByRole('combobox', { name: '转生日程' }) as HTMLSelectElement
  expect(schedule.value).toBe('historical')
  fireEvent.change(schedule, { target: { value: 'fixed' } })
  expect(screen.getByLabelText('距首次转生的小时数')).toBeTruthy()
  expect((screen.getByLabelText('推演时长（小时）') as HTMLInputElement).value).toBe('336')
})
