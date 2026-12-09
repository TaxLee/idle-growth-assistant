// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from '@testing-library/react'
import { renderWithWorkspace as render } from '../../test/renderWithWorkspace'
import { afterEach, expect, it, vi } from 'vitest'
import { segmentCycles } from '../../domain/cycles'
import { type Observation } from '../../domain/history'
import { parseInstant } from '../../domain/historyTime'
import { HistorySummary } from './HistorySummary'
import { HistoryList } from './HistoryList'
import type { Snapshot } from './recordForm'

afterEach(cleanup)
const zone = 'Asia/Shanghai'
const time = parseInstant('2026-08-24 02:33', zone)
const obs = (id: string, sequence: number, level: string): Observation => ({
  id,
  sequence,
  level,
  time,
  source: 'manual',
})
const history: Snapshot = {
  observations: [
    obs('high', 2, '4517809'),
    obs('one', 4, '1'),
    { ...obs('next', 2, '10'), time: parseInstant('2026-08-25 12:00', zone) },
  ],
  events: [
    { id: 'rebirth', sequence: 3, source: 'manual', type: 'rebirth', time },
    {
      id: 'realm',
      sequence: 0,
      source: 'manual',
      type: 'realm_change',
      time: { precision: 'date', date: '2026-08-24', timeZone: zone },
      realmName: '甲',
    },
  ],
  settings: { timeZone: zone },
  sources: [],
  deletions: [],
  revision: 9,
}

it('精确时刻降序、同刻源顺序升序，日期级事件独立显示；日期、类型和周期筛选可以叠加', () => {
  const grouping = segmentCycles(history.observations, history.events)
  render(<HistoryList history={history} grouping={grouping} onOpen={vi.fn()} />)
  const labels = () =>
    screen.queryAllByRole('article').map((i) => i.getAttribute('aria-label'))
  expect(labels()).toEqual([
    '等级记录 10 级',
    '等级记录 4,517,809 级',
    '转生 转生后 1 级',
    '等级记录 1 级',
    '秘境变化 甲',
  ])
  fireEvent.change(screen.getByLabelText('按日期筛选'), {
    target: { value: '2026-08-24' },
  })
  fireEvent.change(screen.getByLabelText('按周期筛选'), {
    target: { value: grouping.cycles[1].id },
  })
  expect(labels()).toEqual(['转生 转生后 1 级', '等级记录 1 级'])
  fireEvent.change(screen.getByLabelText('按类型筛选'), {
    target: { value: 'level' },
  })
  expect(labels()).toEqual(['等级记录 1 级'])
  fireEvent.change(screen.getByLabelText('按日期筛选'), {
    target: { value: '2026-08-23' },
  })
  expect(screen.getByText('没有符合筛选条件的记录。')).toBeTruthy()
})

it('查看来源、取消删除和进入编辑均保留当前记录，编辑绑定原版本', () => {
  const onOpen = vi.fn()
  const grouping = segmentCycles(history.observations, history.events)
  render(<HistoryList history={history} grouping={grouping} onOpen={onOpen} />)
  const row = within(screen.getByRole('article', { name: '等级记录 1 级' }))
  fireEvent.click(row.getByRole('button', { name: '查看来源' }))
  expect(row.getByText('手动录入')).toBeTruthy()
  fireEvent.click(row.getByRole('button', { name: /^删除$/ }))
  expect(row.getByRole('button', { name: '确认删除' })).toBeTruthy()
  fireEvent.click(row.getByRole('button', { name: '取消删除' }))
  expect(row.queryByRole('group', { name: '删除确认' })).toBeNull()
  fireEvent.click(row.getByRole('button', { name: '编辑' }))
  expect(onOpen).toHaveBeenCalledWith({
    kind: 'level',
    existing: history.observations[1],
    revision: 9,
  })
})

it('12 月 8 日 10:02 截点的上次记录排除未来观测，历史列表仍可编辑未来记录', () => {
  const current = obs('current', 2, '1000'),
    future = obs('future', 2, '9000')
  current.time = parseInstant('2026-12-08 10:00', zone)
  future.time = parseInstant('2027-12-08 10:00', zone)
  const snapshot = { ...history, events: [], observations: [current, future] }
  const grouping = segmentCycles(snapshot.observations, [])
  const asOf = parseInstant('2026-12-08 10:02', zone).timestamp
  render(
    <>
      <div role="region" aria-label="摘要">
        <HistorySummary
          history={snapshot}
          grouping={grouping}
          asOf={asOf}
          onOpen={vi.fn()}
        />
      </div>
      <HistoryList history={snapshot} grouping={grouping} onOpen={vi.fn()} />
    </>,
  )
  const summary = screen.getByRole('region', { name: '摘要' })
  expect(summary.textContent).toContain('1,000')
  expect(summary.textContent).not.toContain('9,000')
  expect(
    within(
      screen.getByRole('article', { name: '等级记录 9,000 级' }),
    ).getByRole('button', { name: '编辑' }),
  ).toBeTruthy()
})
