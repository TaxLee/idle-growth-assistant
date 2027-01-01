// @vitest-environment jsdom
import { webcrypto } from 'node:crypto'
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { blank, type Snapshot } from '../../domain/model'
import { parseInstant } from '../../domain/time'
import {
  cancelRefresh,
  offlineStatus,
  protect,
  requestRefresh,
  startOffline,
} from '../../offline/client'
import { useRecordSave } from './useRecordSave'

let snapshot: Snapshot
const flush = vi.fn<() => Promise<Snapshot>>()
const save = vi.fn(async () => ({ ids: ['saved'], skipped: 0 }))
vi.mock('../../app/context', () => ({
  useApp: () => ({ snapshot, flush, save, flash: vi.fn() }),
  readFields: () => ({}),
}))

beforeAll(async () => {
  vi.stubGlobal('crypto', webcrypto)
  vi.stubEnv('PROD', true)
  const worker = {
    scriptURL: location.origin + '/sw.js',
    postMessage(_message: object, [port]: MessagePort[]) {
      port.postMessage({ ready: true, update: true, version: 'b'.repeat(64) })
    },
  }
  const registration = Object.assign(new EventTarget(), { active: worker })
  const serviceWorker = Object.assign(new EventTarget(), {
    controller: worker,
    ready: Promise.resolve(registration),
  })
  vi.stubGlobal('navigator', { serviceWorker, onLine: false })
  startOffline()
  await vi.waitFor(() => expect(offlineStatus().update).toBe(true))
})

let second: (() => void) | undefined
beforeEach(() => {
  snapshot = { slot: '1', generation: 1, revision: 1, data: blank() }
  flush.mockResolvedValue(snapshot)
})
afterEach(() => {
  cancelRefresh()
  second?.()
  cleanup()
  vi.clearAllMocks()
})
afterAll(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})
function editor() {
  return renderHook(() =>
    useRecordSave({
      expected: snapshot,
      key: 'record',
      kind: 'observation',
      fields: { level: '1', at: '2026-10-19T10:00' },
      draft: {},
      disabled: false,
      onSaved: vi.fn(),
    }),
  )
}
function refresh() {
  requestRefresh()
  second = protect('另一项操作')
}
function waitForRead() {
  let resolve!: (value: Snapshot) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<Snapshot>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}
test('刷新从提交起等待，直至对应、转生前等级等确认链全部完成', async () => {
  snapshot.data.observations.push({
    id: 'prior',
    level: '1',
    source: 'manual',
    sequence: 2,
    time: parseInstant('2026-10-19T10:00'),
  })
  const { result } = editor()
  const deferred = waitForRead()
  flush.mockReturnValueOnce(deferred.promise)
  let saving!: Promise<void>
  act(() => {
    saving = result.current.submit()
  })
  refresh()
  expect(offlineStatus().waitingFor).toBe('记录保存')
  await act(async () => {
    deferred.resolve(snapshot)
    await saving
  })
  const first = result.current.review!
  expect(first.kind).toBe('match')
  expect(offlineStatus().waitingFor).toBe('记录保存')
  await act(async () => result.current.submit({ ...first.cmd, matchId: null }, first.expected))
  const next = result.current.review!
  expect(next.kind).toBe('final')
  expect(offlineStatus().waitingFor).toBe('记录保存')
  if (!('level' in next.cmd.fact)) throw Error('应为等级记录')
  const confirmed = { ...next.cmd, fact: { ...next.cmd.fact, confirmedFinalLevel: null } }
  await act(async () => result.current.submit(confirmed, next.expected))
  expect(save).toHaveBeenCalledOnce()
  expect(offlineStatus().waitingFor).toBe('另一项操作')
})
test('关闭核对后释放刷新，被另一页修改则取消刷新', async () => {
  const { result, rerender } = editor()
  await act(async () => result.current.submit())
  refresh()
  expect(offlineStatus().waitingFor).toBe('记录保存')
  act(() => result.current.clear())
  expect(offlineStatus().waitingFor).toBe('另一项操作')
  await act(async () => result.current.submit())
  snapshot = { ...snapshot, revision: 2 }
  rerender()
  expect(offlineStatus().pending).toBe(false)
  expect(save).not.toHaveBeenCalled()
})
test.each(['reject', 'unmount'])('提交核对中止时取消刷新并释放保护 %s', async (reason) => {
  const { result, unmount } = editor()
  const deferred = waitForRead()
  flush.mockReturnValueOnce(deferred.promise)
  let saving!: Promise<void>
  act(() => {
    saving = result.current.submit()
  })
  refresh()
  expect(offlineStatus().waitingFor).toBe('记录保存')
  if (reason === 'unmount') unmount()
  await act(async () => {
    if (reason === 'reject') deferred.reject(Error('未保存'))
    else deferred.resolve(snapshot)
    await saving
  })
  expect(offlineStatus().pending).toBe(false)
  expect(save).not.toHaveBeenCalled()
})
