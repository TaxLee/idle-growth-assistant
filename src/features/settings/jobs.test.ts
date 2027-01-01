import { afterEach, expect, it, vi } from 'vitest'
import { stageRestore } from '../../storage/prepare'
import { blank } from '../../domain/model'
import { readSelection, exportJson, verifyRestore } from './jobs'
import { verifiedJson } from './transfer'

afterEach(() => vi.unstubAllGlobals())

async function decodeFile(file: File, signal: AbortSignal) {
  const expected = { slot: '1' as const, revision: 0, generation: 0, data: blank() }
  return (await readSelection(file, expected, 'empty', signal)).incoming
}
it('小文件在本地读取，文件损坏不会被静默替换为问号', async () => {
  const worker = vi.fn()
  vi.stubGlobal('Worker', worker)
  const file = new File([await verifiedJson(blank(), false)], '完整备份.json')
  const signal = new AbortController().signal
  expect(await decodeFile(file, signal)).toEqual(blank())
  const invalid = new File([new Uint8Array([0x7b, 0xff, 0x7d])], '编码损坏.json')
  await expect(decodeFile(invalid, signal)).rejects.toThrow()
  expect(worker).not.toHaveBeenCalled()
})

it('工作线程无法启动时大文件仍可在本机读取', async () => {
  const blocked = vi.fn(
    class {
      constructor() {
        throw Error('不可用')
      }
    },
  )
  vi.stubGlobal('Worker', blocked)
  const content = await exportJson(blank(), false)
  const file = new File([' '.repeat(512 * 1024), content], '旧记录.json')
  expect(await decodeFile(file, new AbortController().signal)).toEqual(blank())
  expect(blocked).toHaveBeenCalledTimes(1)
})

it('取消大文件读取会释放工作线程，不再等待或采用其结果', async () => {
  const ended = vi.fn()
  const posted = vi.fn()
  vi.stubGlobal(
    'Worker',
    class {
      postMessage = posted
      terminate = ended
    },
  )
  const ctrl = new AbortController()
  const reading = decodeFile(new File([' '.repeat(512 * 1024)], '大文件.json'), ctrl.signal)
  ctrl.abort()
  await expect(reading).rejects.toMatchObject({ name: 'AbortError' })
  expect(posted).toHaveBeenCalledTimes(1)
  expect(ended).toHaveBeenCalledTimes(1)
})

it('取消合并前的完整回读校验可终止大档工作线程', async () => {
  const ended = vi.fn()
  const posted = vi.fn()
  vi.stubGlobal(
    'Worker',
    class {
      postMessage = posted
      terminate = ended
    },
  )
  const ctrl = new AbortController()
  const data = blank()
  data.observations = Array.from({ length: 4096 }, (_, index) => ({
    id: String(index),
    time: { timestamp: index * 60000, timeZone: 'UTC', precision: 'minute' },
    sequence: index,
    source: 'manual',
    level: String(index + 1),
  }))
  const checking = verifyRestore(data, ctrl.signal)
  expect(posted.mock.calls[0]?.[0].kind).toBe('verify')
  ctrl.abort()
  await expect(checking).rejects.toMatchObject({ name: 'AbortError' })
  expect(posted).toHaveBeenCalledTimes(1)
  expect(ended).toHaveBeenCalledTimes(1)
})

it.each(['草稿', '预测凭据', '来源原文', '旧版验证', '历史版本'] as const)(
  '少量等级和大量%s也可以取消回读',
  async (mode) => {
    const data = blank()
    const huge = '0'.repeat(512 * 1024)
    if (mode === '预测凭据')
      data.entries.push({ id: 'a', kind: 'validation', createdAt: 1, payload: huge })
    if (mode === '旧版验证')
      data.validationRuns.push({ inputs: Array(20000).fill(['a', 0, 1]) })
    if (mode === '来源原文')
      data.sources.push({ id: 'a', format: 'txt', timeZone: 'UTC', rawText: huge })
    if (mode === '草稿') data.drafts.temporary = huge
    if (mode === '历史版本')
      data.deletions = Array(4096).fill({ id: 'a', source: 'manual', kind: 'observation' })
    const posted = vi.fn()
    const ended = vi.fn()
    vi.stubGlobal(
      'Worker',
      class {
        postMessage = posted
        terminate = ended
      },
    )
    const ctrl = new AbortController()
    const checking = exportJson(data, false, ctrl.signal)
    ctrl.abort()
    await expect(checking).rejects.toMatchObject({ name: 'AbortError' })
    expect(posted).toHaveBeenCalledTimes(1)
    expect(ended).toHaveBeenCalledTimes(1)
  },
)

it('大文件的预览与读取使用同一线程，线程报告校验失败时不重试', async () => {
  const posted = vi.fn()
  vi.stubGlobal(
    'Worker',
    class {
      onmessage?: (event: { data: unknown }) => void
      postMessage(value: unknown) {
        posted(value)
        this.onmessage?.({ data: { kind: 'failed', message: '凭据不一致' } })
      }
      terminate() {}
    },
  )
  const expected = { slot: '1' as const, revision: 0, generation: 0, data: blank() }
  const file = new File(
    [' '.repeat(512 * 1024), await verifiedJson(blank(), false)],
    '本机.json',
  )
  await expect(
    readSelection(file, expected, 'merge', new AbortController().signal),
  ).rejects.toThrow('凭据不一致')
  expect(posted).toHaveBeenCalledWith(
    expect.objectContaining({ file, mode: 'merge', expected }),
  )
  expect(posted).toHaveBeenCalledTimes(1)
})

it('发送校验时复用完全相同的三元组，修改版本和首次获知时间仍独立且不更改原档', async () => {
  const data = blank()
  const runs = Array.from({ length: 256 }, (_, i) => ({
    id: String(i),
    inputs: Array.from({ length: 128 }, (_, index) => [
      'row:' + index,
      index === 1 ? i : 0,
      index === 2 ? i || null : 10,
    ]),
  }))
  data.validationRuns = runs
  const original = structuredClone(runs)
  const sent: unknown[] = []
  vi.stubGlobal(
    'Worker',
    class {
      postMessage(job: { data: { validationRuns: unknown[] } }) {
        sent.push(structuredClone(job.data.validationRuns))
      }
      terminate() {}
    },
  )
  const ctrl = new AbortController()
  const pending = exportJson(data, false, ctrl.signal)
  ctrl.abort()
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  const copy = sent[0] as typeof runs
  expect(copy).toEqual(original)
  expect(runs).toEqual(original)
  expect(runs[0].inputs[0]).not.toBe(runs[1].inputs[0])
  expect(copy[0].inputs[0]).toBe(copy[1].inputs[0])
  expect(copy[0].inputs[1]).not.toBe(copy[1].inputs[1])
  expect(copy[0].inputs[2]).not.toBe(copy[1].inputs[2])
})

it('只核验完整备份时工作线程仍回读并拒绝错误数据，成功只回传结果', async () => {
  type WorkerModule = {
    postMessage: ReturnType<typeof vi.fn>
    onmessage: (message: unknown) => Promise<void>
  }
  const worker = { postMessage: vi.fn() } as WorkerModule
  vi.stubGlobal('self', worker)
  await import('./backup.worker')
  const data = blank()
  await worker.onmessage({ data: { kind: 'verify', data } })
  expect(worker.postMessage.mock.calls[0]).toEqual([{ kind: 'verified' }])
  const bad = { ...data, observations: [{ id: 'bad', level: '0' }] }
  await worker.onmessage({ data: { kind: 'verify', data: bad } })
  expect(worker.postMessage.mock.calls[1]?.[0]).toMatchObject({
    kind: 'failed',
    message: expect.any(String),
  })
  await worker.onmessage({ data: { kind: 'save', data, legacy: false } })
  expect(worker.postMessage.mock.calls[2]).toEqual([
    { kind: 'save', text: await verifiedJson(data, false) },
  ])
})

it('没有可用工作线程时仍完整校验恢复结果', async () => {
  vi.stubGlobal('Worker', undefined)
  const data = blank()
  data.drafts = { notes: ' '.repeat(512 * 1024) }
  await expect(verifyRestore(data)).resolves.toBeUndefined()
  data.settings.timeZone = 'Unknown/Zone'
  await expect(verifyRestore(data)).rejects.toThrow()
})

it('密集档发送前让出主线程，此时取消不再发往工作线程', async () => {
  const posted = vi.fn()
  const ended = vi.fn()
  vi.stubGlobal(
    'Worker',
    class {
      postMessage = posted
      terminate = ended
    },
  )
  const data = blank()
  const runs = Array.from({ length: 400 }, (_, i) => ({
    id: 'old-' + i,
    inputs: Array.from({ length: i + 1 }, (_, j) => ['r' + j, 0, j]),
  }))
  data.validationRuns = runs
  const ctrl = new AbortController()
  await stageRestore(data, ctrl.signal)
  const checking = verifyRestore(data, ctrl.signal)
  ctrl.abort()
  await expect(checking).rejects.toMatchObject({ name: 'AbortError' })
  await new Promise((resolve) => setTimeout(resolve, 5))
  expect(posted).not.toHaveBeenCalled()
  expect(ended).toHaveBeenCalledTimes(1)
  expect(runs[398].inputs[0]).not.toBe(runs[399].inputs[0])
})

it('未托管的可变内容不能在发送中途串改相邻凭据，即使外层数组只读', async () => {
  const data = blank()
  const runs = Array.from({ length: 257 }, (_, i) => ({
    id: 'prior-' + i,
    inputs: Array.from({ length: 256 }, (_, j) => ['r' + j, 0, j]),
  }))
  Object.freeze(runs)
  data.validationRuns = runs
  const sent: number[] = []
  vi.stubGlobal(
    'Worker',
    class {
      onmessage?: (e: { data: { kind: 'verified' } }) => void
      postMessage(job: { data: { validationRuns: typeof runs } }) {
        for (const i of [0, 1, 255, 256])
          sent.push(Number(job.data.validationRuns[i].inputs[0][1]))
        this.onmessage?.({ data: { kind: 'verified' } })
      }
      terminate() {}
    },
  )
  const job = verifyRestore(data)
  runs[0].inputs[0][1] = 9
  runs[256].inputs[0][1] = 8
  await job
  expect(sent).toEqual([0, 0, 0, 0])
})
