// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, test, vi } from 'vitest'
import { readFields } from '../../app/drafts'
import { blank, type Journal, type Snapshot } from '../../domain/model'
import { schedule, type PlanRequest, type PlanReply } from '../../domain/planner'
import { validatePlanSource } from '../../domain/planEvidence'
import { HOUR, ZONE } from '../../domain/time'
import { timeline } from '../../domain/timeline'
import Planning from '../planning'

const start = Date.parse('2026-12-08T10:00:00+08:00')
const panel = { exp: '0', attack: '101', crit: '101', bonus: '101', other: '0' }
let asOf = start
const time = (timestamp: number) => ({
  timeZone: ZONE,
  precision: 'second' as const,
  timestamp,
})
function initial() {
  const data = blank()
  data.observations = ['39900', '40000'].map((level, i) => ({
    id: 'obs-' + i,
    sequence: i + 1,
    source: 'manual',
    time: time(start + (i - 1) * HOUR),
    firstKnownAt: start + (i - 1) * HOUR,
    level,
    ...(!i && { observedPanel: panel, observedBalanceRaw: '0' }),
  }))
  data.drafts.plan = JSON.stringify({
    individual: '0',
    common: '102',
    policy: 'stats',
    objective: 'target',
  })
  return data
}
let data = initial()
let revisionOffset = 0
const workerCalls = vi.fn()
class MockWorker {
  onmessage?: (event: { data: PlanReply }) => void
  postMessage(req: PlanRequest) {
    const { line, input } = structuredClone(req)
    workerCalls()
    this.onmessage?.({ data: { result: schedule(line, input) } })
  }
  terminate() {}
}
vi.mock('../../app/context', () => ({
  readFields: (data: Journal, key: string) => readFields(data, key),
  useFields: (key: string) => ({ fields: readFields(data, key) }),
  useApp: () => ({
    slot: '1',
    data,
    snapshot: {
      slot: '1',
      generation: 1,
      revision: data.entries.length + revisionOffset,
      data,
    },
    asOf,
    line: timeline(data, asOf),
    busy: false,
    flash: vi.fn(),
    run: async (_expected: Snapshot, mutate: (draft: Journal) => void) => {
      const next = structuredClone(data)
      mutate(next)
      data = next
    },
  }),
}))
afterEach(() => {
  cleanup()
  workerCalls.mockClear()
  data = initial()
  revisionOffset = 0
  asOf = start
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
const page = () => (
  <MemoryRouter>
    <Planning view="schedule" />
  </MemoryRouter>
)

test('在已记面板和余额上选定可执行日程，冻结后复测只关联这一份', async () => {
  vi.stubGlobal('Worker', MockWorker)
  vi.spyOn(Date, 'now').mockImplementation(() => asOf)
  const view = render(page())
  fireEvent.click(await screen.findByText('保存并跟进日程'))
  asOf = start + 15000
  fireEvent.click(screen.getByText('冻结这条日程'))
  await waitFor(() => expect(data.entries).toHaveLength(1))
  expect(data.entries[0].kind).toBe('plan')
  expect(() => validatePlanSource(data.entries[0], data)).not.toThrow()
  view.rerender(page())
  await screen.findByText(/^搜索完成/)
  expect(screen.queryByText('冻结这条日程')).toBeNull()
  expect(screen.getByRole('link', { name: '记录当前等级' }).getAttribute('href')).toContain(
    'view=schedule',
  )
  expect(screen.getByText(/^最近一次跟进/)).toBeTruthy()
  expect(data.observations).toHaveLength(2)
  expect(workerCalls).toHaveBeenCalledTimes(1)
  // Keep the same occurrence time and cutoff. A changed measurement still
  // needs a new search, unlike an appended frozen report.
  data = structuredClone(data)
  data.observations[1].level = '41234'
  revisionOffset++
  view.rerender(page())
  await waitFor(() => expect(workerCalls).toHaveBeenCalledTimes(2))
})

test('有待补记录时，跟进入口始终排在异步日程比较之前', async () => {
  vi.stubGlobal('Worker', MockWorker)
  vi.spyOn(Date, 'now').mockImplementation(() => asOf)
  const first = render(page())
  fireEvent.click(await screen.findByText('保存并跟进日程'))
  fireEvent.click(screen.getByText('冻结这条日程'))
  await waitFor(() => expect(data.entries).toHaveLength(1))
  first.unmount()
  asOf += 60_000
  render(page())
  const action = screen.getByRole('link', { name: '补记实际转生' })
  const report = screen.getByRole('region', { name: '日程比较' })
  const precedesReport = () =>
    action.compareDocumentPosition(report) & Node.DOCUMENT_POSITION_FOLLOWING
  expect(precedesReport()).toBeTruthy()
  await screen.findByText(/^搜索完成/)
  expect(screen.getByRole('link', { name: '补记实际转生' })).toBe(action)
  expect(precedesReport()).toBeTruthy()
})

test('仅计算器提供的面板只能试算，不能冻结为实测日程', async () => {
  vi.stubGlobal('Worker', MockWorker)
  const draft = Object.fromEntries(
    Object.entries(panel).map(([key, value]) => ['current.' + key, value]),
  )
  data.drafts.calculator = JSON.stringify(draft)
  delete data.observations[0].observedPanel
  render(page())
  await screen.findByText(/^搜索完成/)
  expect(screen.queryByText('保存并跟进日程')).toBeNull()
  expect(screen.getByText('补记面板和余额')).toBeTruthy()
  expect(data.entries).toEqual([])
})
test('开始查阅的日程不会因为查看时钟前进 30 秒被折叠或重算', async () => {
  vi.stubGlobal('Worker', MockWorker)
  const view = render(page())
  const compare = await screen.findByText('比较候选与并列日程')
  fireEvent.click(compare)
  expect(compare.parentElement?.hasAttribute('open')).toBe(true)
  asOf += 30000
  view.rerender(page())
  await screen.findByText(/^搜索完成/)
  expect(workerCalls).toHaveBeenCalledTimes(1)
  expect(screen.getByText('比较候选与并列日程').parentElement?.hasAttribute('open')).toBe(true)
  expect(screen.getByRole('link', { name: '记录当前等级' })).toBeTruthy()
})

test('日程分列实际首转与购齐，避免把开始时刻说成购齐时刻', async () => {
  vi.stubGlobal('Worker', MockWorker)
  data.drafts.plan = JSON.stringify({
    ...JSON.parse(data.drafts.plan),
    overhead: '15',
    limited: '1',
    windowStart: '21:15',
    windowEnd: '08:30',
  })
  render(page())
  await screen.findByText(/^搜索完成/)
  const report = screen.getByRole('region', { name: '日程比较' })
  expect(report.textContent).toContain('首次转生 2026-12-08 21:15')
  expect(report.textContent).toContain('2026-12-08 21:30 购齐所选目标')
  expect(report.textContent).not.toContain('开始转生并购齐')
})

test('结算未知先说明计算范围，不建议误调期限', async () => {
  vi.stubGlobal('Worker', MockWorker)
  data.drafts.plan = JSON.stringify({ ...JSON.parse(data.drafts.plan), payout: 'unknown' })
  render(page())
  await screen.findByText(/^搜索完成/)
  const report = screen.getByRole('region', { name: '日程比较' })
  expect(report.textContent).toContain('余额购买')
  expect(report.textContent).not.toContain('可延长期限')
})
