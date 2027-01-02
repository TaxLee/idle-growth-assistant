// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { Link, MemoryRouter, useLocation } from 'react-router'
import { useState, useSyncExternalStore } from 'react'
import { blank, type Journal, type Snapshot } from '../../domain/model'
import { apply, type Command } from '../../domain/actions'
import { timeline } from '../../domain/timeline'
import Calculator from '../calculator'
import { makeObservation, type Inputs } from './form'

const clock = Date.parse('2026-12-04T10:31:03+08:00')
const state = { snapshot: { slot: '1', generation: 0, revision: 0, data: blank() } as Snapshot }
let pauseWrite: Promise<void> | undefined
const subscribers = new Set<() => void>()
function subscribe(render: () => void) {
  subscribers.add(render)
  return () => {
    subscribers.delete(render)
  }
}
const scenes: Record<string, Record<string, string>> = {}

vi.mock('../../app/context', () => ({
  useApp() {
    useSyncExternalStore(subscribe, () => state.snapshot)
    const current = state.snapshot
    return {
      data: current.data,
      slot: '1',
      snapshot: current,
      line: timeline(current.data, clock),
      asOf: clock,
      busy: false,
      flash: vi.fn(),
      tutorial: vi.fn(),
      async batch(
        commands: Command[],
        snapshot: Snapshot,
        guard: (data: Journal, now: number) => void,
      ) {
        if (pauseWrite) await pauseWrite
        if (snapshot.revision !== state.snapshot.revision) throw Error('请核对新版本')
        const next = structuredClone(current)
        guard(next.data, clock)
        for (const key of Object.keys(scenes))
          scenes[key] = JSON.parse(next.data.drafts[key] ?? '{}')
        const result = commands.map((cmd) => apply(next.data, cmd, clock))
        state.snapshot = { ...next, revision: current.revision + 1 }
        subscribers.forEach((render) => render())
        return result
      },
    }
  },
  useFields(name: string) {
    const [, update] = useState(0)
    const fields = scenes[name] ?? {}
    function replace(f: Record<string, string>) {
      scenes[name] = f
      state.snapshot.data.drafts[name] = JSON.stringify(f)
      update((n) => n + 1)
    }
    return {
      fields,
      replace,
      conflict: false,
      patch: (f: Record<string, string>) => replace({ ...scenes[name], ...f }),
      set: (k: string, v: string) => replace({ ...scenes[name], [k]: v }),
    }
  },
}))
vi.mock('../capture', () => ({ Capture: () => null }))
vi.mock('../overview/Milestones', () => ({ AuthorMilestones: () => null }))

function fill(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
}
function press(name: string) {
  fireEvent.click(screen.getByRole('button', { name }))
}
function start(path = '/calculator') {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Calculator />
    </MemoryRouter>,
  )
}
const level = '观测等级',
  date = '观测时间（北京时间）',
  save = '保存本次记录'
beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(clock)
  state.snapshot = { slot: '1', revision: 0, generation: 0, data: blank() }
  for (const key of Object.keys(scenes)) delete scenes[key]
})
afterEach(() => {
  pauseWrite = undefined
  cleanup()
  vi.restoreAllMocks()
})

describe('计算器入口、草稿和实测', () => {
  it('录入两次，修正上次，保留上一版和目标', async () => {
    start()
    fill('目标等级', '20')
    fill(level, '10')
    expect(screen.getByDisplayValue('2026-12-04T10:31:03')).toBeTruthy()
    fill(date, '2026-12-04T10:00')
    press(save)
    await screen.findByText('本次实测已保存。')
    press('记当前等级')
    expect(document.activeElement).toBe(screen.getByLabelText(level))
    fill(level, '12')
    fill(date, '2026-12-04T10:30')
    press(save)
    await screen.findByText('本次实测已保存。')
    const before = timeline(state.snapshot.data, clock)
    expect(before.intervals[0]).toMatchObject({ delta: 728n, perHour: 1456 })
    press('修正上次')
    fill(level, '11')
    press('保存修改')
    await screen.findByRole('button', { name: save })
    const after = timeline(state.snapshot.data, clock)
    expect(after.intervals[0]).toMatchObject({ delta: 331n, perHour: 662 })
    expect(after.latest?.observation?.revisions?.[0].row).toMatchObject({ level: '12' })
    expect(screen.getByDisplayValue('20')).toBeTruthy()
    expect(screen.getByDisplayValue('11')).toBeTruthy()
  })
  it('试算、重置和切换样例不会把数据保存到个人表单', async () => {
    start()
    fill(level, '9876')
    press('试算示例')
    expect(screen.queryByRole('button', { name: save })).toBeNull()
    expect(screen.getByText('15,356,125')).toBeTruthy()
    expect(screen.getByText('2026-12-24 11:52')).toBeTruthy()
    fill('目标等级', '5000000')
    expect(screen.getByText('实测已达标')).toBeTruthy()
    press('重置示例')
    press('收益表试算')
    expect(screen.getByText('18,540,110')).toBeTruthy()
    expect(screen.getByText('13.573 天')).toBeTruthy()
    fill('每分钟经验收益', '114.86')
    expect(screen.getByText('6.786 天')).toBeTruthy()
    fill('暴击伤害目标', '18000')
    expect(screen.getByDisplayValue('23400')).toBeTruthy()
    press('退出示例')
    expect(screen.getByDisplayValue('9876')).toBeTruthy()
    expect(state.snapshot.revision).toBe(0)
    expect(scenes.calculator.level).toBe('9876')
  })
  it('手填短间隔每次变化均重新核对，另记不清除未保存草稿', async () => {
    start()
    fill(level, '100')
    fill(date, '2026-12-04T10:30:47')
    press(save)
    await screen.findByText('本次实测已保存。')
    press('记当前等级')
    fill(level, '109')
    expect(screen.getByText(/相隔 16 秒/)).toBeTruthy()
    const button = screen.getByRole('button', { name: save })
    expect(button.hasAttribute('disabled')).toBe(true)
    fireEvent.click(screen.getByLabelText('已核对等级和时间'))
    expect(button.hasAttribute('disabled')).toBe(false)
    fill(level, '111')
    expect(button.hasAttribute('disabled')).toBe(true)
    press('记当前等级')
    const group = screen.getByRole('group', { name: '已有观测草稿' })
    expect(within(group).getByRole('link', { name: '保留草稿，另记一笔' })).toBeTruthy()
    expect(scenes.calculator.level).toBe('111')
  })
})

it('未确认的经验、面板变更不沿用上次成功提示', async () => {
  start()
  fill(level, '102')
  press(save)
  await screen.findByText('本次实测已保存。')
  fill('每分钟经验收益', '44')
  expect(screen.queryByText('本次实测已保存。')).toBeNull()
  expect(
    state.snapshot.data.observations[0].calculatorReading?.experiencePerMinute,
  ).toBeUndefined()
})

it('先填写收益或玩家信息，再点记当前等级，保留已有输入', () => {
  start()
  fill('每分钟经验收益', '38.50')
  press('记当前等级')
  expect(screen.getByDisplayValue('38.50')).toBeTruthy()
  expect(screen.getByRole('group', { name: '已有观测草稿' })).toBeTruthy()
})

it('切换经验单位后修正等级，不把尚未填写收益的单位恢复为默认值', async () => {
  start()
  fill(level, '10')
  press(save)
  await screen.findByText('本次实测已保存。')
  fill('经验单位', 'AA')
  press('修正上次')
  fill(level, '12')
  press('保存修改')
  await screen.findByRole('button', { name: save })
  expect(screen.getByDisplayValue('AA')).toBeTruthy()
  expect(screen.getByDisplayValue('12')).toBeTruthy()
  expect(state.snapshot.data.observations[0].calculatorReading).toEqual({})
})

function prepare(fields: Inputs) {
  scenes.calculator = fields
  state.snapshot.data.drafts.calculator = JSON.stringify(fields)
}
const previous = {
  level: '999999',
  rebirthAt: '2026-12-04T08:00:01',
  observedAt: '2026-12-04T10:02:19',
  levelOverride: '1000000',
  experiencePerMinute: '50',
  experienceUnit: 'CC',
}

it('在记录页同分钟另记 1 级后，下一笔快记只清除已过期的转生时间', async () => {
  const data = state.snapshot.data
  data.observations.push(
    makeObservation({ level: '1', observedAt: previous.rebirthAt }, 'one'),
    makeObservation(previous, 'two'),
    makeObservation({ level: '1', observedAt: '2026-12-04T10:02:35' }, 'three'),
  )
  prepare(previous)
  start()
  press('记当前等级')
  expect(scenes.calculator.rebirthAt).toBe('')
  expect(scenes.calculator.levelOverride).toBe(previous.levelOverride)
  fill(level, '20')
  press(save)
  await screen.findByText('本次实测已保存。')
  expect(state.snapshot.data.observations).toHaveLength(4)
  expect(state.snapshot.data.events).toHaveLength(0)
})

it('计算器结果补记使用当前时间，保留本轮转生与返回预测的入口', async () => {
  state.snapshot.data.observations.push(
    makeObservation({ level: '1', observedAt: previous.rebirthAt }, 'one'),
    makeObservation(previous, 'two'),
  )
  prepare(previous)
  start('/calculator?from=forecast&view=schedule')
  fireEvent.click(screen.getByRole('link', { name: '补记当前等级' }))
  await screen.findByDisplayValue('2026-12-04T10:31:03')
  expect(scenes.calculator.level).toBe('')
  expect(scenes.calculator.rebirthAt).toBe(previous.rebirthAt)
  expect(document.activeElement).toBe(screen.getByLabelText(level))
  expect(screen.getByRole('link', { name: '返回预测' }).getAttribute('href')).toBe(
    '/forecast?view=schedule',
  )
})

it('预测页补记不会覆盖只有观测时间的手填草稿，另记也能返回原方案', () => {
  prepare({ observedAt: previous.observedAt })
  start('/calculator?from=forecast&view=rounds&quick=1#observation')
  const group = screen.getByRole('group', { name: '已有观测草稿' })
  expect(within(group).getByRole('link').getAttribute('href')).toContain(
    'from=forecast&view=rounds',
  )
  expect(scenes.calculator.observedAt).toBe(previous.observedAt)
  press('继续填写')
  press('记当前等级')
  expect(screen.getByRole('group', { name: '已有观测草稿' })).toBeTruthy()
})

it('预测页补记从当前北京时间起填，并保留手填目标', () => {
  prepare({ levelOverride: '1200000' })
  start('/calculator?from=forecast&view=custom&quick=1#observation')
  expect(scenes.calculator.observedAt).toBe('2026-12-04T10:31:03')
  expect(scenes.calculator.levelOverride).toBe('1200000')
  expect(screen.getByRole('link', { name: '返回预测' }).getAttribute('href')).toBe(
    '/forecast?view=custom',
  )
})

const recheck = '/calculator?review=two&slot=1&revision=2&generation=0#observation'
function olderMeasurement() {
  const original = makeObservation(
    {
      ...previous,
      'current.exp': '200',
      'current.attack': '100',
      'current.bonus': '100',
      'current.crit': '100',
      'current.other': '50',
    },
    'two',
  )
  const later = { level: '1000001', observedAt: '2026-12-04T10:30:00' }
  state.snapshot.data.observations.push(
    makeObservation({ level: '1', observedAt: '2026-12-04T08:01' }, 'one'),
    {
      ...original,
      level: '1000000',
      revisions: [{ until: clock - 1, row: original }],
      editedAt: clock - 1,
    },
    makeObservation(later, 'three'),
  )
  state.snapshot.revision = 2
  prepare({ ...later, levelOverride: '1234567' })
}

it('按记录和轮次重新核对旧快照，不覆盖当前观测与手填目标', async () => {
  olderMeasurement()
  start(recheck)
  expect(screen.getByText(/将修订原实测/).textContent).toContain('999999')
  expect(screen.getByDisplayValue('2026-12-04T08:01')).toBeTruthy()
  fill(level, '1000002')
  expect(screen.getByText(/原实测或核对输入已改变/)).toBeTruthy()
  expect(screen.getByRole('button', { name: '保存修改' }).hasAttribute('disabled')).toBe(true)
  fill(level, '1000000')
  press('保存修改')
  await screen.findByRole('button', { name: save })
  expect(state.snapshot.data.observations[1]).toMatchObject({
    level: '1000000',
    calculator: { level: '1000000', rebirthAt: '2026-12-04T08:01', experiencePerMinute: '50' },
  })
  expect(state.snapshot.data.observations[1].revisions).toHaveLength(2)
  expect(state.snapshot.data.observations).toHaveLength(3)
  expect(state.snapshot.data.events).toHaveLength(0)
  expect(scenes.calculator).toMatchObject({ level: '1000001', levelOverride: '1234567' })
})

it.each(['slot=1', 'revision=2', 'generation=0'])('核对链接的 %s 已变化时阻止进入', (param) => {
  olderMeasurement()
  start(recheck.replace(param, param.slice(0, -1) + '3'))
  expect(screen.getByRole('alert').textContent).toContain('重新核对')
  expect(scenes.calculatorEdit).toBeUndefined()
  expect(scenes.calculator.level).toBe('1000001')
})

it('概览与计算器共用本档的收起提示设置，恢复备份仍可用', () => {
  scenes.overview = { tutorial: 'done' }
  start()
  expect(screen.queryByRole('button', { name: '3 步上手' })).toBeNull()
  expect(screen.queryByRole('region', { name: '作者成长示例' })).toBeNull()
  expect(screen.getByRole('link', { name: '恢复备份' })).toBeTruthy()
  expect(screen.getByRole('button', { name: '试算示例' })).toBeTruthy()
})
it('计算器可收起入门示例且保留其他概览偏好', () => {
  scenes.overview = { horizonHours: '48' }
  start()
  fireEvent.click(screen.getByText('从两笔记录开始'))
  const intro = screen.getByRole('region', { name: '作者成长示例' })
  expect(intro.textContent).toContain('同一轮再记一笔')
  expect(intro.textContent).toContain('仍可在设置')
  press('收起示例')
  expect(document.activeElement).toBe(screen.getByLabelText(level))
  expect(scenes.overview).toMatchObject({ horizonHours: '48', tutorial: 'done' })
  expect(screen.queryByRole('button', { name: '3 步上手' })).toBeNull()
})

it('只为个人目标提供配点和两种时间的直达入口', () => {
  start()
  const guide = '两个时间怎么看？'
  const compare = '核对转生与配点'
  expect(screen.queryByRole('link', { name: guide })).toBeNull()
  fill('目标等级', '200')
  expect(screen.getByRole('link', { name: compare }).getAttribute('href')).toBe(
    '/forecast?view=attributes',
  )
  expect(screen.getByRole('link', { name: guide }).getAttribute('href')).toBe(
    '/guides?article=two-times',
  )
  press('试算示例')
  expect(screen.queryByRole('link', { name: compare })).toBeNull()
  expect(screen.queryByRole('link', { name: guide })).toBeNull()
})

it('保存期间主动离开快捷补记，延迟的写入不能抢走当前页', async () => {
  let finish!: () => void
  pauseWrite = new Promise<void>((resolve) => {
    finish = resolve
  })
  function Visible() {
    const { pathname, search } = useLocation()
    return <output data-testid="current">{pathname + search}</output>
  }
  render(
    <MemoryRouter
      initialEntries={[
        {
          pathname: '/calculator',
          search: '?from=forecast&quick=1',
          state: { returnAfterSave: true },
        },
      ]}
    >
      <Link to="/calculator">离开快捷补记</Link>
      <Visible />
      <Calculator />
    </MemoryRouter>,
  )
  fill(level, '12345')
  press(save)
  fireEvent.click(screen.getByRole('link', { name: '离开快捷补记' }))
  expect(screen.getByTestId('current').textContent).toBe('/calculator')
  await act(async () => {
    finish()
    await pauseWrite
  })
  expect(state.snapshot.data.observations.map((row) => row.level)).toEqual(['12345'])
  expect(screen.getByTestId('current').textContent).toBe('/calculator')
})

it('截图回填后改为相邻时间可直接保存', async () => {
  state.snapshot.data.observations.push(
    makeObservation({ level: '10', observedAt: '2026-12-04T10:30:00' }, 'prior'),
  )
  prepare({
    level: '11',
    screenshotText: '截图 battle.png',
    captureTime: '2026-12-04T10:30:10',
    observedAt: '2026-12-04T10:30:40',
  })
  start()
  expect(screen.queryByLabelText('已核对截图时间')).toBeNull()
  press(save)
  await screen.findByText('本次实测已保存。')
  expect(state.snapshot.data.observations.at(-1)).toMatchObject({
    level: '11',
    source: 'screenshot',
  })
})

it('空档直接显示五项属性，标题不可收起，快捷入口聚焦原值', () => {
  start()
  const panel = within(screen.getByRole('region', { name: '属性目标' }))
  const table = panel.getByRole('table', { name: '五项属性原值和目标' })
  expect(table.closest('details')).toBeNull()
  expect(within(table).getAllByRole('textbox')).toHaveLength(10)
  expect(panel.getByRole('button', { name: '识别属性截图' })).toBeTruthy()
  expect(screen.getByLabelText('每分钟经验收益').closest('details')?.open).toBe(false)
  expect(screen.queryByRole('button', { name: '打开教程' })).toBeNull()
  fireEvent.click(screen.getByRole('link', { name: '去填属性' }))
  expect(document.activeElement).toBe(panel.getByLabelText('经验原值'))
})

it('已有实测与手填目标时先展示已存预测，表单可补填，去掉重复的大字目标与战报', () => {
  const fact = { level: '100000', observedAt: '2026-12-04T06:00' }
  state.snapshot.data.observations.push(makeObservation(fact, 'v'))
  scenes.calculator = { ...fact, levelOverride: '120000' }
  start()
  expect(screen.queryByText('120,000')).toBeNull()
  expect(screen.queryByRole('button', { name: '生成挂机战报纪念图' })).toBeNull()
  expect(screen.getByRole('region', { name: '最近实测变化' }).textContent).toContain(
    '距目标还差 20,000 级',
  )
  expect(screen.getByRole('region', { name: '按已存记录 · 预计达成（北京时间）' })).toBeTruthy()
  expect(screen.queryByRole('region', { name: '按表单收益 · 预计达成（北京时间）' })).toBeNull()
  press('补填经验收益')
  const income = screen.getByLabelText('每分钟经验收益')
  expect(document.activeElement).toBe(income)
  expect(income.closest('details')?.open).toBe(true)
  fill('每分钟经验收益', '13')
  const all = Array.from(document.querySelectorAll('.calc-estimates > section'))
  expect(all.map((node) => node.getAttribute('aria-label'))).toEqual([
    '按已存记录 · 预计达成（北京时间）',
    '按表单收益 · 预计达成（北京时间）',
  ])
})

it('恢复已填记录后属性常显，收益仍只在有误时展开', () => {
  const fact = {
    level: '100000',
    observedAt: '2026-12-04T06:00',
    experiencePerMinute: '50',
    experienceUnit: 'CC',
  }
  state.snapshot.data.observations.push(makeObservation(fact, 'v'))
  scenes.calculator = { ...fact, 'current.attack': '100', 'target.attack': '250' }
  start()
  expect(screen.getByLabelText('每分钟经验收益').closest('details')?.open).toBe(false)
  const attack = screen.getByRole<HTMLInputElement>('textbox', { name: '攻击力原值' })
  expect(attack.closest('details')).toBeNull()
  expect(attack.value).toBe('100')
  expect(screen.getByText('原值 1/5 · 目标 1/5')).toBeTruthy()
  cleanup()
  scenes.calculator = {
    ...fact,
    experienceUnit: 'FF',
    'current.attack': '100',
    'target.attack': '50',
  }
  start()
  expect(screen.getByLabelText('经验单位').closest('details')?.open).toBe(true)
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: '攻击力目标' }).value).toBe('50')
  expect(screen.getByText('攻击力目标不能低于原值。')).toBeTruthy()
})

it('快记、目标共用标题与标签，已存预测和修正共用一份实测起点', () => {
  const fact = { level: '100000', observedAt: '2026-12-04T06:00:19' }
  state.snapshot.data.observations.push(makeObservation(fact, 'v'))
  scenes.calculator = { levelOverride: '120000' }
  start()
  for (const label of ['观测等级', '目标等级']) {
    const heading = screen.getByRole('heading', { name: new RegExp(label) })
    expect(heading.querySelector('label')?.control).toBe(screen.getByLabelText(label))
  }
  const latest = () => screen.getAllByText(/100,000 级/)
  expect(latest()).toHaveLength(1)
  expect(screen.getAllByText(/2026-12-04 06:00:19/)).toHaveLength(1)
  expect(screen.queryByRole('link', { name: '两个时间怎么看？' })).toBeNull()
  press('修正上次')
  fill('观测等级', '110000')
  expect(latest()).toHaveLength(1)
  expect(
    screen.getByRole('region', { name: '按已存记录 · 预计达成（北京时间）' }).textContent,
  ).toContain('100,000 级')
})

it('表单收益仅在等级与观测时刻都相同时共用实测起点，差一秒也分开', () => {
  state.snapshot.data.observations.push(makeObservation(previous, 'x'))
  scenes.calculator = { ...previous }
  start()
  const section = screen.getByRole('region', { name: '按表单收益 · 预计达成（北京时间）' })
  expect(section.getAttribute('aria-describedby')).toBe('calc-last-reading')
  expect(section.textContent).not.toContain('表单观测 ·')
  fill(date, '2026-12-04T10:02:20')
  expect(section.hasAttribute('aria-describedby')).toBe(false)
  expect(section.textContent).toContain('表单观测 · 2026-12-04 10:02:20')
  fill(date, previous.observedAt)
  fill(level, '999990')
  expect(section.textContent).toContain('999,990 级')
})
