// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { MemoryRouter } from 'react-router'
import { Session } from '../../app/context'
import { remember } from '../../app/session'
import { parseInstant } from '../../domain/time'
import { timeline } from '../../domain/timeline'
import { openSlot } from '../../storage/store'
import Records from '../records'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function openRecords() {
  const { container } = render(
    <MemoryRouter initialEntries={['/records']}>
      <Session tutorial={() => {}}>
        <Records />
      </Session>
    </MemoryRouter>,
  )
  return within(container)
}
test('真实会话在提交后清草稿，改正和重开均保留变化，跨页的新输入不可覆盖', async () => {
  remember('1')
  const tab = openRecords()
  const level = await tab.findByLabelText<HTMLInputElement>('等级')
  const time = tab.getByLabelText<HTMLInputElement>('记录时间')
  const change = (input: HTMLElement, value: string) =>
    fireEvent.change(input, { target: { value } })
  function submit() {
    fireEvent.click(tab.getByRole('button', { name: '保存等级' }))
  }
  change(level, '10')
  change(time, '2026-11-01T10:00')
  submit()
  await tab.findByRole('article', { name: /^10 级/ })
  await waitFor(() => expect(level.value).toBe(''))
  change(level, '12')
  change(time, '2026-11-01T10:30')
  submit()
  const record = await tab.findByRole('article', { name: /^12 级/ })
  fireEvent.click(within(record).getByRole('link', { name: '编辑' }))
  const editor = await tab.findByDisplayValue('12')
  change(editor, '11')
  fireEvent.click(tab.getByRole('button', { name: '保存修改' }))
  await tab.findByRole('article', { name: /^11 级/ })
  await tab.findByRole('button', { name: '保存等级' })
  cleanup()
  const current = openRecords()
  const recovered = await current.findByRole('article', { name: /^11 级/ })
  fireEvent.click(within(recovered).getByText(/详情与修订/))
  await within(recovered).findByText(/12 级/)
  const original = current.getByLabelText<HTMLInputElement>('等级')
  change(original, '111')
  await waitFor(() => expect(JSON.stringify(sessionStorage)).not.toContain('111'))
  const next = openRecords()
  const newer = await next.findByLabelText<HTMLInputElement>('等级')
  await waitFor(() => expect(newer.value).toBe('111'))
  change(newer, '222')
  await waitFor(() => expect(original.matches(':disabled')).toBe(true))
  expect(original.value).toBe('111')
  expect(newer.value).toBe('222')
  fireEvent.click(current.getByRole('button', { name: '载入最新草稿' }))
  await waitFor(() => expect(original.value).toBe('222'))
  expect(original.matches(':disabled')).toBe(false)
})

test('两个尚未输入的空表单中，一页先输入，另一页暂停并保留空白值', async () => {
  remember('2')
  const active = openRecords()
  const idle = openRecords()
  const input = await active.findByLabelText<HTMLInputElement>('等级')
  const other = await idle.findByLabelText<HTMLInputElement>('等级')
  expect(input.value).toBe('')
  expect(other.value).toBe('')
  fireEvent.change(input, { target: { value: '4567' } })
  await waitFor(() => expect(other.matches(':disabled')).toBe(true))
  expect(other.value).toBe('')
  expect(idle.getByRole<HTMLButtonElement>('button', { name: '保存等级' }).disabled).toBe(true)
  fireEvent.click(active.getByRole('button', { name: '保存等级' }))
  await waitFor(() => expect(other.matches(':disabled')).toBe(false))
  expect(other.value).toBe('')
  fireEvent.change(other, { target: { value: '1234' } })
  await waitFor(() => expect(input.matches(':disabled')).toBe(true))
  fireEvent.click(active.getByRole('button', { name: '载入最新草稿' }))
  await waitFor(() => expect(input.value).toBe('1234'))
})

test('未改动的旧档补记通过本地事务保存，重开不会再次带入，筛选与原文保留', async () => {
  remember('3')
  const store = openSlot('3')
  const time = parseInstant('2026-10-19T10:00')
  const fields = {
    'filter.kind': 'realm',
    'entry.kind': 'level',
    'entry.level': '1',
    'entry.reset': 'low',
    'entry.instant': '2026-10-19T10:00',
    'entry.autoTime': '0',
    'entry.revision': '4',
    'entry.note': '从旧档恢复',
  }
  const workspace = Object.entries(fields).map(([id, value]) => ({ id, value }))
  try {
    await store.commit(
      await store.read(),
      (data) => {
        data.workspace = workspace
        data.historyRevision = 4
        data.observations = [
          { id: 'high', level: '200', source: 'manual', time, sequence: 2 },
          {
            id: 'low',
            level: '20',
            source: 'manual',
            time,
            sequence: 4,
            observedRealm: '遗忘 IV',
          },
        ]
      },
      Date.now(),
    )
    const tab = openRecords()
    await tab.findByDisplayValue('从旧档恢复')
    expect(tab.getByLabelText<HTMLSelectElement>('同一时刻的记录顺序').value).toBe('before:low')
    fireEvent.click(tab.getByRole('button', { name: '保存等级' }))
    await tab.findByText(/转生已记录/)
    cleanup()
    const saved = await store.read()
    expect(timeline(saved.data, Date.now()).points.map((point) => point.level)).toEqual([
      '200',
      '1',
      '20',
    ])
    expect(saved.data.workspace).toEqual(workspace)
    expect(saved.data.observations.find((row) => row.level === '1')?.note).toBe('从旧档恢复')
    const next = openRecords()
    expect((await next.findByLabelText<HTMLInputElement>('等级')).value).toBe('')
    fireEvent.click(next.getByRole('link', { name: '全部历史' }))
    expect(next.getByLabelText<HTMLSelectElement>('按类型筛选').value).toBe('realm')
    expect(next.getByRole('article').textContent).toContain('20 级')
  } finally {
    store.close()
  }
})
