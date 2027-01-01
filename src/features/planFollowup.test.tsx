// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { MemoryRouter, useLocation } from 'react-router'
import { blank, type Journal, type Snapshot } from '../domain/model'
import type { Candidate, ScheduleInput, SearchResult } from '../domain/planner'
import { DAY, ZONE } from '../domain/time'
import { timeline } from '../domain/timeline'
import { budget } from '../domain/workbook'
import { PlanFollowup } from './planFollowup'

const at = Date.UTC(2026, 10, 1)
const zone = ZONE
let expected: Snapshot
let time: number
const panel = { attack: '0', crit: '0', bonus: '0', exp: '0', other: '0' }
const targets = { ...panel, attack: '1', crit: '1', bonus: '1' }
const input: ScheduleInput = {
  zone,
  scope: ['attack', 'crit', 'bonus'],
  panel,
  targets,
  balance: '0',
  mode: 'target',
  days: 7,
}
const amount = budget(panel, targets).cost
const balance = String(10n ** 18n - amount)
function candidate(offset: number): Candidate {
  return {
    title: offset ? '先等一天' : '现在转',
    panel: targets,
    balance,
    hitAt: at + offset,
    offsets: [offset],
    steps: [
      {
        kind: 'reset',
        at: at + offset,
        end: at + offset,
        activeMs: offset,
        level: '1000000',
        spent: String(amount),
        balance,
        payout: String(10n ** 18n),
        panel: targets,
        evidence: ['me'],
      },
    ],
  }
}
const result: SearchResult = {
  origin: at,
  deadline: at + 7 * DAY,
  scored: 2,
  evaluated: 2,
  exhaustive: false,
  warnings: [],
  ties: 1,
  best: candidate(0),
  alternatives: [candidate(DAY)],
  offsets: [[0], [DAY]],
}
const run = vi.fn(async (prior: Snapshot, mutate: (draft: Journal) => void) => {
  if (prior.revision !== expected.revision) throw Error('本档记录已更新')
  const draft = structuredClone(prior.data)
  mutate(draft)
  expected = { ...expected, revision: 1, data: draft }
  return expected
})
vi.mock('../app/context', () => ({
  useApp: () => ({
    snapshot: expected,
    data: expected.data,
    slot: '1',
    asOf: time,
    line: timeline(expected.data, time),
    busy: false,
    flash: vi.fn(),
    run,
    flush: async () => expected,
  }),
}))
vi.mock('../domain/planner', () => ({ replay: () => [] }))
function LocationProbe() {
  const { pathname, search, hash } = useLocation()
  return <output>{pathname + search + hash}</output>
}

function page(snapshot = expected) {
  return (
    <MemoryRouter>
      <LocationProbe />
      <PlanFollowup expected={snapshot} result={result} input={input} />
    </MemoryRouter>
  )
}
beforeEach(() => {
  time = at
  const data = blank()
  data.observations = [
    {
      id: 'me',
      source: 'manual',
      sequence: 1,
      firstKnownAt: at,
      level: '1000000',
      time: { timestamp: at, precision: 'second', timeZone: zone },
      observedBalanceRaw: '0',
      observedPanel: panel,
    },
  ]
  expected = { data, slot: '1', revision: 0, generation: 1 }
  vi.spyOn(Date, 'now').mockImplementation(() => time)
})
afterEach(() => {
  cleanup()
  run.mockClear()
  vi.restoreAllMocks()
})

test('选定另一候选，存档后显示冻结结果和可原路返回的实际转生入口', async () => {
  const view = render(page())
  fireEvent.click(screen.getByText('保存并跟进日程'))
  const options = screen.getByRole('combobox', { name: '准备执行的日程' })
  fireEvent.change(options, { target: { value: '1' } })
  expect(expected.data.entries).toEqual([])
  time = at + 15000
  fireEvent.click(screen.getByRole('button', { name: '冻结这条日程' }))
  await waitFor(() => expect(expected.data.entries).toHaveLength(1))
  view.rerender(page())
  expect(screen.getByText(/最近一次跟进/)).toBeTruthy()
  expect(screen.queryByText('冻结这条日程')).toBeNull()
  fireEvent.click(screen.getByText(/查看冻结日程与随访误差/))
  expect(screen.getByText(/已选.*先等一天.*最快购齐/)).toBeTruthy()
  expect(screen.getByRole('link', { name: '补记实际转生' }).getAttribute('href')).toBe(
    '/records?from=forecast&view=schedule&transaction=rebirth#ledger',
  )
  expect(run).toHaveBeenCalledTimes(1)
})

test('旧预览与改动后的存档冲突，保留选择并报告失败', async () => {
  const prior = expected
  render(page(prior))
  fireEvent.click(screen.getByText('保存并跟进日程'))
  expected = { ...expected, revision: 2 }
  fireEvent.click(screen.getByRole('button', { name: '冻结这条日程' }))
  expect((await screen.findByRole('alert')).textContent).toMatch(/更新|改变/)
  expect(expected.data.entries).toEqual([])
})

test('过期日程仅供回看，缺少已存余额时可回原计划补记', () => {
  time = at + DAY * 2
  const view = render(page())
  expect(screen.queryByText('冻结这条日程')).toBeNull()
  time = at
  view.rerender(
    <MemoryRouter>
      <PlanFollowup
        result={result}
        input={{ ...input, balance: undefined }}
        expected={expected}
      />
    </MemoryRouter>,
  )
  expect(screen.getByRole('link', { name: '补记面板和余额' }).getAttribute('href')).toBe(
    '/records?from=forecast&view=schedule',
  )
})

test('核对窗口内用点击时刻记录刚发生的转生，按整秒带回当前档，未确认前不写交易', async () => {
  const view = render(page())
  fireEvent.click(screen.getByText('保存并跟进日程'))
  fireEvent.click(screen.getByRole('button', { name: '冻结这条日程' }))
  await waitFor(() => expect(expected.data.entries).toHaveLength(1))
  time = at + 5_000
  view.rerender(page())
  time = at + 12_345
  fireEvent.click(screen.getByRole('button', { name: '用此刻记录刚发生的转生' }))
  expect(
    screen.getByText(
      '/records?from=forecast&view=schedule&transaction=rebirth&at=' +
        (at + 12_000) +
        '&slot=1#ledger',
    ),
  ).toBeTruthy()
  expect(expected.data.events).toHaveLength(0)
  time = at + 6 * 60_000
  view.rerender(page())
  expect(screen.queryByRole('button', { name: '用此刻记录刚发生的转生' })).toBeNull()
  expect(screen.getByRole('link', { name: '补记实际转生' })).toBeTruthy()
})
