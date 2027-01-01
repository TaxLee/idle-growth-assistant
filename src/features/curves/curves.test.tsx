// @vitest-environment jsdom
import { useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { blank, type Observation, type Timeline } from '../../domain/model'
import { timeline } from '../../domain/timeline'
import { HOUR } from '../../domain/time'
import { growthProjection } from '../../domain/roundTrend'
import Curves from '../curves'

let line: Timeline
const data = blank('UTC')
vi.mock('../../app/context', async () => {
  const { useState } = await import('react')
  return {
    useApp: () => ({ data, line }),
    useFields: (_name: string, defaults: Record<string, string>) => {
      const [fields, set] = useState(defaults)
      const patch = (changes: Record<string, string>) => set((old) => ({ ...old, ...changes }))
      return { fields, patch, set: (key: string, value: string) => patch({ [key]: value }) }
    },
  }
})
const engine = vi.hoisted(() => ({ failed: false }))
vi.mock('./canvas', () => ({
  default: ({ mark }: { mark?: { x: number } }) => {
    if (engine.failed) throw new Error('测试图表模块加载失败')
    return <canvas data-marker={mark?.x} />
  },
}))
afterEach(() => {
  engine.failed = false
  cleanup()
})
function Charts() {
  const [hours, choose] = useState(24)
  return (
    <Curves projection={growthProjection(line)} horizonHours={hours} chooseHours={choose} />
  )
}
function mount(levels: number[], minutes?: number[], asOf = 500 * HOUR) {
  data.observations = levels.map((level, i): Observation => ({
    id: 'sample' + i,
    level: String(level),
    source: 'manual',
    sequence: i,
    time: { timeZone: 'UTC', precision: 'minute', timestamp: (minutes?.[i] ?? i * 60) * 60000 },
  }))
  line = timeline(data, asOf)
  return render(
    <MemoryRouter>
      <Charts />
    </MemoryRouter>,
    { onCaughtError: () => {} },
  )
}
function panel(name: string) {
  return within(screen.getByRole('region', { name }))
}
const button = (name: string) => screen.getByRole('button', { name })
const power = () => panel('理论神力曲线')

it('切换图表保留已选轮次和横轴，逐小时调整联动三张图，降速末点仍在明细中', async () => {
  const view = mount([1, 3, 4, 1, 5, 6, 1, 4, 4], [0, 120, 240, 360, 480, 600, 720, 840, 960])
  fireEvent.click(button('神力'))
  fireEvent.click(panel('成长曲线').getByRole('button', { name: '全部周期' }))
  fireEvent.click(panel('成长曲线').getByLabelText('按转生后小时对齐'))
  const comp = panel('同轮龄对比')
  fireEvent.click(comp.getByLabelText('按 1 小时查看拟合数据'))
  const input = comp.getByLabelText('比较轮龄（小时）')
  fireEvent.change(input, { target: { value: '1' } })
  expect(comp.getByRole('table').textContent).toContain('+376.92%')
  fireEvent.change(comp.getByLabelText('对照基准'), { target: { value: 'cycle:sample3' } })
  expect(comp.getByRole('table').textContent).toContain('−33.33%')
  fireEvent.click(button('三图'))
  await screen.findAllByRole('img')
  await vi.waitFor(() =>
    expect(view.container.querySelectorAll('canvas[data-marker="3600000"]')).toHaveLength(3),
  )
  fireEvent.change(input, { target: { value: '3' } })
  expect(comp.getByRole('table').textContent).toContain('末段降速已排除')
  const details = panel('神力增速曲线').getByText('增速明细（6）')
  fireEvent.click(details)
  expect(await screen.findByText('末段降速 · 拟合时排除')).toBeTruthy()
  fireEvent.click(panel('成长曲线').getByRole('button', { name: '本轮' }))
  expect(screen.queryByLabelText('按转生后小时对齐')).toBeNull()
})

it('日期图同时支持方向键、整点和非整点实测，退出光标保留原始表', async () => {
  mount([2, 4], [0, 130])
  const plot = power().getByRole('group', { name: /理论神力绘图区/ })
  fireEvent.focus(plot)
  fireEvent.keyDown(plot, { key: 'ArrowRight' })
  expect(power().getByText(/实测 · 4 级/)).toBeTruthy()
  fireEvent.click(panel('成长曲线').getByLabelText('按 1 小时查看拟合数据'))
  fireEvent.keyDown(plot, { key: 'Home' })
  fireEvent.keyDown(plot, { key: 'ArrowRight' })
  expect(power().getByText(/段内拟合 · 3 级 · 33 神力/)).toBeTruthy()
  fireEvent.keyDown(plot, { key: 'ArrowRight' })
  fireEvent.keyDown(plot, { key: 'ArrowRight' })
  expect(power().getByText(/实测 · 4 级/)).toBeTruthy()
  fireEvent.keyDown(plot, { key: 'Escape' })
  expect(power().queryByText(/实测 · 4 级/)).toBeNull()
  fireEvent.click(power().getByText('原始观测（2）'))
  expect(await power().findByText(/原始神力 64/)).toBeTruthy()
})

it('增速指针显示所在区间，恰到端点取刚结束的区间，空档不显示别段增速', () => {
  mount([1, 3, 20, 1, 3], [0, 60, 600, 720, 780])
  const rate = panel('神力增速曲线')
  fireEvent.click(panel('成长曲线').getByRole('button', { name: '收起预测' }))
  fireEvent.click(panel('成长曲线').getByRole('button', { name: '全部周期' }))
  const area = rate.getByRole('group', { name: /增速绘图区/ })
  const bounds = vi
    .spyOn(area, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(0, 0, 326, 252))
  const hit = (hour: number) =>
    fireEvent.pointerDown(area, { clientX: 48 + hour * 20, button: 0 })
  hit(4)
  expect(rate.getByText(/885.889 原始神力\/小时/)).toBeTruthy()
  hit(1)
  expect(rate.getByText(/26 原始神力\/小时/)).toBeTruthy()
  hit(11)
  expect(rate.getByText(/没有可用区间/)).toBeTruthy()
  fireEvent.keyDown(area, { key: 'ArrowRight' })
  expect(rate.getByText(/第 2 轮 · 26 原始神力\/小时/)).toBeTruthy()
  bounds.mockRestore()
})

it('重新勾齐所有轮次后保持全选，自动包含后来录入的轮次', () => {
  const view = mount([1, 2, 1, 4])
  fireEvent.click(button('曲线只比较最近两轮'))
  const comp = panel('同轮龄对比')
  const first = comp.getByLabelText('第 1 轮')
  fireEvent.click(first)
  fireEvent.click(first)
  const next = {
    ...data.observations[0],
    id: 'another',
    time: { ...data.observations[0].time, timestamp: 6 * HOUR },
  }
  line = timeline({ ...data, observations: [...data.observations, next] }, 7 * HOUR)
  view.rerender(
    <MemoryRouter>
      <Charts />
    </MemoryRouter>,
  )
  expect(comp.getByText('选择轮次（3/3）')).toBeTruthy()
})

it('涉及待核对轮时暂停快慢差值，保留记录链接，换基准后恢复其余比较', () => {
  mount([1, 11, 15, 20, 1, 10, 8, 12, 1, 9, 16, 21])
  fireEvent.click(button('曲线只比较最近两轮'))
  const comp = panel('同轮龄对比')
  fireEvent.click(comp.getByLabelText('按 1 小时查看拟合数据'))
  expect(comp.getByRole('table').textContent).not.toContain('%')
  expect(comp.getByRole('link', { name: /核对/ }).getAttribute('href')).toContain(
    'decline=sample6',
  )
  fireEvent.click(comp.getByText('全选'))
  fireEvent.change(comp.getByLabelText('对照基准'), { target: { value: 'cycle:sample0' } })
  expect(comp.getByRole('table').textContent).toContain('+5%')
})

it('跨页对照基准不变，逐条明细展开才渲染，换轮不影响切回本轮', async () => {
  mount(Array.from({ length: 45 }, (_, i) => [1, i + 2]).flat())
  fireEvent.click(button('神力'))
  fireEvent.click(panel('成长曲线').getByRole('button', { name: '全部周期' }))
  expect(power().queryAllByRole('listitem')).toHaveLength(0)
  fireEvent.click(power().getByText('原始观测（90）'))
  expect(await power().findAllByRole('listitem')).toHaveLength(20)
  fireEvent.click(power().getByRole('button', { name: '下一页' }))
  expect(power().getAllByRole('listitem')[0].textContent).toContain('第 35 轮')
  fireEvent.click(panel('成长曲线').getByLabelText('按转生后小时对齐'))
  const comp = panel('同轮龄对比')
  fireEvent.click(comp.getByLabelText('按 1 小时查看拟合数据'))
  fireEvent.click(comp.getByRole('button', { name: '后一页对比' }))
  expect(comp.getAllByRole('rowheader')[0].textContent).toContain('第 21 轮')
  expect(comp.getByRole('table').textContent).toContain('+1,000%')
  fireEvent.click(comp.getByRole('button', { name: '后一页对比' }))
  expect(comp.getAllByRole('rowheader')).toHaveLength(5)
  fireEvent.click(panel('成长曲线').getByRole('button', { name: '本轮' }))
  expect(power().getByText(/2 条等级记录/)).toBeTruthy()
})

it('横向触摸移动按实际绘图区定位，纵向拖动不阻止页面滚动', async () => {
  mount([2, 4], [0, 130])
  fireEvent.click(panel('成长曲线').getByRole('button', { name: '收起预测' }))
  const area = power().getByRole('group', { name: /理论神力绘图区/ })
  const bounds = vi
    .spyOn(area, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(50, 0, 326, 252))
  fireEvent.click(panel('成长曲线').getByLabelText('按 1 小时查看拟合数据'))
  const send = (type: string, x: number, y: number) => {
    const event = new PointerEvent(type, {
      pointerId: 7,
      pointerType: 'touch',
      buttons: 1,
      button: 0,
      clientX: x,
      clientY: y,
      cancelable: true,
      bubbles: true,
    })
    fireEvent(area, event)
    return event.defaultPrevented
  }
  expect(send('pointerdown', 98, 100)).toBe(false)
  expect(send('pointermove', 98, 200)).toBe(false)
  expect(send('pointermove', 218, 150)).toBe(false)
  expect(power().getByText(/段内拟合 · 3 级 · 33 神力/)).toBeTruthy()
  send('pointermove', 338, 250)
  expect(power().getByText('1970-01-01 02:00')).toBeTruthy()
  send('pointermove', 98, 230)
  expect(power().getByText(/实测 · 2 级/)).toBeTruthy()
  bounds.mockRestore()
})

it('补记与转生配对的一级后保持同一轮为基准，纠正下降后恢复比较', () => {
  const view = mount([1, 4, 6, 1, 7, 5])
  const reset = {
    id: 'reset',
    type: 'rebirth',
    source: 'manual',
    sequence: 6,
    time: data.observations[3].time,
  } as const
  line = timeline(
    { ...data, observations: data.observations.filter((_, i) => i !== 3), events: [reset] },
    10 * HOUR,
  )
  const refresh = () =>
    view.rerender(
      <MemoryRouter>
        <Charts />
      </MemoryRouter>,
    )
  refresh()
  fireEvent.click(button('曲线只比较最近两轮'))
  const comp = panel('同轮龄对比')
  fireEvent.click(comp.getByLabelText('按 1 小时查看拟合数据'))
  fireEvent.change(comp.getByLabelText('对照基准'), { target: { value: 'cycle:reset' } })
  expect(comp.getByRole('table').textContent).toContain('相对第 2 轮')
  expect(comp.getByRole('table').textContent).not.toContain('%')
  line = timeline(
    {
      ...data,
      events: [reset],
      observations: data.observations.map((v, i) => (i === 5 ? { ...v, level: '9' } : v)),
    },
    10 * HOUR,
  )
  refresh()
  expect(comp.getByRole('table').textContent).toContain('相对第 2 轮')
  expect(comp.getByRole('table').textContent).toContain('−33.33%')
  expect(comp.queryByRole('link', { name: /核对/ })).toBeNull()
})

it('图表资源失败仍允许查阅精确神力和翻页', async () => {
  engine.failed = true
  mount(Array.from({ length: 21 }, (_, i) => i + 1))
  const chart = power()
  expect(await chart.findByText(/曲线暂时无法显示/)).toBeTruthy()
  fireEvent.click(chart.getByText('原始观测（21）'))
  expect(await chart.findByText(/原始神力 9261/)).toBeTruthy()
  fireEvent.click(chart.getByRole('button', { name: '下一页' }))
  expect(chart.getByText('原始神力 1')).toBeTruthy()
})

it('图例和轮次勾选从最新向前分页，切换后图表仍按时间排序', () => {
  mount(Array.from({ length: 25 }, (_, i) => [1, i + 2]).flat())
  fireEvent.click(button('等级'))
  fireEvent.click(panel('成长曲线').getByRole('button', { name: '全部周期' }))
  const legend = within(panel('成长曲线').getByRole('group', { name: '轮次图例' }))
  const names = () =>
    legend.getAllByRole('button', { name: /第 .+ 轮/ }).map((el) => el.textContent?.trim())
  expect(names()).toEqual(['第 25 轮', '第 24 轮', '第 23 轮', '第 22 轮'])
  fireEvent.click(legend.getByRole('button', { name: '下一组图例' }))
  expect(names()).toEqual(['第 21 轮', '第 20 轮', '第 19 轮', '第 18 轮'])
  fireEvent.click(panel('成长曲线').getByLabelText('按转生后小时对齐'))
  const comp = panel('同轮龄对比')
  fireEvent.click(comp.getByText('选择轮次（25/25）'))
  const first = () =>
    comp.getAllByRole('checkbox', { name: /第 .+ 轮/ })[0].getAttribute('aria-label')
  expect(first()).toBe('第 25 轮')
  fireEvent.click(comp.getByRole('button', { name: '下一页轮次' }))
  expect(first()).toBe('第 5 轮')
  fireEvent.click(comp.getByLabelText('按 1 小时查看拟合数据'))
  expect(comp.getAllByRole('option')[0].textContent).toBe('第 25 轮')
  expect((comp.getByLabelText('对照基准') as HTMLSelectElement).value).toBe('cycle:sample0')
})
it('单笔记录也能在增速图查看预测，切换图表可关闭，明细不增加伪实测', () => {
  mount([2000000])
  fireEvent.click(button('增速'))
  expect(button('收起预测').getAttribute('aria-pressed')).toBe('true')
  const rate = panel('神力增速曲线')
  expect(rate.getByText('0 个区间')).toBeTruthy()
  const surface = rate.getByRole('group', { name: /神力增速绘图区/ })
  fireEvent.keyDown(surface, { key: 'End' })
  expect(rate.getByText(/时段末预测.*\/小时/)).toBeTruthy()
  fireEvent.click(button('等级'))
  const level = panel('等级变化曲线')
  fireEvent.keyDown(level.getByRole('group', { name: /等级变化绘图区/ }), { key: 'End' })
  expect(level.getByText(/时段末预测.*级/)).toBeTruthy()
  fireEvent.click(button('收起预测'))
  expect(level.getByText(/实测 · 2,000,000 级/)).toBeTruthy()
})

it('增速区间内部的光标不标为时段末预测', () => {
  mount([1, 10, 18])
  fireEvent.click(button('增速'))
  expect(button('收起预测').getAttribute('aria-pressed')).toBe('true')
  const rate = panel('神力增速曲线')
  const area = rate.getByRole('group', { name: /神力增速绘图区/ })
  const bounds = vi
    .spyOn(area, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(0, 0, 590, 220))
  fireEvent.pointerDown(area, { pointerId: 1, button: 0, clientX: 571.5 })
  expect(rate.getByText(/预测区间均速 ·/)).toBeTruthy()
  fireEvent.keyDown(area, { key: 'End' })
  expect(rate.getByText(/时段末预测 ·/)).toBeTruthy()
  bounds.mockRestore()
})

it('三图默认展示预测，切换时段后末端读数随之更新，普通实测光标不动', () => {
  mount([1, 1000000, 2300000], [480, 540, 600], 12 * HOUR)
  const charts = ['理论神力曲线', '等级变化曲线', '神力增速曲线'].map(panel)
  const horizon = within(screen.getByRole('group', { name: '曲线预测时段' }))
  expect(horizon.getAllByRole('button').map((b) => b.textContent)).toEqual([
    '6 小时',
    '12 小时',
    '24 小时',
    '2 天',
    '5 天',
    '10 天',
  ])
  fireEvent.click(button('6 小时'))
  for (const chart of charts) {
    fireEvent.keyDown(chart.getByRole('group', { name: /绘图区/ }), { key: 'End' })
    expect(chart.getByRole('status').textContent).toMatch(/1970-01-01 18:00.*时段末预测/)
  }
  fireEvent.click(button('24 小时'))
  for (const chart of charts) {
    expect(chart.getByRole('status').textContent).toMatch(/1970-01-02 12:00.*时段末预测/)
  }
  fireEvent.keyDown(power().getByRole('group', { name: /绘图区/ }), { key: 'Home' })
  fireEvent.click(button('2 天'))
  expect(power().getByRole('status').textContent).toContain('实测 · 1 级')
  fireEvent.click(panel('成长曲线').getByRole('button', { name: '收起预测' }))
  expect(screen.queryByRole('group', { name: '曲线预测时段' })).toBeNull()
  expect(screen.getAllByRole('button', { name: '叠加预测' })).toHaveLength(1)
})

it('预测只算到当前时提示缩短时段，不声称覆盖所选时长', () => {
  mount([1, 4000000000000000], [0, 60], 1.5 * HOUR)
  expect(panel('成长曲线').getByText(/仅预测到当前/)).toBeTruthy()
  fireEvent.click(button('6 小时'))
  expect(panel('成长曲线').getByText(/至当前时刻后 6 小时/)).toBeTruthy()
})

it('查看时刻有秒数时预测区间的左右键与增速图同一小时，本轮和全部周期一致', () => {
  mount([1, 5, 1, 1000000], [0, 60, 125, 240], 6 * HOUR + 15000)
  fireEvent.click(panel('成长曲线').getByLabelText('按 1 小时查看拟合数据'))
  for (const scope of ['本轮', '全部周期']) {
    fireEvent.click(panel('成长曲线').getByRole('button', { name: scope }))
    for (const chart of ['理论神力曲线', '等级变化曲线', '神力增速曲线'].map(panel)) {
      const plot = chart.getByRole('group', { name: /绘图区/ })
      fireEvent.keyDown(plot, { key: 'End' })
      fireEvent.keyDown(plot, { key: 'ArrowLeft' })
      expect(chart.getByRole('status').textContent).toContain('1970-01-02 05:00:15')
    }
  }
})

it('跳到曲线末点后，触屏模拟的悬停不改读数，拖动或点按仍可改选', () => {
  mount([1, 10, 18])
  fireEvent.click(button('增速'))
  const chart = panel('神力增速曲线')
  const area = chart.getByRole('group', { name: /绘图区/ })
  const bounds = vi
    .spyOn(area, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(0, 0, 590, 220))
  const move = { pointerType: 'mouse', clientX: 150, buttons: 0, movementX: 10 }
  const end = () => fireEvent.keyDown(area, { key: 'End' })
  try {
    vi.stubGlobal('matchMedia', (test: string) => ({ matches: test === '(any-hover: none)' }))
    end()
    fireEvent.pointerMove(area, move)
    expect(chart.getByRole('status').textContent).toContain('时段末预测')
    fireEvent.pointerMove(area, { ...move, pointerType: 'touch', buttons: 1 })
    expect(chart.getByRole('status').textContent).not.toContain('时段末预测')
    end()
    fireEvent.pointerDown(area, { ...move, pointerType: 'touch', button: 0 })
    expect(chart.getByRole('status').textContent).not.toContain('时段末预测')
  } finally {
    bounds.mockRestore()
    vi.unstubAllGlobals()
  }
})

it('键盘定位后静止的鼠标不改读数，主动移鼠标仍可悬停', () => {
  mount([1, 10, 18])
  fireEvent.click(button('增速'))
  const chart = panel('神力增速曲线')
  const area = chart.getByRole('group', { name: /绘图区/ })
  const bounds = vi
    .spyOn(area, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(0, 0, 590, 220))
  try {
    fireEvent.keyDown(area, { key: 'End' })
    const move = { pointerType: 'mouse', clientX: 150, buttons: 0, movementX: 0, movementY: 0 }
    fireEvent.pointerMove(area, move)
    expect(chart.getByRole('status').textContent).toContain('时段末预测')
    fireEvent.pointerMove(area, { ...move, clientX: 155, movementX: 5 })
    expect(chart.getByRole('status').textContent).not.toContain('时段末预测')
    fireEvent.keyDown(area, { key: 'Escape' })
    fireEvent.pointerMove(area, move)
    expect(chart.queryByRole('status')).toBeNull()
  } finally {
    bounds.mockRestore()
  }
})

it('三图共享一套范围、时段和图例，切回单图不重设选项', () => {
  mount([1, 10, 1, 20], [0, 60, 120, 180], 4 * HOUR)
  const pane = panel('成长曲线')
  fireEvent.click(button('三图'))
  expect(pane.getAllByRole('group', { name: /绘图区/ })).toHaveLength(3)
  for (const name of ['本轮', '全部周期', '收起预测']) {
    expect(pane.getAllByRole('button', { name })).toHaveLength(1)
  }
  expect(pane.getAllByLabelText('按 1 小时查看拟合数据')).toHaveLength(1)
  fireEvent.click(button('全部周期'))
  const legend = pane.getByRole('group', { name: '轮次图例' })
  fireEvent.click(within(legend).getByRole('button', { name: '第 1 轮' }))
  fireEvent.click(button('等级'))
  expect(button('全部周期').getAttribute('aria-pressed')).toBe('true')
  expect(
    within(pane.getByRole('group', { name: '轮次图例' }))
      .getByRole('button', { name: '第 1 轮' })
      .getAttribute('aria-pressed'),
  ).toBe('false')
  fireEvent.click(button('三图'))
  fireEvent.click(pane.getByLabelText('按转生后小时对齐'))
  expect(pane.queryByRole('button', { name: '收起预测' })).toBeNull()
  expect(pane.getAllByRole('group', { name: /绘图区/ })).toHaveLength(3)
})
