// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithWorkspace as render } from '../../test/renderWithWorkspace'
import { afterEach, expect, it, vi } from 'vitest'
import { parseInstant } from '../../domain/historyTime'
import { saveRecord } from '../../storage/history'
import { RecordEditor } from './RecordEditor'
import type { Snapshot } from './recordForm'

vi.mock('../../storage/history', () => ({ saveRecord: vi.fn() }))
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})
const time = parseInstant('2026-08-24 02:33', 'Asia/Shanghai')
const history: Snapshot = {
  revision: 7,
  settings: { timeZone: time.timeZone },
  events: [],
  sources: [],
  deletions: [],
  observations: [
    { id: 'high', time, sequence: 2, source: 'manual', level: '4517809' },
    { id: 'one', time, sequence: 4, source: 'manual', level: '1' },
  ],
}

it('从待核对边界进入表单定位同刻顺序，转生预览可取消，确认后才写入', async () => {
  const onSaved = vi.fn()
  vi.mocked(saveRecord).mockImplementation(async (row) => row)
  render(
    <RecordEditor
      history={history}
      request={{ kind: 'rebirth', reset: history.observations[1], revision: 7 }}
      focus
      onOpen={vi.fn()}
      onSaved={onSaved}
    />,
  )
  expect(document.activeElement).toBe(screen.getByLabelText('转生时间'))
  expect(
    (screen.getByLabelText('同一时刻的记录顺序') as HTMLSelectElement).value,
  ).toBe('one')
  expect(
    (screen.getByLabelText('转生前的最终等级（可选）') as HTMLInputElement)
      .value,
  ).toBe('')
  fireEvent.change(screen.getByLabelText('实际结算神力（可选）'), {
    target: { value: '1 AA' },
  })
  fireEvent.click(screen.getByRole('button', { name: '预览转生' }))
  expect(screen.getByRole('status').textContent).toContain(
    '与同一时刻的 1 级记录属于同一轮',
  )
  expect(saveRecord).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '确认转生' }))
  await waitFor(() => expect(onSaved).toHaveBeenCalledOnce())
  expect(saveRecord).toHaveBeenCalledWith(
    expect.objectContaining({
      type: 'rebirth',
      actualSettledPowerRaw: '1000000000000000000',
    }),
    expect.objectContaining({
      expectedRevision: 7,
      position: { beforeId: 'one' },
    }),
  )
})
it('已有编辑表单遇到新版本会阻止写入，重新载入时读取最新记录', () => {
  const onOpen = vi.fn()
  const request = {
    kind: 'level' as const,
    existing: history.observations[0],
    revision: 7,
  }
  const { rerender } = render(
    <RecordEditor
      history={history}
      request={request}
      focus
      onOpen={onOpen}
      onSaved={vi.fn()}
    />,
  )
  fireEvent.change(screen.getByLabelText('等级'), { target: { value: '42' } })
  const changed = {
    ...history,
    revision: 8,
    observations: [{ ...history.observations[0], level: '99' }],
  }
  rerender(
    <RecordEditor
      history={changed}
      request={request}
      focus
      onOpen={onOpen}
      onSaved={vi.fn()}
    />,
  )
  expect(
    (screen.getByRole('button', { name: '保存修改' }) as HTMLButtonElement)
      .disabled,
  ).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: '重新载入表单' }))
  expect(onOpen).toHaveBeenCalledWith({
    kind: 'level',
    revision: 8,
    existing: changed.observations[0],
  })
  expect(saveRecord).not.toHaveBeenCalled()
})
it('降低观测等级需再次确认，取消预览保留草稿且没有写入', () => {
  render(
    <RecordEditor
      history={{ ...history, observations: history.observations.slice(0, 1) }}
      request={{ kind: 'level' }}
      focus
      onOpen={vi.fn()}
      onSaved={vi.fn()}
    />,
  )
  fireEvent.change(screen.getByLabelText('等级'), { target: { value: '2' } })
  fireEvent.change(screen.getByLabelText('记录时间'), {
    target: { value: '2026-08-24T03:33' },
  })
  fireEvent.click(screen.getByRole('button', { name: '保存等级' }))
  expect(screen.getByRole('button', { name: '仍然保存' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '取消预览' }))
  expect(screen.queryByRole('button', { name: '仍然保存' })).toBeNull()
  expect((screen.getByLabelText('等级') as HTMLInputElement).value).toBe('2')
  expect(saveRecord).not.toHaveBeenCalled()
})

it('早上打开页面、下午保存时使用实际提交时刻，手填时刻仍优先', async () => {
  const clock = vi.spyOn(Date, 'now')
  const at = (local: string) =>
    parseInstant('2026-12-08 ' + local, 'Asia/Shanghai').timestamp
  try {
    clock.mockReturnValue(at('09:00'))
    const empty = { ...history, observations: [] }
    vi.mocked(saveRecord).mockImplementation(async (r) => r)
    render(
      <RecordEditor
        history={empty}
        request={{ kind: 'level' }}
        focus
        onOpen={vi.fn()}
        onSaved={vi.fn()}
      />,
    )
    clock.mockReturnValue(at('15:00'))
    fireEvent.change(screen.getByLabelText('等级'), {
      target: { value: '1000' },
    })
    fireEvent.click(screen.getByRole('button', { name: '保存等级' }))
    await waitFor(() => expect(saveRecord).toHaveBeenCalledTimes(1))
    expect(vi.mocked(saveRecord).mock.calls[0][0].time).toMatchObject({
      timestamp: at('15:00'),
    })
    fireEvent.change(screen.getByLabelText('记录时间'), {
      target: { value: '2026-12-08T10:00' },
    })
    fireEvent.click(screen.getByRole('button', { name: '保存等级' }))
    await waitFor(() => expect(saveRecord).toHaveBeenCalledTimes(2))
    expect(vi.mocked(saveRecord).mock.calls[1][0].time).toMatchObject({
      timestamp: at('10:00'),
    })
  } finally {
    clock.mockRestore()
  }
})

it('自动转生时刻取预览时刻，确认页面停留数小时也会保存已核对的边界', async () => {
  const clock = vi.spyOn(Date, 'now')
  const at = (local: string) =>
    parseInstant('2026-12-08 ' + local, 'Asia/Shanghai').timestamp
  try {
    clock.mockReturnValue(at('09:00'))
    vi.mocked(saveRecord).mockImplementation(async (r) => r)
    render(
      <RecordEditor
        history={{ ...history, observations: [] }}
        request={{ kind: 'rebirth' }}
        focus
        onOpen={vi.fn()}
        onSaved={vi.fn()}
      />,
    )
    clock.mockReturnValue(at('15:00'))
    fireEvent.click(screen.getByRole('button', { name: '预览转生' }))
    expect((screen.getByLabelText('转生时间') as HTMLInputElement).value).toBe(
      '2026-12-08T15:00',
    )
    clock.mockReturnValue(at('18:00'))
    fireEvent.click(screen.getByRole('button', { name: '确认转生' }))
    await waitFor(() => expect(saveRecord).toHaveBeenCalledOnce())
    expect(vi.mocked(saveRecord).mock.calls[0][0].time).toMatchObject({
      timestamp: at('15:00'),
    })
  } finally {
    clock.mockRestore()
  }
})
