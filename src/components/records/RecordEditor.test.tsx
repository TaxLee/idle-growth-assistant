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
  balances: [],
  observations: [
    { id: 'high', time, sequence: 2, source: 'manual', level: '4517809' },
    { id: 'one', time, sequence: 4, source: 'manual', level: '1' },
  ],
}

it('补记下降前的 1 级在同一等级面板调整时间与记录顺序', () => {
  const reset = history.observations[0]
  render(
    <RecordEditor
      history={history}
      request={{ kind: 'level', prefillLevel: '1', reset, revision: 7 }}
      focus
      onOpen={vi.fn()}
      onSaved={vi.fn()}
    />,
  )
  expect(document.activeElement).toBe(
    screen.getByLabelText('等级', { exact: true }),
  )
  expect(
    (screen.getByLabelText('等级', { exact: true }) as HTMLInputElement).value,
  ).toBe('1')
  expect(
    (screen.getByLabelText('同一时刻的记录顺序') as HTMLSelectElement).value,
  ).toBe(reset.id)
  expect(screen.queryByLabelText(/实际结算|购买|余额|秘境/)).toBeNull()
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
