// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { afterEach, expect, it, vi } from 'vitest'
import { blank, type Snapshot } from '../domain/model'
import { openSlot } from '../storage/store'
import { connectDrafts } from './session'

const saved = 'growth-next:editing:1:1'
const other = 'growth-next:editing:2:1'
const at = Date.parse('2027-01-01T12:00:00+08:00')
const store = openSlot('1')
const editors: ReturnType<typeof connectDrafts>[] = []
const row = { key: 'calculator', editedAt: at, value: { level: '123' } }
function open(extra: Partial<Snapshot> = {}) {
  vi.useFakeTimers({ now: at })
  const next = connectDrafts(
    { slot: '1', generation: 2, revision: 4, data: blank(), restoredFrom: 1, ...extra },
    store,
    vi.fn(),
  )
  editors.push(next)
  return next
}
afterEach(() => {
  for (const editor of editors.splice(0)) editor.close()
  sessionStorage.clear()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('只读上代仅保留未提交的变化，本代输入继续正常保存', async () => {
  const write = vi.spyOn(store, 'writeDraft').mockResolvedValue()
  sessionStorage.setItem(
    saved,
    JSON.stringify([
      {
        ...row,
        previous: '{"level":"42","playerId":"007"}',
        value: { level: '123', playerId: '007' },
      },
    ]),
  )
  sessionStorage.setItem(
    saved.slice(0, -1) + '2',
    JSON.stringify([{ key: 'calculator', value: { level: '321' } }]),
  )
  const { previousInputs, queue } = open()
  expect(previousInputs?.current?.items.map((e) => e.value)).toEqual([{ level: '123' }])
  expect(sessionStorage.getItem(saved)).not.toContain('007')
  expect(queue.local('calculator')).toEqual({ level: '321' })
  await queue.flush()
  expect(write.mock.calls).toEqual([[2, 'calculator', undefined, '{"level":"321"}']])
  expect(previousInputs?.discard()).toBe(true)
  expect(sessionStorage.getItem(saved)).toBeNull()
  expect(previousInputs?.refresh()).toBeUndefined()
})

it.each([{ restoredFrom: undefined }, { restoredFrom: 0 }, { generation: 3, restoredFrom: 2 }])(
  '漏收重置、旧客户端或跨两代均不得查看原输入，其他档不受影响 %o',
  (extra) => {
    sessionStorage.setItem(saved, JSON.stringify([row]))
    sessionStorage.setItem(other, JSON.stringify([row]))
    sessionStorage.setItem('growth-journal.feedback.1.1', '反馈')
    const editor = open(extra)
    expect(editor.previousInputs).toBeUndefined()
    expect(sessionStorage.getItem(saved)).toBeNull()
    expect(sessionStorage.getItem('growth-journal.feedback.1.1')).toBeNull()
    expect(sessionStorage.getItem(other)).toContain('123')
  },
)

it('不展示过期、缺时间、未来、损坏或空白的输入，读取不续期', () => {
  sessionStorage.setItem(
    saved,
    JSON.stringify([
      { ...row, editedAt: at - 1800000 },
      { ...row, editedAt: undefined },
      { ...row, editedAt: at + 1 },
      { ...row, value: { level: 1 } },
      { ...row, value: { level: '' } },
      null,
      { ...row, editedAt: at - 1799000, value: { level: '111' } },
      row,
    ]),
  )
  const { previousInputs: review } = open()
  expect(review?.current?.items).toHaveLength(2)
  vi.advanceTimersByTime(1000)
  expect(review?.refresh()?.items.map((e) => e.value.level)).toEqual(['123'])
  vi.advanceTimersByTime(1799000)
  expect(review?.refresh()).toBeUndefined()
  expect(sessionStorage.getItem(saved)).toBeNull()
})

it('旧队列关闭时取消定时写入，已在途的失败不遮盖新档提示', async () => {
  const note = vi.fn()
  const write = vi.spyOn(store, 'writeDraft').mockRejectedValue(Error('已重置'))
  vi.useFakeTimers({ now: at })
  const base: Snapshot = { slot: '1', generation: 1, revision: 1, data: blank() }
  const a = connectDrafts(base, store, note)
  a.queue.edit('calculator', { level: '12' })
  const pending = a.queue.flush()
  a.queue.edit('record', { level: '345' })
  a.close()
  await expect(pending).rejects.toThrow()
  await vi.advanceTimersByTimeAsync(200)
  expect(write).toHaveBeenCalledTimes(1)
  expect(note).not.toHaveBeenCalled()
})

it('丢弃会取消仍在等待代次核对的复制', async () => {
  sessionStorage.setItem(saved, JSON.stringify([row]))
  vi.spyOn(store, 'canReview').mockResolvedValue(true)
  const review = open().previousInputs!
  const check = review.check()
  expect(review.discard()).toBe(true)
  expect(await check).toBe(false)
})

it('存储权限中途撤销时不误报丢弃成功，恢复权限后可重试', () => {
  vi.useFakeTimers({ now: at })
  const base: Snapshot = { slot: '1', generation: 1, revision: 1, data: blank() }
  const a = connectDrafts(base, store, vi.fn())
  a.queue.edit(row.key, row.value)
  const pending = a.close()
  expect(sessionStorage.getItem(saved)).toContain('123')
  const blocked = vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
    throw Error('权限已撤销')
  })
  const b = connectDrafts({ ...base, generation: 2, restoredFrom: 1 }, store, vi.fn(), pending)
  editors.push(b)
  expect(b.previousInputs?.discard()).toBe(false)
  blocked.mockRestore()
  expect(b.previousInputs?.discard()).toBe(true)
  expect(sessionStorage.getItem(saved)).toBeNull()
})

it('旧版工作区记录的 OCR 凭据不会随等级输入带入上代查看', () => {
  vi.useFakeTimers({ now: at })
  const data = blank()
  data.workspace = [{ id: 'ocr.observation', value: '不应带入旧输入' }]
  const a = connectDrafts({ slot: '1', generation: 1, revision: 1, data }, store, vi.fn())
  a.queue.edit(row.key, { ...row.value, 'ocr.observation': data.workspace[0].value })
  a.close()
  const review = open().previousInputs
  expect(review?.current?.items.map((e) => e.value)).toEqual([row.value])
  expect(sessionStorage.getItem(saved)).not.toContain('不应带入旧输入')
})
