// @vitest-environment jsdom
import { useState } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router'
import { apply, type Command } from '../domain/actions'
import { blank, type Journal, type Snapshot, type GrowthEvent } from '../domain/model'
import { timeline } from '../domain/timeline'
import { parseInstant } from '../domain/time'
import Ledger, { CurrentSettlement, TransactionEvidence } from './ledger'

const time = parseInstant('2026-12-10T13:00')
const asOf = time.timestamp + 3600000
const reset: GrowthEvent = { id: 'reset', type: 'rebirth', source: 'manual', sequence: 2, time }
let current: Snapshot
let commitAt: number
let drafts: Map<string, Record<string, string>>
const flash = vi.fn()
const batch = vi.fn(
  async (
    commands: Command[],
    expected: Snapshot,
    guard?: (data: Journal, at: number) => void,
  ) => {
    if (expected.revision !== current.revision) throw Error('本档已变更。')
    const data = structuredClone(current.data)
    guard?.(data, commitAt)
    const result = commands.map((cmd) => apply(data, cmd, commitAt))
    current = { ...current, data, revision: current.revision + 1 }
    return result
  },
)
vi.mock('../app/context', () => ({
  useApp: () => ({
    snapshot: current,
    data: current.data,
    line: timeline(current.data, asOf),
    asOf,
    flash,
    batch,
    flush: async () => current,
    save: async (
      cmd: Command,
      expected: Snapshot,
      guard?: (data: Journal, at: number) => void,
    ) => (await batch([cmd], expected, guard))[0],
  }),
  useFields(key: string, defaults: Record<string, string> = {}) {
    const [fields, change] = useState(() => ({ ...defaults, ...drafts.get(key) }))
    function replace(value: Record<string, string>) {
      drafts.set(key, value)
      current.data.drafts[key] = JSON.stringify(value)
      change(value)
    }
    function patch(values: Record<string, string>) {
      replace({ ...fields, ...values })
    }
    return {
      fields,
      replace,
      patch,
      set: (k: string, value: string) => patch({ [k]: value }),
      reload: () => {},
      conflict: false,
    }
  },
}))
function Location() {
  const path = useLocation()
  return <output>{path.pathname + path.search + path.hash}</output>
}
function form(search: string, id?: string) {
  return (
    <MemoryRouter initialEntries={['/records?' + search + '#ledger']}>
      <Ledger editId={id} />
      <Location />
    </MemoryRouter>
  )
}
function enter(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
}
function click(name: string) {
  fireEvent.click(screen.getByRole('button', { name }))
}
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
  }
  drafts = new Map()
  current = { slot: '1', generation: 1, revision: 2, data: blank() }
  commitAt = asOf
  vi.spyOn(Date, 'now').mockReturnValue(asOf)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

it('账本展示余额冲突的两端值，核对链接定位到本档实测', () => {
  const earlier = { id: 'a', level: '1', time, sequence: 2, source: 'manual' as const }
  current.data.observations = [
    { ...earlier, observedBalanceRaw: '10' },
    {
      ...earlier,
      id: 'b',
      time: { ...time, timestamp: asOf },
      level: '10',
      observedBalanceRaw: '11',
    },
  ]
  render(form(''))
  expect(screen.getByText('余额待核对')).toBeTruthy()
  expect(screen.getByText(/按收支应为 10，实录 11/)).toBeTruthy()
  expect(screen.getByRole('link', { name: '核对等级记录' }).getAttribute('href')).toBe(
    '/records?edit=b&slot=1',
  )
})

it('购买前面板冲突仅在对应交易提示一次', () => {
  current.data.observations = [
    { id: 'o', level: '2', sequence: 2, source: 'manual', time, observedPanel: { exp: '0' } },
  ]
  current.data.events = [
    {
      id: 'u',
      type: 'upgrade',
      sequence: 4,
      time,
      source: 'manual',
      upgradeName: '攻击',
      before: { exp: '1' },
      after: { exp: '1' },
    },
  ]
  render(form(''))
  expect(screen.getAllByText(/上次记录为 0，购买前为 1/)).toHaveLength(1)
})

it('只有明确转生才提供本轮到账，零是有效读数', async () => {
  current.data.observations = [{ id: 'one', level: '1', time, sequence: 4, source: 'manual' }]
  const mounted = render(
    <MemoryRouter>
      <CurrentSettlement />
    </MemoryRouter>,
  )
  expect(screen.queryByText('本轮待办')).toBeNull()
  current.data.events = [reset]
  mounted.rerender(
    <MemoryRouter>
      <CurrentSettlement />
    </MemoryRouter>,
  )
  click('补记实际到账')
  enter('实际到账', '0')
  click('保存到账')
  await waitFor(() =>
    expect(current.data.events[0]).toMatchObject({
      id: 'reset',
      actualSettledPowerRaw: '0',
      time,
      sequence: 2,
    }),
  )
  expect(current.data.events[0].revisions).toHaveLength(1)
  expect(current.data.balances).toEqual([])
  expect(batch).toHaveBeenCalledOnce()
})

it('提交时已进入下一轮，不得向旧事件补账', async () => {
  current.data.events = [
    reset,
    { ...reset, id: 'future', time: { ...time, timestamp: asOf + 60000 } },
  ]
  render(
    <MemoryRouter>
      <CurrentSettlement />
    </MemoryRouter>,
  )
  click('补记实际到账')
  enter('实际到账', '1')
  enter('实际到账单位', 'AA')
  commitAt = asOf + 60000
  click('保存到账')
  await screen.findByRole('alert')
  expect(current.data.events[0]).not.toHaveProperty('actualSettledPowerRaw')
  expect((screen.getByLabelText('实际到账') as HTMLInputElement).value).toBe('1')
})

it('一次保存三条关联读数，精确原值可在记录里复核', async () => {
  render(form('transaction=rebirth'))
  enter('转生前等级', '3,000,000')
  enter('实际到账', '2.05')
  enter('实际到账单位', 'AA')
  enter('结算前余额', '0')
  enter('结算后余额', '2050000000000000000')
  click('保存转生')
  await waitFor(() => expect(current.data.events).toHaveLength(1))
  const event = current.data.events[0]
  expect(event).toMatchObject({
    actualSettledPowerRaw: '2050000000000000000',
    confirmedFinalLevel: '3000000',
  })
  expect(current.data.balances).toHaveLength(2)
  expect(batch).toHaveBeenCalledOnce()
  cleanup()
  render(
    <MemoryRouter>
      <TransactionEvidence event={event} balances={current.data.balances} />
    </MemoryRouter>,
  )
  expect(screen.getByText(/实际结算神力 2050000000000000000/)).toBeTruthy()
  expect(screen.getByText(/结算前余额 0/)).toBeTruthy()
})

it('补记关联购买后返回原日程，保留购买前后原始属性', async () => {
  current.data.events = [reset]
  render(form('from=forecast&view=schedule&transaction=upgrade&rebirthId=reset&at=' + asOf))
  enter('强化名称', '攻击力提升')
  enter('实际花费', '3')
  enter('购买后余额', '0')
  enter('购买前攻击力', '20')
  enter('购买后攻击力', '21')
  click('保存购买')
  await screen.findByText('/forecast?view=schedule')
  expect(current.data.events[1]).toMatchObject({
    type: 'upgrade',
    rebirthId: 'reset',
    before: { attack: '20' },
    after: { attack: '21' },
    costPowerRaw: '3',
    time: { timestamp: asOf },
  })
  expect(current.data.balances).toMatchObject([
    { phase: 'afterPurchase', versions: [{ powerRaw: '0' }] },
  ])
})

it('旧窗口提交被拒，输入仍可复核', async () => {
  current.data.events = [reset]
  const mounted = render(form('edit=reset', 'reset'))
  enter('实际到账', '7')
  current = { ...current, revision: 3 }
  mounted.rerender(form('edit=reset', 'reset'))
  const save = screen.getByRole('button', { name: '保存修改' })
  if (!save.hasAttribute('disabled')) fireEvent.click(save)
  await screen.findByRole('alert')
  expect((screen.getByLabelText('实际到账') as HTMLInputElement).value).toBe('7')
  expect(current.data.events).toEqual([reset])
})

it('撤回原余额保留旧版本，未改其他项与时刻', async () => {
  current.data.events = [reset]
  current.data.balances = [
    {
      id: 'b',
      eventId: 'reset',
      phase: 'afterSettlement',
      source: 'manual',
      versions: [{ knownAt: time.timestamp, time, powerRaw: '190000' }],
    },
  ]
  render(form('edit=reset', 'reset'))
  enter('结算后余额', '')
  click('保存修改')
  await waitFor(() => expect(current.data.balances[0].versions).toHaveLength(2))
  expect(current.data.balances[0]).toMatchObject({
    id: 'b',
    versions: [{ powerRaw: '190000' }, { powerRaw: null }],
  })
  expect(current.data.events[0]).toMatchObject(reset)
})

it('另一页只改过余额草稿时也拒绝覆盖，已记交易保持原样', async () => {
  current.data.events = [reset]
  render(form('edit=reset', 'reset'))
  enter('结算后余额', '99')
  const key = Object.keys(current.data.drafts)[0]
  current.data.drafts[key] = '{"afterSettlement":"100"}'
  click('保存修改')
  await screen.findByRole('alert')
  expect(current.data.events).toEqual([reset])
  expect(current.data.balances).toEqual([])
  expect(current.data.drafts[key]).toBe('{"afterSettlement":"100"}')
})

it('仅日期的原记录在填写准确购买时间之前不可记入余额', async () => {
  const day = { timeZone: time.timeZone, precision: 'date' as const, date: '2026-12-10' }
  current.data.events = [{ ...reset, id: 'p', type: 'upgrade', time: day, upgradeName: '攻击' }]
  render(form('edit=p', 'p'))
  click('补充时刻')
  enter('购买后余额', '1')
  click('保存修改')
  await screen.findByRole('alert')
  expect(current.data.balances).toEqual([])
  expect(current.data.events[0].time).toEqual(day)
})

it('概览修订后返回概览，购买关联保持原档号', async () => {
  current.data.events = [reset]
  render(form('edit=reset&from=overview', 'reset'))
  enter('实际到账', '19')
  click('保存修改')
  await screen.findByText('/overview')
  cleanup()
  render(form(''))
  expect(screen.getByRole('link', { name: '关联购买' }).getAttribute('href')).toContain(
    'slot=1',
  )
  expect(screen.getByRole('link', { name: '核对与修正' }).getAttribute('href')).toContain(
    'slot=1',
  )
})

it('从已有的 1 级补记交易，即使同刻有后续购买也只配对这条起点', async () => {
  current.data.observations = [
    {
      id: 'one',
      level: '1',
      confirmedFinalLevel: '3918475',
      time,
      sequence: 2,
      source: 'manual',
    },
  ]
  current.data.events = [
    { ...reset, id: 'already', type: 'upgrade', time, sequence: 4, upgradeName: '同刻强化' },
  ]
  render(form('transaction=rebirth'))
  enter('对应的 1 级实测', 'one')
  const final = screen.getByLabelText('转生前等级')
  expect((final as HTMLInputElement).value).toBe('3918475')
  enter('实际到账', '33')
  click('保存转生')
  await waitFor(() => expect(current.data.events).toHaveLength(2))
  const after = timeline(current.data, asOf)
  expect(after.rounds).toHaveLength(1)
  expect(after.points[0].event).toMatchObject({
    type: 'rebirth',
    time,
    actualSettledPowerRaw: '33',
  })
  expect(after.points[0].observation?.id).toBe('one')
})

it('旧版概览到账草稿只跟随原转生编号，核对后保存为精确值', async () => {
  current.data.events = [reset]
  current.data.workspace = [
    { id: 'overview.settlementEvent', value: 'other' },
    { id: 'overview.settlementAmount', value: '1.25' },
    { id: 'overview.settlementUnit', value: 'AA' },
  ]
  render(
    <MemoryRouter>
      <CurrentSettlement />
    </MemoryRouter>,
  )
  click('补记实际到账')
  expect((screen.getByLabelText('实际到账') as HTMLInputElement).value).toBe('')
  cleanup()
  current.data.workspace[0].value = 'reset'
  render(
    <MemoryRouter>
      <CurrentSettlement />
    </MemoryRouter>,
  )
  click('补记实际到账')
  expect((screen.getByLabelText('实际到账') as HTMLInputElement).value).toBe('1.25')
  expect((screen.getByLabelText('实际到账单位') as HTMLSelectElement).value).toBe('AA')
  expect(current.data.events).toEqual([reset])
  click('保存到账')
  await waitFor(() =>
    expect(current.data.events[0]).toMatchObject({
      actualSettledPowerRaw: '1250000000000000000',
    }),
  )
})

it('只能查看旧交易草稿，不能未经核对自动写入新档', () => {
  current.data.workspace = [
    { id: 'entry.kind', value: 'upgrade' },
    { id: 'entry.rebirthId', value: 'old' },
    { id: 'entry.after.attack', value: '1234' },
    { id: 'entry.afterPurchase', value: '998877665544' },
  ]
  render(form(''))
  expect(screen.getByText(/购买后余额 998877665544/)).toBeTruthy()
  expect(screen.getByText(/购买后攻击力 1234/)).toBeTruthy()
  expect(batch).not.toHaveBeenCalled()
})

it('从历史点入交易时，返回入口与保存后的目的地都是全部历史', async () => {
  current.data.events = [{ id: 'r', type: 'rebirth', time, source: 'manual', sequence: 2 }]
  render(form('edit=r&from=history', 'r'))
  expect(screen.getByRole('link', { name: '返回全部历史' }).getAttribute('href')).toBe(
    '/records#history',
  )
  enter('交易备注', '核对')
  click('保存修改')
  await screen.findByText('/records#history')
})
