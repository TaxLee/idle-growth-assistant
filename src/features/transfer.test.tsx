// @vitest-environment jsdom
import { webcrypto } from 'node:crypto'
import { useState } from 'react'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import history from '../../fixtures/level_history_2026.txt?raw'
import { apply, type Command } from '../domain/actions'
import { blank, type Observation, type Snapshot } from '../domain/model'
import { parseInstant } from '../domain/time'
import { download } from '../app/files'
import TextTransfer, { ExportButtons } from './transfer'

const asOf = Date.parse('2026-12-29T17:00:00+08:00')
let current: Snapshot
const save = vi.fn(async (cmd: Command, expected?: Snapshot) => {
  expect(expected).toBe(current)
  const data = structuredClone(current.data)
  const result = apply(data, cmd, asOf)
  current = { ...current, data, revision: current.revision + 1 }
  return result
})
vi.mock('../app/context', () => ({
  useFields: () => {
    const [fields, replace] = useState<Record<string, string>>({})
    return {
      fields,
      replace,
      patch: (patch: Record<string, string>) => replace({ ...fields, ...patch }),
    }
  },
  useApp: () => ({
    data: current.data,
    snapshot: current,
    slot: current.slot,
    asOf,
    busy: false,
    save,
  }),
}))
vi.mock('../app/files', async (original) => ({
  ...(await original<typeof import('../app/files')>()),
  download: vi.fn(),
}))

beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto)
  current = { revision: 1, generation: 1, slot: '1', data: blank() }
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

const form = () => (
  <MemoryRouter>
    <TextTransfer />
  </MemoryRouter>
)
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name })
const field = (name: string, value: string) =>
  fireEvent.change(screen.getByLabelText(name), { target: { value } })
const choose = (file: File) =>
  fireEvent.change(screen.getByLabelText('选择历史文件'), { target: { files: [file] } })
const check = async () => {
  fireEvent.click(button('预览导入'))
  return within(await screen.findByRole('region', { name: '导入预览' }))
}
const confirm = async () => {
  fireEvent.click(button('确认导入'))
  await screen.findByText(/导入完成/)
}
const at = parseInstant('2026-10-19 12:00')
const existing: Observation = {
  id: 'local',
  time: at,
  sequence: 2,
  source: 'manual',
  level: '100',
}

it('整份历史只在确认时写入一次，保留同刻记录，不自动添加个人秘境说明', async () => {
  render(form())
  field('历史文本', history)
  const details = await check()
  expect(details.getByText(/可导入 341 条等级记录/)).toBeTruthy()
  expect(details.getByText(/同刻/)).toBeTruthy()
  expect(save).not.toHaveBeenCalled()
  expect(button('确认导入').disabled).toBe(true)
  expect(details.getByText(/等级下降/)).toBeTruthy()
  fireEvent.click(screen.getByLabelText('已核对提醒，仍要导入'))
  await confirm()
  expect(current.data.sources[0].rawText).toBe(history)
  expect(
    current.data.observations
      .filter((r) => r.time.timestamp === parseInstant('2026-08-24 02:33').timestamp)
      .map((r) => r.level)
      .at(-1),
  ).toBe('1')
  expect(current.data.events).toEqual([])
  await check()
  expect(screen.getByText(/本地已有 341 条/)).toBeTruthy()
  expect(screen.getByText('无需重复导入。')).toBeTruthy()
  expect(screen.queryByRole('button', { name: '确认导入' })).toBeNull()
  expect(save).toHaveBeenCalledTimes(1)
})

it('文件保留 BOM、换行、坏行和行号，取消或改动重置有效行授权', async () => {
  render(form())
  const original = '\uFEFFdate,time,level,note\r\n2026-10-19,12:00,12,第一条\r\n错行'
  const file = new File([], '笔记.CSV')
  file.arrayBuffer = async () => new TextEncoder().encode(original).buffer
  choose(file)
  await screen.findByText('笔记.CSV')
  expect(screen.getByLabelText<HTMLSelectElement>('格式').value).toBe('csv')
  const first = await check()
  expect(first.getByText(/第 3 行/)).toBeTruthy()
  expect(first.getByText('错行')).toBeTruthy()
  expect(button('确认导入').disabled).toBe(true)
  fireEvent.click(screen.getByLabelText('只导入有效行'))
  expect(button('确认导入').disabled).toBe(false)
  fireEvent.click(button('返回修改'))
  expect(save).not.toHaveBeenCalled()
  await check()
  expect(button('确认导入').disabled).toBe(true)
  fireEvent.click(screen.getByLabelText('只导入有效行'))
  await confirm()
  expect(current.data.sources[0]).toMatchObject({ rawText: original, fileName: file.name })
  expect(current.data.observations).toMatchObject([
    { sourceLine: 2, level: '12', note: '第一条' },
  ])
  field('历史文本', original + '\n更多文字')
  expect(screen.queryByText(file.name)).toBeNull()
})

it('新的手填使迟到文件失效，预览失败不覆盖输入', async () => {
  render(form())
  let finish!: (value: ArrayBuffer) => void
  const delayed = new Promise<ArrayBuffer>((resolve) => {
    finish = resolve
  })
  const file = new File([], '过时.csv')
  file.arrayBuffer = () => delayed
  choose(file)
  const pasted = '2026.12.09\n12:00 13'
  field('历史文本', pasted)
  await act(async () => finish(new TextEncoder().encode('内容').buffer))
  expect(screen.getByLabelText<HTMLTextAreaElement>('历史文本').value).toBe(pasted)
  expect(screen.queryByText(file.name)).toBeNull()
  field('历史时区', 'Invalid/Zone')
  fireEvent.click(button('预览导入'))
  expect((await screen.findByRole('alert')).textContent).toContain('时区')
  expect(save).not.toHaveBeenCalled()
})

it('同刻手填须选择对应，版本变化后不能沿用旧选择，匹配只补充凭据', async () => {
  current.data.observations.push(existing)
  const view = render(form())
  field('历史文本', '2026.10.19\n12:00 100')
  const area = await check()
  expect(button('确认导入').disabled).toBe(true)
  fireEvent.change(area.getByRole('combobox'), { target: { value: 'record:local' } })
  expect(button('确认导入').disabled).toBe(false)
  current = { ...current, revision: 2 }
  view.rerender(form())
  expect(button('确认导入').disabled).toBe(true)
  const next = within(screen.getByRole('region', { name: '导入预览' }))
  fireEvent.change(next.getByRole('combobox'), { target: { value: 'record:local' } })
  await confirm()
  expect(current.data.observations).toEqual([existing])
  expect(current.data.sources[0].matches).toMatchObject([{ line: 2, recordId: 'local' }])
})

it('同刻来源顺序冲突时阻止整批提交，删除或新增之前可取消', async () => {
  render(form())
  field('历史文本', '2026.08.24\n02:33 1\n02:33 858\n02:33 1')
  await check()
  await confirm()
  field('历史文本', '2026.08.25\n08:00 91\n2026.08.24\n02:33 858\n02:33 1')
  await check()
  expect(screen.getByRole('alert').textContent).toMatch(/同一时刻|行序/)
  expect(button('确认导入').disabled).toBe(true)
  fireEvent.click(button('返回修改'))
  expect(current.data.observations).toHaveLength(3)
  expect(save).toHaveBeenCalledTimes(1)
})

it('全档模板按所选时区导出，转生配对后只出一笔，筛选导出互相独立', () => {
  const one = { ...existing, id: 'one', level: '1', sequence: 4 }
  current.data.observations.push(one, { ...existing, level: '9007199254740993' })
  current.data.events.push(
    { id: 'reset', type: 'rebirth', time: at, sequence: 3, source: 'manual' },
    {
      id: 'next',
      type: 'rebirth',
      time: parseInstant('2026-10-19 13:01:02'),
      sequence: 2,
      source: 'manual',
    },
  )
  render(
    <MemoryRouter>
      <TextTransfer />
      <ExportButtons rows={[one]} />
    </MemoryRouter>,
  )
  field('历史文本', '尚未确认')
  field('历史时区', 'UTC')
  fireEvent.click(button('按模板导出历史记录'))
  expect(vi.mocked(download).mock.calls[0].slice(0, 2)).toEqual([
    '无限升级-档位1-记录历史.txt',
    '2026.10.19\n04:00 9007199254740993\n04:00 1\n05:01:02 1\n',
  ])
  field('格式', 'csv')
  fireEvent.click(button('按模板导出历史记录'))
  expect(vi.mocked(download).mock.calls[1][1]).toBe(
    'date,time,level,note\r\n2026-10-19,04:00,9007199254740993,\r\n2026-10-19,04:00,1,\r\n2026-10-19,05:01:02,1,\r\n',
  )
  fireEvent.click(button('导出 TXT'))
  expect(vi.mocked(download).mock.calls[2][1]).toBe('2026.10.19\n12:00 1')
  fireEvent.click(button('导出 UTC CSV'))
  expect(vi.mocked(download).mock.calls[3][1]).toBe(
    'observedAt,level,note\r\n2026-10-19T04:00Z,1,""',
  )
  expect(screen.getByLabelText<HTMLTextAreaElement>('历史文本').value).toBe('尚未确认')
})

it('同刻的多次 1 级须逐条核对，同一手填只能对应一次', async () => {
  current.data.observations.push({ ...existing, level: '1' })
  render(form())
  field('历史文本', '2026.10.19\n12:00 1\n12:00 12\n12:00 1')
  const review = await check()
  const [first, last] = review.getAllByRole<HTMLSelectElement>('combobox')
  fireEvent.change(first, { target: { value: 'record:local' } })
  expect(last.options[1].disabled).toBe(true)
  expect(button('确认导入').disabled).toBe(true)
  fireEvent.change(last, { target: { value: 'independent' } })
  await confirm()
  expect(current.data.observations.map((row) => row.level)).toEqual(['1', '12', '1'])
  expect(current.data.sources[0].matches).toHaveLength(1)
})

it('失败时仍能核对和重试，改动文本立即撤回旧预览', async () => {
  render(form())
  field('历史文本', '2026.12.01\n11:00 10')
  await check()
  save.mockRejectedValueOnce(new Error('本档已有新记录，请重试。'))
  fireEvent.click(button('确认导入'))
  expect((await screen.findByRole('alert')).textContent).toContain('已有新记录')
  expect(current.data.observations).toHaveLength(0)
  field('历史文本', '2026.12.01\n11:00 11')
  expect(screen.queryByRole('button', { name: '确认导入' })).toBeNull()
  expect(screen.queryByRole('alert')).toBeNull()
  await check()
  await confirm()
  expect(current.data.observations.map((row) => row.level)).toEqual(['11'])
})

it('有坏行但没有可用记录时不能绕过确认；无法解码的文件不替换原输入', async () => {
  render(form())
  const text = '2026.12.01\n10:00 0'
  field('历史文本', text)
  await check()
  expect(screen.getByText(/有 1 行无法识别/)).toBeTruthy()
  expect(screen.queryByRole('button', { name: '确认导入' })).toBeNull()
  expect(screen.queryByLabelText('只导入有效行')).toBeNull()
  const file = new File([], 'broken.txt')
  file.arrayBuffer = async () => new Uint8Array([0xfd]).buffer
  choose(file)
  expect((await screen.findByRole('alert')).textContent).toContain('UTF-8')
  expect(screen.getByLabelText<HTMLTextAreaElement>('历史文本').value).toBe(text)
  expect(save).not.toHaveBeenCalled()
})

it('已对应过的手填改到新时刻，重导扩展历史只能取消或明确保留独立记录', async () => {
  current.data.observations.push(existing)
  render(form())
  const source = '2026.10.19\n12:00 100'
  field('历史文本', source)
  const first = await check()
  fireEvent.change(first.getByRole('combobox'), { target: { value: 'record:local' } })
  await confirm()
  apply(
    current.data,
    { type: 'put', fact: { ...existing, time: parseInstant('2026-10-19 13:00') } },
    asOf,
  )
  current = { ...current, revision: current.revision + 1 }
  field('历史文本', source + '\n13:00 100')
  const second = await check()
  expect(second.getByText(/已对应本文件的其他行/)).toBeTruthy()
  expect(button('确认导入').disabled).toBe(true)
  const select = second.getByRole<HTMLSelectElement>('combobox')
  expect(Array.from(select.options, (option) => option.value)).toEqual(['', 'independent'])
  fireEvent.change(select, { target: { value: 'independent' } })
  await confirm()
  expect(current.data.observations).toHaveLength(2)
  expect(current.data.sources.at(-1)?.matches).toHaveLength(1)
})

it('粘贴包含 CRLF 的 CSV 原文，合并同刻相邻重复，保留同刻不同等级', async () => {
  render(form())
  field('格式', 'csv')
  const content =
    'date,time,level,note\r\n2026-10-19,12:00,200,一\r\n2026-10-19,12:00,200,一\r\n2026-10-19,12:00,250,二'
  fireEvent.paste(screen.getByLabelText('历史文本'), {
    clipboardData: { getData: () => content },
  })
  const preview = await check()
  expect(preview.getByText(/合并 1 条/)).toBeTruthy()
  expect(preview.getByText(/1 组同刻记录/)).toBeTruthy()
  await confirm()
  expect(current.data.sources[0].rawText).toBe(content)
  expect(current.data.observations.map((row) => row.level)).toEqual(['200', '250'])
})

it('取消读取不清除现有文字，迟到的文件不能继续生成预览', async () => {
  render(form())
  const original = '2026.11.03\n11:30 1000'
  field('历史文本', original)
  const file = new File([], '未完成.txt')
  let finish!: (value: ArrayBuffer) => void
  file.arrayBuffer = () =>
    new Promise<ArrayBuffer>((resolve) => {
      finish = resolve
    })
  choose(file)
  expect(button('预览导入').disabled).toBe(true)
  fireEvent.click(button('取消读取'))
  await act(async () => finish(new TextEncoder().encode('2026.12.01\n09:20 2000').buffer))
  expect(screen.getByLabelText<HTMLTextAreaElement>('历史文本').value).toBe(original)
  expect(screen.queryByText(file.name)).toBeNull()
  await check()
  await confirm()
  expect(current.data.sources[0].rawText).toBe(original)
})

it('候选按同刻先后排列并标明实际顺序、来源和备注', async () => {
  current.data.observations.push(
    { ...existing, id: 'A', sequence: 4, note: '后记' },
    { ...existing, id: 'B', sequence: 2, note: '先记' },
  )
  render(form())
  field('历史文本', '2026.10.19\n12:00 100')
  const area = await check()
  const entries = area.getByRole<HTMLSelectElement>('combobox').options
  expect(entries[1].value).toBe('record:B')
  expect(entries[1].text).toMatch(/顺序 2.*手填.*先记/)
  expect(entries[2].text).toMatch(/顺序 4.*手填.*后记/)
})

it('已删除的行单列且不恢复，原文中的未知起点和跨 72 小时间隔可核对', async () => {
  render(form())
  field(
    '历史文本',
    '《无限升级》·成长记录\n2026.10.19\n12:00 10\n2026.10.22\n12:00 11\n2026.10.25\n12:01 12',
  )
  const area = await check()
  expect(area.getByText(/第 3 行.*转生时间/)).toBeTruthy()
  expect(area.getByText(/第 7 行.*72 小时/)).toBeTruthy()
  expect(area.queryByText(/^第 5 行.*72 小时/)).toBeNull()
  await confirm()
  apply(current.data, { type: 'delete', id: current.data.observations[0].id }, asOf + 1)
  current = { ...current, revision: current.revision + 1 }
  const again = await check()
  expect(again.getByText(/本地已有 2 条.*已删除 1 条/)).toBeTruthy()
  expect(again.getByText('无需重复导入。')).toBeTruthy()
  expect(again.queryByRole('button', { name: '确认导入' })).toBeNull()
  expect(current.data.observations).toHaveLength(2)
})

it('筛选 TXT 按日期连续排版，完整模板保留日期间空行与末尾换行', () => {
  const next = {
    ...existing,
    id: 'later',
    time: parseInstant('2026-10-20 06:00'),
    level: '200',
  }
  current.data.observations.push(next, existing)
  render(
    <MemoryRouter>
      <TextTransfer />
      <ExportButtons rows={[next, existing]} />
    </MemoryRouter>,
  )
  fireEvent.click(button('导出 TXT'))
  fireEvent.click(button('按模板导出历史记录'))
  expect(vi.mocked(download).mock.calls.map((call) => call[1])).toEqual([
    '2026.10.19\n12:00 100\n2026.10.20\n06:00 200',
    '2026.10.19\n12:00 100\n\n2026.10.20\n06:00 200\n',
  ])
})
it('全错行只列具体原因，保留返回修改入口', async () => {
  render(form())
  field('历史文本', '错误的一行')
  const review = await check()
  expect(review.getByText(/查看原文与原因/)).toBeTruthy()
  expect(review.queryByText(/可导入 0 条/)).toBeNull()
  expect(review.queryByRole('button', { name: '确认导入' })).toBeNull()
  fireEvent.click(review.getByRole('button', { name: '返回修改' }))
  expect(screen.getByLabelText<HTMLTextAreaElement>('历史文本').value).toBe('错误的一行')
})
