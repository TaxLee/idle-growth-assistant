// @vitest-environment jsdom
import { webcrypto } from 'node:crypto'
import { useState } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest'
import { blank, type Snapshot } from '../domain/model'
import {
  cancelRefresh,
  offlineStatus,
  protect,
  requestRefresh,
  startOffline,
} from '../offline/client'
import TextTransfer from './transfer'

const snapshot: Snapshot = { slot: '1', generation: 1, revision: 1, data: blank() }
const save = vi.fn(async () => ({ added: 1, skipped: 0 }))
vi.mock('../app/context', () => ({
  useFields: () => {
    const [fields, replace] = useState<Record<string, string>>({})
    return {
      fields,
      replace,
      patch: (patch: Record<string, string>) => replace({ ...fields, ...patch }),
    }
  },
  useApp: () => ({
    slot: '1',
    data: snapshot.data,
    snapshot,
    asOf: Date.parse('2026-12-01T10:00:00+08:00'),
    busy: false,
    save,
  }),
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

// Leave an unrelated operation running as the final guard. That exercises the real
// update queue and avoids ever attempting a navigation in jsdom.
let release: (() => void) | undefined
function queueRefresh() {
  act(() => {
    requestRefresh()
    release = protect('另一项操作')
  })
  expect(offlineStatus().waitingFor).toBe('历史导入')
}
afterEach(() => {
  cancelRefresh()
  release?.()
  release = undefined
  cleanup()
  vi.clearAllMocks()
})
afterAll(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

const open = () =>
  render(
    <MemoryRouter>
      <TextTransfer />
    </MemoryRouter>,
  )
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name })
const content = '2026.10.10\n12:00 123'
const field = () => screen.getByLabelText<HTMLTextAreaElement>('历史文本')
function paste() {
  fireEvent.paste(field(), { clipboardData: { getData: () => content } })
}
async function preview() {
  fireEvent.click(button('预览导入'))
  await screen.findByRole('region', { name: '导入预览' })
}

it('粘贴至预览期间刷新等待，取消预览保留文本，明确清空后方可继续更新', async () => {
  open()
  paste()
  queueRefresh()
  await preview()
  expect(offlineStatus().waitingFor).toBe('历史导入')
  fireEvent.click(button('返回修改'))
  expect(field().value).toBe(content)
  expect(offlineStatus().waitingFor).toBe('历史导入')
  fireEvent.click(button('清空文本'))
  expect(offlineStatus().waitingFor).toBe('另一项操作')
  expect(save).not.toHaveBeenCalled()
  expect(snapshot.data).toEqual(blank())
})

it('确认写入成功后更新可继续，仍显示原文不会长期阻止刷新', async () => {
  open()
  paste()
  await preview()
  queueRefresh()
  fireEvent.click(button('确认导入'))
  await screen.findByText(/导入完成/)
  expect(field().value).toBe(content)
  expect(offlineStatus().waitingFor).toBe('另一项操作')
})

it('失败撤销刷新请求并保留预览，明确放弃会清空并解除保护', async () => {
  open()
  paste()
  await preview()
  queueRefresh()
  save.mockRejectedValueOnce(new Error('写入未完成'))
  fireEvent.click(button('确认导入'))
  await screen.findByRole('alert')
  expect(offlineStatus().pending).toBe(false)
  expect(field().value).toBe(content)
  release?.()
  queueRefresh()
  fireEvent.click(button('返回修改'))
  fireEvent.click(button('清空文本'))
  expect(field().value).toBe('')
  expect(offlineStatus().waitingFor).toBe('另一项操作')
})

it('文件读取开始即等待，离开页面释放，迟到结果不会锁住刷新', async () => {
  const view = open()
  const file = new File([], '记录.txt')
  let done!: (result: ArrayBuffer) => void
  file.arrayBuffer = () =>
    new Promise((resolve) => {
      done = resolve
    })
  fireEvent.change(screen.getByLabelText('选择历史文件'), { target: { files: [file] } })
  queueRefresh()
  view.unmount()
  expect(offlineStatus().waitingFor).toBe('另一项操作')
  await act(async () => done(new TextEncoder().encode(content).buffer))
  expect(offlineStatus().waitingFor).toBe('另一项操作')
  expect(save).not.toHaveBeenCalled()
})

it('更新请求落在确认与落盘之间时继续保护，保存结束才放行', async () => {
  open()
  paste()
  await preview()
  let complete!: () => void
  const writing = new Promise<void>((resolve) => {
    complete = resolve
  })
  save.mockImplementationOnce(async () => {
    await writing
    return { added: 1, skipped: 0 }
  })
  fireEvent.click(button('确认导入'))
  queueRefresh()
  expect(button('返回修改').disabled).toBe(true)
  await act(async () => complete())
  expect(offlineStatus().waitingFor).toBe('另一项操作')
  expect(save).toHaveBeenCalledTimes(1)
})

it('用新输入替换正在读取的文件后继续等待，同一输入跨时区改动也不释放', async () => {
  open()
  const file = new File([], '记录.txt')
  let finish!: (buffer: ArrayBuffer) => void
  file.arrayBuffer = () =>
    new Promise((resolve) => {
      finish = resolve
    })
  fireEvent.change(screen.getByLabelText('选择历史文件'), { target: { files: [file] } })
  queueRefresh()
  fireEvent.change(field(), { target: { value: content } })
  await act(async () => finish(new TextEncoder().encode('坏行').buffer))
  fireEvent.change(screen.getByLabelText('历史时区'), { target: { value: 'UTC' } })
  expect(offlineStatus().waitingFor).toBe('历史导入')
  expect(field().value).toBe(content)
  await preview()
  fireEvent.click(button('返回修改'))
  fireEvent.click(button('清空文本'))
  expect(offlineStatus().waitingFor).toBe('另一项操作')
  expect(save).not.toHaveBeenCalled()
})
