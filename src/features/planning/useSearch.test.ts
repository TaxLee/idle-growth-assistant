// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { PlanRequest, PlanReply } from '../../domain/planner'
import { blank, type Journal } from '../../domain/model'
import { ledgerHistory } from './presentation'
import { useSearch } from './useSearch'

const instances: MockWorker[] = []
class MockWorker {
  constructor() {
    instances.push(this)
  }
  terminate = vi.fn()
  postMessage = vi.fn()
  onerror?: () => void
  onmessageerror?: () => void
  onmessage?: (event: { data: PlanReply }) => void
}
const request: PlanRequest = {
  input: { mode: 'deadline', days: 90, zone: 'Asia/Shanghai', panel: {}, targets: {} },
  line: { asOf: 123, points: [], intervals: [], rounds: [], mistakes: [], mixedPlayers: false },
}
const done = {
  result: {
    evaluated: 128,
    scored: 12,
    ties: 2,
    origin: 123,
    deadline: 321,
    exhaustive: false,
    warnings: [],
    offsets: [],
    alternatives: [],
  },
}
beforeEach(() => {
  instances.length = 0
  vi.useFakeTimers()
  vi.stubGlobal('Worker', MockWorker)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
const start = () =>
  act(() => {
    vi.advanceTimersByTime(400)
  })
test('切换输入立即撤下旧日程，忽略迟到结果，不重复发送同份请求', () => {
  const { result, rerender } = renderHook((key: string) => useSearch(key, { ...request }), {
    initialProps: 'A',
  })
  start()
  const old = instances[0]
  expect(old.postMessage).toHaveBeenCalledWith(request)
  const late = old.onmessage
  rerender('A')
  start()
  expect(instances).toHaveLength(1)
  rerender('B')
  expect(old.terminate).toHaveBeenCalled()
  act(() => late?.({ data: done }))
  expect(result.current.status).toBe('running')
  start()
  act(() => instances[1].onmessage?.({ data: done }))
  expect(result.current.result?.evaluated).toBe(128)
  rerender('C')
  expect(result.current.result).toBeUndefined()
})
test('取消后不接收结果，可手动重试，通信失败时明确提示', () => {
  const { result } = renderHook(() => useSearch('A', request))
  start()
  const old = instances[0],
    late = old.onmessage
  act(() => result.current.stop())
  expect(old.terminate).toHaveBeenCalled()
  act(() => late?.({ data: done }))
  expect(result.current.status).toBe('stopped')
  act(() => result.current.restart())
  start()
  act(() => instances[1].onmessageerror?.())
  expect(result.current.error).toContain('重试')
  act(() => result.current.restart())
  start()
  act(() => instances[2].onmessage?.({ data: { error: '时段无效' } }))
  expect(result.current.error).toBe('时段无效')
})
test('启动失败保留界面和重试入口，清空输入终止执行', () => {
  vi.stubGlobal(
    'Worker',
    class {
      constructor() {
        throw new Error('disabled')
      }
    },
  )
  const { result, rerender } = renderHook(
    (active: boolean) => useSearch('A', active ? request : undefined),
    { initialProps: true },
  )
  start()
  expect(result.current.error).toContain('重试')
  vi.stubGlobal('Worker', MockWorker)
  act(() => result.current.restart())
  start()
  rerender(false)
  expect(instances[0].terminate).toHaveBeenCalled()
  expect(result.current.status).toBe('idle')
})

test.each([
  ['beforeunload', 'keydown'],
  ['pagehide', 'pageshow'],
])('计划等待开始时收到 %s，恢复 %s 后只计算一次，并忽略退出前的回复', (leave, resume) => {
  const { result, unmount } = renderHook(() => useSearch('A', request))
  act(() => {
    window.dispatchEvent(new Event(leave))
  })
  start()
  expect(instances).toHaveLength(0)
  act(() => {
    window.dispatchEvent(new Event(resume))
  })
  start()
  expect(instances).toHaveLength(1)
  const late = instances[0].onmessage
  act(() => {
    window.dispatchEvent(new Event(leave))
  })
  expect(instances[0].terminate).toHaveBeenCalledTimes(1)
  act(() => {
    window.dispatchEvent(new Event(resume))
  })
  start()
  expect(instances).toHaveLength(2)
  act(() => late?.({ data: done }))
  expect(result.current.status).toBe('running')
  act(() => instances[1].onmessage?.({ data: done }))
  expect(result.current.status).toBe('done')
  unmount()
  act(() => {
    window.dispatchEvent(new Event(leave))
    window.dispatchEvent(new Event(resume))
  })
  start()
  expect(instances).toHaveLength(2)
})

test('冻结结果可跨无关修订沿用，余额或查看依据改变后必须重新计算', () => {
  const { result, rerender } = renderHook(
    ({ revision, data }: { revision: number; data: Journal }) =>
      useSearch('A', request, { revision, facts: ledgerHistory(data) }),
    { initialProps: { revision: 1, data: blank() } },
  )
  start()
  act(() => instances[0].onmessage?.({ data: done }))
  const data = blank()
  rerender({ revision: 2, data })
  start()
  expect(instances).toHaveLength(1)
  expect(result.current.result).toBe(done.result)
  const next = blank()
  next.balances.push({
    id: 'b',
    eventId: 'event',
    phase: 'afterPurchase',
    source: 'manual',
    versions: [
      {
        knownAt: 100,
        time: { timestamp: 100, timeZone: 'Asia/Shanghai', precision: 'second' },
        powerRaw: '15',
      },
    ],
  })
  rerender({ revision: 3, data: next })
  expect(result.current.result).toBeUndefined()
  start()
  expect(instances).toHaveLength(2)
  act(() => instances[1].onmessage?.({ data: done }))
  rerender({ revision: 4, data: { ...next, settings: { timeZone: 'UTC' } } })
  start()
  expect(instances).toHaveLength(3)
})
