// @vitest-environment jsdom
import { createHash } from 'node:crypto'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import history from '../../../fixtures/level_history_2026.txt?raw'
import { blank, type Snapshot } from '../../domain/model'
import { parseText } from '../../domain/text'
import { confirmedRealm } from '../../domain/timeline'
import { freeze, replay, report } from '../../domain/validation'
import type {
  ValidationReport,
  ValidationRequest,
  ValidationResponse,
} from '../../domain/validation/types'
import { download } from '../../app/files'
import { ValidationPanel } from './Panel'

const t = Date.parse('2026-12-11T02:00:00+08:00')
const hour = 3_600_000
let snapshot: Snapshot
const asOf = t + 24 * hour
vi.mock('../../app/files', () => ({ download: vi.fn(), problem: (e: Error) => e.message }))

class LocalWorker {
  static jobs: LocalWorker[] = []
  terminate = vi.fn()
  input!: ValidationRequest
  onmessage!: (event: { data: ValidationResponse }) => void
  constructor() {
    LocalWorker.jobs.push(this)
  }
  postMessage(input: ValidationRequest) {
    this.input = input
  }
  finish() {
    const { history, asOf, mode, entries } = this.input
    const runs = mode === 'saved' ? entries : replay(history, asOf)
    const result = report(history, asOf, runs, mode)
    act(() => this.onmessage({ data: { report: result } }))
  }
}
function latest() {
  return LocalWorker.jobs.at(-1)!
}
function record(at: number, level: string, goal?: string) {
  const { data } = snapshot
  data.observations.push({
    id: 'private-' + at,
    playerId: '008',
    note: '名字',
    level,
    sequence: 1,
    source: 'manual',
    firstKnownAt: at,
    time: { timestamp: at, timeZone: 'Asia/Shanghai', precision: 'second' },
  })
  const entry = freeze(data, at, goal, data.entries)
  if (!entry) throw Error('起点无效')
  data.entries.push(entry)
}
function open() {
  fireEvent.click(screen.getByText('预测验证'))
  return within(screen.getByRole('region', { name: '本档预测验证' }))
}
async function exported(index: number) {
  await waitFor(() => expect(download).toHaveBeenCalledTimes(index + 1))
  const [file, contents] = vi.mocked(download).mock.calls[index]
  if (typeof contents === 'string') throw new Error('应按块导出验证报告')
  return { file, contents }
}
beforeEach(() => {
  snapshot = { slot: '1', revision: 1, generation: 1, data: blank() }
  vi.stubGlobal('Worker', LocalWorker)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  LocalWorker.jobs = []
})

it('按需读取并响应已提交的数据，登记备份和草稿不会重算，收起即释放', () => {
  const view = render(<ValidationPanel snapshot={snapshot} asOf={asOf} />)
  expect(LocalWorker.jobs).toHaveLength(0)
  const panel = open()
  const job = latest()
  expect(panel.getByRole('status')).toBeTruthy()
  snapshot = {
    ...snapshot,
    backedUpAt: t,
    data: { ...snapshot.data, drafts: { forecast: '{}' } },
  }
  view.rerender(<ValidationPanel snapshot={snapshot} asOf={asOf} />)
  expect(LocalWorker.jobs).toEqual([job])
  snapshot = { ...snapshot, revision: 2 }
  view.rerender(<ValidationPanel snapshot={snapshot} asOf={asOf} />)
  expect(job.terminate).toHaveBeenCalledOnce()
  job.finish()
  expect(panel.getByRole('status')).toBeTruthy()
  latest().finish()
  expect(panel.getByText(/本档还没有提前保存/)).toBeTruthy()
  fireEvent.change(panel.getByLabelText('验证方式'), { target: { value: '1' } })
  expect(latest().input.mode).toBe('replay')
  fireEvent.click(screen.getByText('预测验证'))
  expect(latest().terminate).toHaveBeenCalledOnce()
  expect(screen.queryByRole('region', { name: '本档预测验证' })).toBeNull()
})

it('线程报错后保留独立重试，新档不会显示上一档报告', () => {
  const view = render(<ValidationPanel snapshot={snapshot} asOf={asOf} />)
  const panel = open()
  act(() => latest().onmessage({ data: { error: '资料无法读取' } }))
  snapshot = { ...snapshot, revision: 2 }
  view.rerender(<ValidationPanel snapshot={snapshot} asOf={asOf} />)
  expect(panel.getByRole('alert').textContent).toMatch(/无法读取或核对/)
  expect(LocalWorker.jobs).toHaveLength(1)
  fireEvent.click(panel.getByRole('button', { name: '重试验证' }))
  latest().finish()
  expect(panel.getByText(/本档还没有提前保存/)).toBeTruthy()
  snapshot = { ...snapshot, slot: '2' }
  view.rerender(<ValidationPanel snapshot={snapshot} asOf={asOf} />)
  expect(screen.queryByText(/本档还没有提前保存/)).toBeNull()
})

it('冻结目标保留原值，可比较共同样本、逐轮、起点权重和导出当前筛选', async () => {
  record(t, '4200000')
  record(t + 6 * hour, '5730000', '8000000')
  record(t + 18 * hour, '8200000', '12000000')
  record(t + 20 * hour, '1')
  render(<ValidationPanel snapshot={snapshot} asOf={asOf} />)
  const panel = open()
  latest().finish()
  expect(panel.getByText('2 个起点 · 2 个目标')).toBeTruthy()
  expect(panel.getByRole('row', { name: /^M1 / }).textContent).toContain('1/2')
  fireEvent.click(panel.getByText('逐起点权重变化'))
  fireEvent.click(panel.getByRole('button', { name: '上一个起点' }))
  expect(panel.getByText(/M3 100\.0%/)).toBeTruthy()
  expect(panel.getByText(/8,000,000 级/)).toBeTruthy()
  fireEvent.click(panel.getByText('同起点对比'))
  expect(panel.getByText(/五种模型共同可评/)).toBeTruthy()
  fireEvent.click(panel.getByRole('button', { name: '导出 JSON 报告' }))
  const { file, contents } = await exported(0)
  const json = await contents.text()
  fireEvent.click(panel.getByRole('button', { name: '导出 CSV 报告' }))
  const csv = await (await exported(1)).contents.text()
  expect(file).toContain('预测验证')
  expect(json).not.toMatch(/private-|名字/)
  const output: ValidationReport = JSON.parse(json)
  expect(output.origins.map((o) => o.level)).toEqual(['5730000', '8200000'])
  expect(output.summary.all[1]).toMatchObject({ count: 1, total: 2 })
  expect(csv.trim().split('\n')).toHaveLength(11)
  fireEvent.change(panel.getByLabelText('验证方式'), { target: { value: '1' } })
  latest().finish()
  expect(panel.getByText('4 个起点 · 12 个目标')).toBeTruthy()
  fireEvent.change(panel.getByLabelText('实测轮次'), { target: { value: '1' } })
  fireEvent.change(panel.getByLabelText('验证目标'), { target: { value: '2' } })
  expect(panel.getByText('3 个起点 · 3 个目标')).toBeTruthy()
  expect(LocalWorker.jobs).toHaveLength(2)
})

it('切换到没有玩家目标的轮次后撤下旧报告和导出入口，下载失败仍能重试', async () => {
  record(t, '3000000', '4000000')
  record(t + hour, '1')
  render(<ValidationPanel snapshot={snapshot} asOf={asOf} />)
  const panel = open()
  latest().finish()
  const selectRound = panel.getByLabelText('实测轮次')
  fireEvent.change(selectRound, { target: { value: '2' } })
  expect(panel.getByRole('status').textContent).toContain('请切换目标或轮次')
  expect(panel.queryByRole('button', { name: '导出 JSON 报告' })).toBeNull()
  fireEvent.change(selectRound, { target: { value: '1' } })
  const button = panel.getByRole('button', { name: '导出 JSON 报告' })
  vi.mocked(download).mockImplementationOnce(() => {
    throw new Error('浏览器阻止下载')
  })
  fireEvent.click(button)
  expect((await panel.findByRole('alert')).textContent).toContain('浏览器阻止下载')
  fireEvent.click(button)
  expect(panel.queryByRole('alert')).toBeNull()
  await exported(1)
})

it('逐轮分页和起点跳转均按当前筛选总数处理，键盘输错可原地改正', () => {
  for (let i = 0; i < 12; i++) record(t + i * hour, '1')
  const view = render(<ValidationPanel snapshot={snapshot} asOf={asOf} />)
  const panel = open()
  latest().finish()
  fireEvent.click(panel.getByText('逐轮误差'))
  const rows = within(panel.getByRole('table', { name: '分轮达标时间误差' }))
  expect(rows.getAllByRole('row')).toHaveLength(11)
  fireEvent.click(panel.getByRole('button', { name: '下一页' }))
  expect(rows.getAllByRole('row')).toHaveLength(3)
  fireEvent.click(panel.getByText('逐起点权重变化'))
  const jump = panel.getByLabelText('跳至起点')
  fireEvent.change(jump, { target: { value: '24' } })
  fireEvent.keyDown(jump, { key: 'Enter' })
  expect(panel.getByRole('alert').textContent).toContain('1 到 12')
  fireEvent.change(jump, { target: { value: '2' } })
  fireEvent.keyDown(jump, { key: 'Enter' })
  expect(panel.getByText('第 2 轮 · 1 级')).toBeTruthy()
  expect(panel.queryByRole('alert')).toBeNull()
  view.rerender(<ValidationPanel snapshot={snapshot} asOf={asOf + hour} />)
  expect(LocalWorker.jobs).toHaveLength(1)
  fireEvent.click(panel.getByRole('button', { name: '重新核对' }))
  expect(latest().input.asOf).toBe(asOf + hour)
})

it('等级核对与配对权重展示实测依据，调整核对模型和时刻不触发回放', () => {
  record(t, '1200000')
  record(t + hour, '1800000')
  record(t + 4 * hour, '2400000')
  render(<ValidationPanel snapshot={snapshot} asOf={asOf} />)
  const panel = open()
  latest().finish()
  fireEvent.click(panel.getByText('评分依据与等级核对'))
  fireEvent.change(panel.getByLabelText('核对模型'), { target: { value: '0' } })
  expect(panel.getByText(/可评分比例/).textContent).toContain('9 个目标')
  fireEvent.click(panel.getByText('逐起点权重变化'))
  fireEvent.click(panel.getByText('估速与权重依据'))
  expect(panel.getByText(/区间实测用时 180.00 分钟/)).toBeTruthy()
  fireEvent.click(panel.getByText('本起点的等级核对'))
  fireEvent.change(panel.getByLabelText('核对时刻'), { target: { value: '2' } })
  expect(panel.getByText(/2026-12-11 18:00:00 · 等待后续实测/)).toBeTruthy()
  expect(LocalWorker.jobs).toHaveLength(1)
})

it('真实历史回放按全部目标报告出值与可评，切换单轮后核对导出只含该轮', async () => {
  const { rows } = await parseText(history, 'txt', 'Asia/Shanghai')
  snapshot.data.observations = rows
  snapshot.data.events = [confirmedRealm()]
  render(<ValidationPanel snapshot={snapshot} asOf={Date.parse('2026-12-10T10:22:00+08:00')} />)
  const panel = open()
  fireEvent.change(panel.getByLabelText('验证方式'), { target: { value: '1' } })
  latest().finish()
  expect(panel.getByText('341 个起点 · 1023 个目标')).toBeTruthy()
  const baseline = within(panel.getByRole('row', { name: /^M1 / }))
  expect(baseline.getAllByRole('cell').map((c) => c.textContent)).toEqual([
    '1005/1023',
    '473/1023',
    '627.12',
  ])
  expect(panel.getByText(/M1 有 0 个实测命中，473 个神力插值/)).toBeTruthy()
  fireEvent.click(panel.getByRole('button', { name: '导出 CSV 报告' }))
  const { contents } = await exported(0)
  expect(contents.type).toBe('text/csv;charset=utf-8')
  const csv = new Uint8Array(await contents.arrayBuffer())
  expect(createHash('sha256').update(csv).digest('hex')).toBe(
    '72fc23020bb56ab3360a28a194a6785845fd3288bef347155308ef5331ab68c2',
  )
  fireEvent.change(panel.getByLabelText('实测轮次'), { target: { value: '17' } })
  fireEvent.click(panel.getByRole('button', { name: '导出 JSON 报告' }))
  const selected: ValidationReport = JSON.parse(await (await exported(1)).contents.text())
  expect(selected.summary.byRound.map((r) => r.round)).toEqual([17])
  expect(selected.origins.at(-1)?.level).toEqual('14281142')
}, 30000)
