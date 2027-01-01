import { afterEach, expect, test, vi } from 'vitest'
import { blank } from '../domain/model'
import { timeline } from '../domain/timeline'
import type { PlanReply, PlanRequest } from '../domain/planner'
import { ZONE } from '../domain/time'

afterEach(() => vi.unstubAllGlobals())
test('工作线程可接收精确整数快照，一次请求只回传一次成功或明确错误', async () => {
  const replies: PlanReply[] = []
  const worker: {
    onmessage?: (event: { data: PlanRequest }) => void
    postMessage: (data: PlanReply) => void
  } = {
    postMessage(data) {
      replies.push(structuredClone(data))
    },
  }
  vi.stubGlobal('self', worker)
  await import('./plans')
  const data = blank(),
    at = Date.UTC(2026, 11, 10)
  const level = '900719925474099312345'
  data.observations = [
    {
      id: 'x',
      sequence: 1,
      source: 'manual',
      time: { timestamp: at, precision: 'second', timeZone: ZONE },
      level,
    },
  ]
  const request: PlanRequest = {
    line: timeline(data, at),
    input: {
      panel: { attack: '0' },
      targets: { attack: '1' },
      mode: 'target',
      days: 7,
      zone: ZONE,
    },
  }
  worker.onmessage!({ data: structuredClone(request) })
  expect(replies[0]).toMatchObject({
    result: { origin: at, best: { steps: [{ level, payout: String(BigInt(level) ** 3n) }] } },
  })
  request.input.days = 0
  worker.onmessage!({ data: structuredClone(request) })
  expect(replies[1]).toMatchObject({ error: expect.stringContaining('期限') })
  expect(replies).toHaveLength(2)
})
