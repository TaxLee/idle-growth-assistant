// @vitest-environment jsdom
import { cleanup, render, screen, fireEvent, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { MemoryRouter } from 'react-router'
import { blank } from '../../domain/model'
import { timeline } from '../../domain/timeline'
import { HOUR } from '../../domain/time'
import { GrowthReport } from './GrowthReport'
import { AuthorMilestones, MilestoneChart } from './Milestones'
import { GrowthReview } from './GrowthReview'

const data = blank()
vi.mock('../../app/context', () => ({
  useApp: () => ({ data, line: timeline(data, 80 * HOUR), slot: '1' }),
}))
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function setRows(...levels: number[]) {
  data.observations = levels.map((level, i) => ({
    level: String(level),
    time: { timestamp: (i * HOUR) / 2, precision: 'minute', timeZone: 'UTC' },
    source: 'manual',
    sequence: i,
    id: 'r' + i,
  }))
}
test('单笔与补记只读取该段实测，目标变化后重新显示差距', () => {
  setRows(10)
  const view = render(
    <MemoryRouter>
      <GrowthReport compact goal="100" />
    </MemoryRouter>,
  )
  const card = screen.getByRole('region', { name: '最近实测变化' })
  expect(card.textContent).toContain('本轮第一笔')
  expect(card.textContent).toContain('距目标还差 90 级')
  expect(screen.queryByRole('button', { name: /纪念图/ })).toBeNull()
  setRows(10, 12, 40)
  view.rerender(
    <MemoryRouter>
      <GrowthReport compact goal="1,000 级" recordId="r1" />
    </MemoryRouter>,
  )
  expect(card.textContent).toContain('距目标还差 988 级')
  expect(card.textContent).toContain('新增理论神力 +728')
  expect(within(card).getByText('1,000 → 1,728').closest('details')).toBeNull()
  expect(card.textContent).toContain('1,456')
  expect(screen.getByRole('button', { name: '生成挂机战报纪念图' })).toBeTruthy()
})
test('足迹保留下降记录，暂停当轮比较并可定位核对', () => {
  setRows(1, 1100000, 1, 1300000, 1, 1400000, 12)
  render(
    <MemoryRouter>
      <GrowthReport />
      <MilestoneChart line={timeline(data, 80 * HOUR)} />
    </MemoryRouter>,
  )
  const card = screen.getByRole('region', { name: '本轮成长' })
  expect(
    within(card).getByRole('link', { name: '核对等级下降' }).getAttribute('href'),
  ).toContain('decline=r6')
  const graph = screen.getByRole('region', { name: '我的成长足迹' })
  expect(graph.textContent).toContain('待核对')
  expect(
    within(graph).getByRole('link', { name: '核对第 3 轮下降' }).getAttribute('href'),
  ).toContain('decline=r6')
  expect(graph.textContent).not.toContain('少用了')
  expect(graph.textContent).toContain('个人最佳 · 第 2 轮')
  fireEvent.change(within(graph).getByLabelText('切换里程碑'), {
    target: { value: '10000000' },
  })
  expect(graph.textContent).toContain('还没有符合的记录')
})
test('同刻补记回执只指向该笔之前的下降，核对链接指向原档位', () => {
  setRows(10, 7, 6)
  data.observations[2].time.timestamp = data.observations[1].time.timestamp
  render(
    <MemoryRouter>
      <GrowthReport recordId="r1" goal="20" />
    </MemoryRouter>,
  )
  const card = screen.getByRole('region', { name: '本轮成长' })
  expect(card.textContent).toContain('10 级 → 7 级')
  expect(card.textContent).not.toContain('距目标还差')
  expect(within(card).getByRole('link', { name: '核对等级下降' }).getAttribute('href')).toBe(
    '/records?from=overview&decline=r1&slot=1',
  )
})
test('有转生起点时可提前选择足迹，默认优先最近两轮都达到的最高门槛', () => {
  setRows(1, 20)
  const view = () =>
    render(
      <MemoryRouter>
        <MilestoneChart line={timeline(data, 80 * HOUR)} />
      </MemoryRouter>,
    )
  view()
  const selected = () => (screen.getByLabelText('切换里程碑') as HTMLSelectElement).value
  expect(selected()).toBe('1000')
  expect(screen.getByText(/还没有符合的记录/)).toBeTruthy()
  cleanup()
  setRows(1, 1000000, 1, 1000000, 5000000)
  view()
  expect(selected()).toBe('1000000')
  expect(screen.getByText(/用时相同/)).toBeTruthy()
})
test('成绩单保留轮次，档案最佳记录只链接本档', () => {
  setRows(1, 1500000, 1, 1600000, 1, 10)
  render(
    <MemoryRouter>
      <GrowthReview />
    </MemoryRouter>,
  )
  const select = screen.getByLabelText('回顾已结束轮次')
  expect(screen.getByRole('region', { name: '转生成绩单' }).textContent).toContain('160 万级')
  fireEvent.change(select, { target: { value: 'r0' } })
  fireEvent.click(screen.getByRole('button', { name: '长期成长档案' }))
  const archive = screen.getByRole('region', { name: '长期成长档案' })
  expect(
    within(archive)
      .getByRole('link', { name: '查看百万级最佳实测，第 1 轮' })
      .getAttribute('href'),
  ).toBe('/records?record=r1&slot=1#history')
  fireEvent.click(screen.getByRole('button', { name: '转生成绩单' }))
  expect(screen.getByRole('region', { name: '转生成绩单' }).textContent).toContain('150 万级')
})

test('两千个转生起点不会在同一选择框塞入全部选项，回顾切换保留依据', () => {
  setRows(...Array.from({ length: 2001 }, () => 1))
  data.observations.forEach((o, i) => {
    o.time.timestamp = i * 60_000
  })
  render(
    <MemoryRouter>
      <GrowthReview />
    </MemoryRouter>,
  )
  const target = screen.getByLabelText('回顾已结束轮次')
  expect(target.querySelectorAll('option').length).toBeLessThanOrEqual(100)
  fireEvent.change(screen.getByLabelText('回顾轮次范围'), { target: { value: '0' } })
  fireEvent.change(screen.getByLabelText('回顾已结束轮次'), { target: { value: 'r2' } })
  fireEvent.click(screen.getByText('查看成绩依据'))
  fireEvent.click(screen.getByRole('button', { name: '长期成长档案' }))
  fireEvent.click(screen.getByRole('button', { name: '展开全部轮次' }))
  expect(screen.getAllByRole('listitem')).toHaveLength(50)
  fireEvent.click(screen.getByRole('button', { name: '转生成绩单' }))
  expect(screen.getByText('查看成绩依据').parentElement?.hasAttribute('open')).toBe(true)
  expect(screen.getByRole('region', { name: '转生成绩单' }).textContent).toContain('第 3 轮')
})

test('只在展开时读入作者样本，切换阈值不写个人记录', async () => {
  setRows(1, 10)
  render(
    <MemoryRouter>
      <AuthorMilestones />
    </MemoryRouter>,
  )
  expect(screen.queryByLabelText('切换里程碑')).toBeNull()
  expect(screen.getByText(/第 17 轮升到千万级比第 15 轮少用了 90.1 小时/)).toBeTruthy()
  fireEvent.click(screen.getByText('查看作者实测示例'))
  const select = await screen.findByLabelText('切换里程碑')
  expect(screen.getByText('第 17 轮比第 15 轮少用了 90.1 小时')).toBeTruthy()
  fireEvent.change(select, { target: { value: '5000000' } })
  expect(screen.getByText('10 小时')).toBeTruthy()
  expect(screen.getAllByText(/段内拟合 · 从/)).toHaveLength(3)
  expect(data.observations.map((o) => o.level)).toEqual(['1', '10'])
})

test('极早等级拟合均不足一秒时，不用舍入后的毫秒断言同速或选出个人最佳', () => {
  setRows(1, 5000000, 1, 9000000, 1, 13000000)
  render(
    <MemoryRouter>
      <MilestoneChart line={timeline(data, 80 * HOUR)} />
    </MemoryRouter>,
  )
  fireEvent.change(screen.getByLabelText('切换里程碑'), { target: { value: '1000' } })
  expect(screen.getAllByText('不足 1 秒')).toHaveLength(3)
  expect(screen.queryByText(/个人最佳|用时相同/)).toBeNull()
  expect(screen.getByText(/不足 1 秒，暂不比较/)).toBeTruthy()
})
test('仅实测轮不挤压可比较轮的柱宽，拟合依据显示左端时刻', () => {
  setRows(1, 2000000, 1, 500000, 2000000, 1, 900000, 1050000)
  data.observations[7].time.timestamp = 15 * HOUR
  render(
    <MemoryRouter>
      <MilestoneChart line={timeline(data, 80 * HOUR)} zone="UTC" />
    </MemoryRouter>,
  )
  const bars = screen.getAllByRole('listitem')
  expect(bars[2].textContent).toContain('仅实测')
  expect(bars[1].querySelector('i')?.style.width).toBe('100%')
  expect(screen.getByText(/段内拟合.*01:30.*500,000/)).toBeTruthy()
})
