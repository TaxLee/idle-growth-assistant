// @vitest-environment jsdom
import { webcrypto } from 'node:crypto'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { blank, type Journal, type Snapshot } from '../../domain/model'
import * as jobs from './jobs'
import { parseText } from '../../domain/text'
import { decodeBackup, encodeBackup } from '../../domain/archive'
import { StorageSettings } from './StorageSettings'

const api = vi.hoisted(() => ({
  download: vi.fn(),
  readText: vi.fn(),
  flash: vi.fn(),
  switchSlot: vi.fn(),
  run: vi.fn(),
  markBackup: vi.fn(),
  save: vi.fn(),
  release: vi.fn(),
  protect: vi.fn(),
}))
const state = (data = blank()): Snapshot => ({ slot: '2', revision: 5, generation: 1, data })
let slot = state()
vi.mock('../../app/context', () => ({
  useApp: () => ({
    ...api,
    snapshot: slot,
    data: slot.data,
    slot: slot.slot,
    busy: false,
    flush: async () => slot,
  }),
}))
vi.mock('../../app/files', () => ({
  ...api,
  problem: (error: unknown) => (error instanceof Error ? error.message : '文件错误'),
}))
vi.mock('../../offline/client', () => ({ protect: api.protect }))

// jsdom currently has dialog elements but does not implement their modal methods.
HTMLDialogElement.prototype.showModal ??= function () {
  this.open = true
}
HTMLDialogElement.prototype.close ??= function () {
  this.open = false
}

beforeEach(() => {
  slot = state()
  api.protect.mockReturnValue(api.release)
  api.run.mockImplementation(
    async (
      expected: Snapshot,
      change: (draft: Journal) => void,
      options?: { reset?: boolean; restore?: boolean },
    ) => {
      const next = options?.reset || options?.restore ? blank() : structuredClone(expected.data)
      change(next)
      slot = { ...expected, data: next }
      return slot
    },
  )
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

function mount(hash = '') {
  return render(
    <MemoryRouter initialEntries={['/settings' + hash]}>
      <StorageSettings />
    </MemoryRouter>,
  )
}
function file(name = '我的记录.json') {
  fireEvent.change(screen.getByLabelText('选择备份文件'), {
    target: { files: [new File([''], name)] },
  })
}
function example() {
  const data = blank('UTC')
  for (const [index, level] of ['10', '11'].entries()) {
    data.observations.push({
      id: 'row' + index,
      level,
      sequence: index,
      source: 'manual',
      playerId: '00017',
      time: { precision: 'minute', timeZone: 'UTC', timestamp: index * 1800000 },
    })
  }
  data.drafts.calculator = '{"target.attack":"33333"}'
  return data
}
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name })

it('从备份入口直接到达标题，先核对档位、身份、草稿和时区，明确确认才换代', async () => {
  api.readText.mockResolvedValue(encodeBackup(example()))
  mount('#backup')
  await waitFor(() => expect(document.activeElement?.textContent).toBe('本地备份'))
  file()
  const panel = await screen.findByRole('region', { name: '恢复预览' })
  expect(panel.textContent).toMatch(/档位 2/)
  expect(panel.textContent).toContain('00017')
  expect(panel.textContent).toContain('新增 2 条')
  expect(panel.textContent).toContain('请先保存并关闭同档的其他页面')
  expect(panel.textContent).toContain('1 项输入、草稿和页面设置')
  expect(panel.textContent).toMatch(/Asia\/Shanghai.*UTC/)
  expect(api.run).not.toHaveBeenCalled()
  const expected = slot
  fireEvent.click(button('确认恢复'))
  await waitFor(() =>
    expect(api.run).toHaveBeenCalledWith(expected, expect.any(Function), { restore: true }),
  )
  expect(slot.data).toEqual(example())
})
it('已有记录时拒绝空档恢复，切为合并重新预检且相同内容不重置', async () => {
  slot = state(example())
  api.readText.mockResolvedValue(encodeBackup(slot.data))
  mount()
  file()
  await screen.findByText(/请选择空档或合并/)
  expect(screen.queryByRole('button', { name: '确认恢复' })).toBeNull()
  fireEvent.change(screen.getByLabelText('恢复方式'), { target: { value: 'merge' } })
  await screen.findByText(/内容与本档一致/)
  expect(screen.queryByText(/时区从/)).toBeNull()
  expect(screen.queryByRole('button', { name: '确认恢复' })).toBeNull()
  fireEvent.click(button('关闭'))
  expect(screen.queryByRole('region', { name: '恢复预览' })).toBeNull()
  expect(api.readText).toHaveBeenCalledTimes(1)
  expect(api.run).not.toHaveBeenCalled()
})
it('读取期间取消再换文件，旧文件晚到也不能夺回预览', async () => {
  let finish!: (text: string) => void
  const slow = new Promise<string>((resolve) => {
    finish = resolve
  })
  api.readText.mockResolvedValueOnce(slow).mockResolvedValueOnce(encodeBackup(blank()))
  mount()
  file('旧档.json')
  await waitFor(() => expect(api.readText).toHaveBeenCalledTimes(1))
  fireEvent.click(button('取消读取'))
  file('新档.json')
  const panel = await screen.findByRole('region', { name: '恢复预览' })
  finish(encodeBackup(example()))
  await slow
  expect(panel.textContent).toContain('新档.json')
  expect(panel.textContent).not.toContain('旧档.json')
  expect(api.run).not.toHaveBeenCalled()
})
it('跨页只改草稿也会拦住过期恢复', async () => {
  api.readText.mockResolvedValue(encodeBackup(example()))
  mount()
  file()
  await screen.findByRole('region', { name: '恢复预览' })
  slot = { ...slot, data: { ...blank(), drafts: { entry: '{"new":"本地改动"}' } } }
  fireEvent.click(button('确认恢复'))
  await screen.findByText(/已变化|已更新/)
  expect(api.run).not.toHaveBeenCalled()
})
it('下载异常或文件校验失败不标记成功，完整导出才登记', async () => {
  mount()
  api.download.mockImplementationOnce(() => {
    throw Error('下载失败')
  })
  fireEvent.click(button('导出 JSON 备份'))
  await screen.findByText(/下载失败/)
  expect(api.markBackup).not.toHaveBeenCalled()
  expect(api.run).not.toHaveBeenCalled()
  fireEvent.click(button('导出 JSON 备份'))
  await waitFor(() => expect(api.markBackup).toHaveBeenCalledWith(slot))
  expect(api.download).toHaveBeenCalledTimes(2)
  expect(api.markBackup.mock.invocationCallOrder[0]).toBeGreaterThan(
    api.download.mock.invocationCallOrder[1],
  )
})
it('先备份并退出只下载完整文件，不会清空当前档', async () => {
  slot = state(example())
  mount()
  if (!screen.getByText('危险操作').closest('details')?.open)
    fireEvent.click(screen.getByText('危险操作'))
  fireEvent.click(button('重置当前档'))
  const dialog = await screen.findByRole('dialog', { name: '重置档位 2？' })
  expect(dialog.textContent).toContain('2 条')
  fireEvent.click(within(dialog).getByRole('button', { name: '先备份并退出' }))
  await waitFor(() => expect(api.download).toHaveBeenCalledTimes(1))
  expect(api.markBackup).toHaveBeenCalledTimes(1)
  expect(api.markBackup).toHaveBeenCalledWith(slot)
  expect(api.run).not.toHaveBeenCalled()
  expect(slot.data).toEqual(example())
  expect(screen.queryByRole('dialog')).toBeNull()
})
it('跨页变更草稿后不能用之前的重置确认', async () => {
  slot = state(example())
  mount()
  if (!screen.getByText('危险操作').closest('details')?.open)
    fireEvent.click(screen.getByText('危险操作'))
  fireEvent.click(button('重置当前档'))
  await screen.findByRole('dialog')
  slot = { ...slot, data: { ...slot.data, drafts: {} } }
  fireEvent.click(button('确认重置档位 2'))
  await screen.findByText(/重置已取消/)
  expect(api.run).not.toHaveBeenCalled()
  expect(slot.data.observations).toHaveLength(2)
})
it('时区只在保存时写入本档', async () => {
  mount()
  fireEvent.click(screen.getByText('默认时区'))
  fireEvent.change(screen.getByLabelText('默认历史与显示时区'), { target: { value: 'UTC' } })
  expect(api.save).not.toHaveBeenCalled()
  fireEvent.click(button('保存默认时区'))
  await waitFor(() =>
    expect(api.save).toHaveBeenCalledWith({ type: 'zone', timeZone: 'UTC' }, slot),
  )
})

it('旧版兼容导出和诊断数据均不能代替本档备份时间', async () => {
  slot = state(example())
  mount()
  fireEvent.click(screen.getByText('旧版兼容与诊断'))
  fireEvent.click(button('导出旧版兼容 JSON（v14）'))
  const result = await screen.findByText(/已生成旧版兼容文件/)
  expect(result.closest('details')).toBe(screen.getByText('旧版兼容与诊断').closest('details'))
  expect(JSON.parse(api.download.mock.calls[0][1]).schemaVersion).toBe(14)
  fireEvent.click(button('导出原始数据（未校验）'))
  await screen.findByText(/已导出本页能读取的原始数据/)
  const raw = JSON.parse(api.download.mock.calls[1][1])
  expect(raw.schemaVersion).toBeUndefined()
  expect(raw.data).toEqual(slot.data)
  expect(api.run).not.toHaveBeenCalled()
})

it('发现本档损坏时不开放清空确认，可以导出未经校验的原始数据', async () => {
  slot = state(example())
  slot.data.observations[0].level = '0'
  mount()
  if (!screen.getByText('危险操作').closest('details')?.open)
    fireEvent.click(screen.getByText('危险操作'))
  fireEvent.click(button('重置当前档'))
  await screen.findByRole('alert')
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(api.run).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('旧版兼容与诊断'))
  fireEvent.click(button('导出原始数据（未校验）'))
  await screen.findByText(/已导出本页能读取的原始数据/)
  expect(JSON.parse(api.download.mock.calls[0][1]).data).toEqual(slot.data)
})

it('不同玩家即使只差前导零也不显示确认按钮', async () => {
  const second = example()
  for (const row of second.observations) row.playerId = '17'
  slot = state(example())
  api.readText.mockResolvedValue(encodeBackup(second))
  mount()
  fireEvent.change(screen.getByLabelText('恢复方式'), { target: { value: 'merge' } })
  file()
  expect((await screen.findByRole('alert')).textContent).toMatch(/玩家 ID/)
  expect(screen.queryByRole('button', { name: '确认恢复' })).toBeNull()
  expect(api.run).not.toHaveBeenCalled()
})

it('重置需明确确认，取消后无写入，确认后只对本档提交一次', async () => {
  slot = state(example())
  const initial = slot
  mount()
  if (!screen.getByText('危险操作').closest('details')?.open)
    fireEvent.click(screen.getByText('危险操作'))
  fireEvent.click(button('重置当前档'))
  await screen.findByRole('dialog')
  fireEvent.click(button('取消'))
  expect(api.run).not.toHaveBeenCalled()
  if (!screen.getByText('危险操作').closest('details')?.open)
    fireEvent.click(screen.getByText('危险操作'))
  fireEvent.click(button('重置当前档'))
  await screen.findByRole('dialog')
  fireEvent.click(button('确认重置档位 2'))
  await waitFor(() =>
    expect(api.run).toHaveBeenCalledWith(initial, expect.any(Function), { reset: true }),
  )
  expect(api.run).toHaveBeenCalledTimes(1)
  expect(slot.data).toEqual(blank())
})

it('两档分别可读，合并后来源原文无法对应时不允许提交任何表', async () => {
  vi.stubGlobal('crypto', webcrypto)
  const { source, rows } = await parseText('2026.01.01\n08:00 500', 'txt', 'Asia/Shanghai')
  const peer = {
    id: 'peer',
    level: '600',
    time: rows[0].time,
    sequence: 2,
    source: 'manual' as const,
  }
  const local = {
    ...blank(),
    observations: [{ ...peer, firstKnownAt: peer.time.timestamp + 1 }],
  }
  const old = encodeBackup(
    {
      ...blank(),
      observations: [peer],
      sources: [
        { ...source, matches: [{ line: 2, recordId: peer.id, observationId: rows[0].id }] },
      ],
    },
    true,
  )
  slot = state(await decodeBackup(encodeBackup(local)))
  await expect(decodeBackup(old)).resolves.toMatchObject({ observations: [peer] })
  const before = structuredClone(slot)
  api.readText.mockResolvedValue(old)
  mount()
  fireEvent.change(screen.getByLabelText('恢复方式'), { target: { value: 'merge' } })
  file()
  await screen.findByRole('region', { name: '恢复预览' })
  const submit = screen.queryByRole('button', { name: '确认恢复' })
  if (submit) fireEvent.click(submit)
  await waitFor(() =>
    expect(screen.queryByRole('alert')?.textContent).toMatch(/来源|原文|对应/),
  )
  expect(api.run).not.toHaveBeenCalled()
  expect(api.flash).not.toHaveBeenCalled()
  expect(api.download).not.toHaveBeenCalled()
  expect(slot).toEqual(before)
})

it.each(['另一页改草稿', '取消校验', '离开设置页', '整档回读失败'])(
  '最终核对期间%s，不能继续写入或误报成功',
  async (reason) => {
    const before = structuredClone(slot)
    let complete!: () => void
    const gate = new Promise<void>((resolve) => {
      complete = resolve
    })
    const verify = vi.spyOn(jobs, 'verifyRestore').mockImplementationOnce(async () => {
      await gate
      if (reason === '整档回读失败') throw Error('模拟回读失败')
    })
    api.readText.mockResolvedValue(encodeBackup(example()))
    const view = mount()
    file()
    await screen.findByRole('region', { name: '恢复预览' })
    fireEvent.click(button('确认恢复'))
    await waitFor(() => expect(verify).toHaveBeenCalledTimes(1))
    expect(verify.mock.calls[0][0]).toEqual(example())
    expect(api.run).not.toHaveBeenCalled()
    if (reason === '另一页改草稿') {
      slot = { ...slot, data: { ...slot.data, drafts: { entry: '{"level":"90"}' } } }
      before.data.drafts = structuredClone(slot.data.drafts)
    }
    if (reason === '取消校验') fireEvent.click(button('取消校验'))
    if (reason === '离开设置页') view.unmount()
    complete()
    if (reason === '离开设置页') {
      await verify.mock.results[0].value
      expect(verify.mock.calls[0][1]?.aborted).toBe(true)
    } else if (reason === '取消校验') {
      file('下一份.json')
      await screen.findByText(/下一份.json/)
    } else {
      await screen.findByRole('alert')
    }
    expect(api.run).not.toHaveBeenCalled()
    expect(api.flash).not.toHaveBeenCalled()
    expect(api.download).not.toHaveBeenCalled()
    expect(slot).toEqual(before)
  },
)

it('校验通过后的事务只能提交一次，此时不再提供取消按钮', async () => {
  let complete!: () => void
  const gate = new Promise<void>((resolve) => {
    complete = resolve
  })
  api.run.mockImplementationOnce(async () => {
    await gate
    return slot
  })
  api.readText.mockResolvedValue(encodeBackup(example()))
  mount()
  file()
  await screen.findByRole('region', { name: '恢复预览' })
  fireEvent.click(button('确认恢复'))
  await screen.findByText('正在恢复本档…')
  expect(api.run).toHaveBeenCalledTimes(1)
  expect(screen.queryByRole('button', { name: '取消校验' })).toBeNull()
  expect(screen.queryByRole('button', { name: '确认恢复' })).toBeNull()
  expect(screen.getByLabelText<HTMLSelectElement>('当前档位').disabled).toBe(true)
  complete()
  await waitFor(() =>
    expect(api.flash).toHaveBeenCalledWith(expect.stringContaining('恢复完成')),
  )
  expect(api.run).toHaveBeenCalledTimes(1)
})

it('切换恢复方式会撤销过期检查，取消预览后不会重新显示异步结果', async () => {
  const incoming = example()
  incoming.drafts.large = '0'.repeat(512 * 1024)
  const signals: AbortSignal[] = []
  const inspect = vi
    .spyOn(jobs, 'inspectSelection')
    .mockImplementation(async (_input, _mode, signal) => {
      signals.push(signal)
      return new Promise(() => {})
    })
  vi.spyOn(jobs, 'readSelection').mockResolvedValue({
    name: '样本.json',
    incoming,
    expected: slot,
    prepared: { mode: 'empty', plan: { error: '原预览' } },
  })
  mount()
  file()
  await screen.findByText('原预览')
  const change = (value: string) =>
    fireEvent.change(screen.getByLabelText('恢复方式'), { target: { value } })
  change('merge')
  expect(await screen.findByText(/正在核对记录、草稿和预测凭据/)).toBeDefined()
  expect(screen.queryByRole('button', { name: '确认恢复' })).toBeNull()
  change('empty')
  await screen.findByText('原预览')
  expect(signals[0].aborted).toBe(true)
  change('merge')
  await waitFor(() => expect(inspect).toHaveBeenCalledTimes(2))
  fireEvent.click(button('取消'))
  expect(signals[1].aborted).toBe(true)
  expect(screen.queryByRole('region', { name: '恢复预览' })).toBeNull()
  expect(api.run).not.toHaveBeenCalled()
})

it('只新增草稿时仍可恢复，修改前必须确认', async () => {
  const incoming = blank()
  incoming.drafts.calculator = '{"target.attack":"33333"}'
  api.readText.mockResolvedValue(encodeBackup(incoming))
  mount()
  fireEvent.change(screen.getByLabelText('恢复方式'), { target: { value: 'merge' } })
  file()
  await screen.findByText(/新增 0 条/)
  expect(api.run).not.toHaveBeenCalled()
  fireEvent.click(button('确认恢复'))
  await waitFor(() => expect(slot.data.drafts.calculator).toEqual(incoming.drafts.calculator))
})
it('时区与重置默认收起，完整备份在危险操作之前', () => {
  mount()
  const zone = screen.getByText('默认时区')
  const risk = screen.getByText('危险操作')
  expect(zone.closest('details')?.open).toBe(false)
  expect(risk.closest('details')?.open).toBe(false)
  expect(
    button('导出 JSON 备份').compareDocumentPosition(risk) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy()
})
