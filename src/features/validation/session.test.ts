import { afterEach, expect, it, vi } from 'vitest'
import { blank, type Journal } from '../../domain/model'
import type { ValidationRequest, ValidationResponse } from '../../domain/validation/types'
import { request, start } from './session'

class Job {
  static live: Job[] = []
  onmessage?: (event: { data: ValidationResponse }) => void
  onerror?: () => void
  onmessageerror?: () => void
  terminate = vi.fn()
  postMessage = vi.fn()
  constructor() {
    Job.live.push(this)
  }
}
const job = (data: Journal = blank()): ValidationRequest => request(data, 1234, 'saved')

afterEach(() => {
  vi.unstubAllGlobals()
  Job.live = []
})

it('回放只读历史，提前保存另取本档新旧验证记录，均不发送表单、来源或其他预测', () => {
  const data = blank()
  data.entries.push(
    { kind: 'validation', id: 'eta', createdAt: 123, payload: 'saved' },
    { kind: 'check', id: 'check', createdAt: 100, payload: 'check' },
  )
  data.validationRuns.push({ legacy: 1 })
  data.drafts = { private: '口令' }
  const expectedHistory = {
    settings: data.settings,
    observations: [],
    events: [],
    deletions: [],
  }
  expect(job(data)).toEqual({
    asOf: 1234,
    mode: 'saved',
    history: { ...expectedHistory, validationRuns: [{ legacy: 1 }] },
    entries: [data.entries[0]],
  })
  expect(request(data, 1234, 'replay')).toEqual({
    asOf: 1234,
    mode: 'replay',
    history: expectedHistory,
    entries: [],
  })
})

it('切换模式后取消旧线程，已入队的消息和异常均不能污染新报告', () => {
  vi.stubGlobal('Worker', Job)
  const receive = vi.fn()
  const stop = start(job(), receive)
  const obsolete = Job.live[0]
  const event = obsolete.onmessage
  const failure = obsolete.onerror
  stop()
  start(job(), receive)
  const current = Job.live[1]
  const answer = { error: '当前档缺少来源' }
  expect(obsolete.terminate).toHaveBeenCalledOnce()
  expect(current.postMessage).toHaveBeenCalledWith(job())
  current.onmessage?.({ data: answer })
  event?.({ data: { error: '旧消息' } })
  failure?.()
  expect(receive.mock.calls).toEqual([[answer]])
  expect(current.terminate).toHaveBeenCalledOnce()
})

it.each(['onerror', 'onmessageerror'] as const)('收到 %s 后终止，忽略已排队的回复', (kind) => {
  vi.stubGlobal('Worker', Job)
  const receive = vi.fn()
  const stop = start(job(), receive)
  const active = Job.live[0]
  const event = active.onmessage
  active[kind]?.()
  event?.({ data: { error: '过期' } })
  stop()
  expect(active.terminate).toHaveBeenCalledOnce()
  expect(receive.mock.calls).toEqual([[{ error: expect.stringMatching(/重试/) }]])
})

it('发送失败释放已创建的线程，启动失败也允许重试', async () => {
  class Busy extends Job {
    constructor() {
      super()
      this.postMessage.mockImplementation(() => {
        throw Error('post')
      })
    }
  }
  const receive = vi.fn()
  vi.stubGlobal('Worker', Busy)
  start(job(), receive)
  await Promise.resolve()
  expect(Job.live[0].terminate).toHaveBeenCalledOnce()
  vi.stubGlobal(
    'Worker',
    class {
      constructor() {
        throw Error('offline')
      }
    },
  )
  start(job(), receive)
  await Promise.resolve()
  expect(receive).toHaveBeenCalledTimes(2)
  for (const [result] of receive.mock.calls) expect(result.error).toMatch(/重试/)
})
