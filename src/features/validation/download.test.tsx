// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { download } from '../../app/files'
import { blank } from '../../domain/model'
import { replayReport, validationFile } from '../../domain/validation'
import { Report } from './Report'

vi.mock('../../app/files', () => ({
  download: vi.fn(),
  problem: (error: Error) => error.message,
}))

const start = Date.parse('2026-12-12T00:00:00+08:00')
const zone = 'Asia/Shanghai'
function replay(size: number) {
  const history = blank()
  for (let i = 0; i < size; i++) {
    const timestamp = start + i * 3_600_000
    history.observations.push({
      source: 'manual',
      sequence: 1,
      id: 'private-' + i,
      playerId: '008私密',
      note: '不应导出',
      time: { timestamp, timeZone: zone, precision: 'second' },
      firstKnownAt: timestamp,
      level: String(1 + 1000 * i),
    })
  }
  return replayReport(history, start + size * 3_600_000)
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.clearAllMocks()
  vi.useRealTimers()
})
async function finish() {
  await act(async () => {
    await vi.runAllTimersAsync()
  })
}

it('在小字符串上限下仍能完整导出，单个起点的学习依据也分批写入', async () => {
  const data = replay(4)
  const latest = data.origins.at(-1)!
  latest.learning = Array.from({ length: 6_000 }, () => latest.learning[0])
  const original = validationFile(data, 'json')
  const expected = JSON.parse(original)
  render(<Report data={data} zone={zone} refresh={vi.fn()} />)
  const button = screen.getByRole('button', { name: '导出 JSON 报告' })
  const stringify = JSON.stringify
  const guard = vi.spyOn(JSON, 'stringify').mockImplementation((value) => {
    const text = stringify(value)
    if (text?.length > 65_536) throw new RangeError('Invalid string length')
    return text
  })
  try {
    expect(() => validationFile(data, 'json')).toThrow('Invalid string length')
    fireEvent.click(button)
    await finish()
  } finally {
    guard.mockRestore()
  }
  expect(download).toHaveBeenCalledOnce()
  const [name, blob] = vi.mocked(download).mock.calls[0]
  expect(name).toBe('预测验证-历史回放-2026-12-12.json')
  if (typeof blob === 'string') throw new Error('报告应按块写入 Blob')
  expect(blob.type).toBe('application/json;charset=utf-8')
  expect(blob.size).toBeGreaterThan(512 * 1024)
  const json = await blob.text()
  expect(json).not.toMatch(/private-|008私密|不应导出/)
  expect(JSON.parse(json)).toEqual(expected)
  expect(json.length).toBeLessThan(original.length / 2)
})

it('取消后可立即重试，切换筛选、换档或关闭不会触发旧下载', async () => {
  const data = replay(4)
  const latest = data.origins.at(-1)!
  latest.learning = Array.from({ length: 12_000 }, () => latest.learning[0])
  const writes: number[] = []
  vi.stubGlobal(
    'Blob',
    class extends Blob {
      constructor(parts: BlobPart[], options?: BlobPropertyBag) {
        super(parts, options)
        writes.push(this.size)
      }
    },
  )
  const view = render(<Report data={data} zone={zone} refresh={vi.fn()} />)
  const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
  click('导出 JSON 报告')
  expect(writes).toEqual([])
  await act(async () => {
    vi.advanceTimersToNextTimer()
    await Promise.resolve()
  })
  expect(writes).toHaveLength(1)
  expect(writes[0]).toBeGreaterThan(0)
  expect(writes[0]).toBeLessThan(640 * 1024)
  expect(download).not.toHaveBeenCalled()
  expect(screen.getByRole('status').textContent).toContain('正在')
  click('取消导出')
  expect(screen.getByRole('status').textContent).toContain('已取消')
  click('导出 CSV 报告')
  await finish()
  expect(download).toHaveBeenCalledOnce()
  expect(vi.mocked(download).mock.calls[0][0]).toMatch(/\.csv$/)
  click('导出 JSON 报告')
  fireEvent.change(screen.getByLabelText('验证目标'), { target: { value: '1' } })
  click('导出 CSV 报告')
  view.rerender(<Report data={replay(3)} zone={zone} refresh={vi.fn()} />)
  click('导出 JSON 报告')
  view.unmount()
  await finish()
  expect(download).toHaveBeenCalledOnce()
})
