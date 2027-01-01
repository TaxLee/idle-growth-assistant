// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { StrictMode } from 'react'
import { Link, MemoryRouter } from 'react-router'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Session, useApp, useFields } from '../../app/context'
import * as files from '../../app/files'
import type { Observation } from '../../domain/model'
import { SkinProvider } from '../skins'
import Settings from '../settings'

function Recorder() {
  const { save, snapshot, slot, line, busy, data, flash } = useApp()
  const { fields, set } = useFields('calculator')
  const add = async (level: string, minute: number) => {
    const row: Observation = {
      source: 'manual',
      level,
      sequence: 0,
      id: 'measurement-' + minute,
      time: {
        timestamp: Date.UTC(2026, 10, 18, 2, minute),
        timeZone: 'Asia/Shanghai',
        precision: 'minute',
      },
      playerId: '00019',
    }
    const current = data.observations.find((o) => o.id === row.id)
    try {
      await save({ type: 'put', fact: current ? { ...current, level } : row })
    } catch (error) {
      flash(files.problem(error), true)
    }
  }
  return (
    <>
      <button disabled={busy} onClick={() => add('10', 0)}>
        首笔
      </button>
      <button disabled={busy} onClick={() => add('12', 30)}>
        第二笔
      </button>
      <button disabled={busy} onClick={() => add('11', 30)}>
        纠错
      </button>
      <input
        aria-label="模拟使用中的目标"
        value={fields.goal ?? ''}
        onChange={(e) => set('goal', e.currentTarget.value)}
      />
      <output aria-label="核对结果">
        {[
          slot,
          snapshot.generation,
          snapshot.revision,
          data.observations.length,
          line.intervals[0]?.delta,
          line.intervals[0]?.perHour,
        ].join('/')}
      </output>
    </>
  )
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  sessionStorage.clear()
  localStorage.clear()
})

it('真实会话跨档回读和重复合并保留原始修订、时区、来源顺序及各档草稿', async () => {
  const download = vi.spyOn(files, 'download').mockImplementation(() => {})
  const input = () => screen.getByLabelText<HTMLInputElement>('模拟使用中的目标')
  const picker = () => screen.getByLabelText<HTMLSelectElement>('当前档位')
  const action = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
  const result = () => screen.getByLabelText('核对结果').textContent
  function selectBackup() {
    fireEvent.change(screen.getByLabelText('选择备份文件'), {
      target: { files: [new File([''], '备份.json')] },
    })
  }
  render(
    <StrictMode>
      <MemoryRouter initialEntries={['/settings#backup']}>
        <Session tutorial={() => {}}>
          <SkinProvider>
            <Link to="/settings#storage">切换档位</Link>
            <Recorder />
            <Settings />
          </SkinProvider>
        </Session>
      </MemoryRouter>
    </StrictMode>,
  )
  await screen.findByLabelText('当前档位')
  action('首笔')
  await waitFor(() => expect(result()).toBe('1/0/1/1//'))
  action('第二笔')
  await waitFor(() => expect(result()).toBe('1/0/2/2/728/1456'))
  action('纠错')
  await waitFor(() => expect(result()).toBe('1/0/3/2/331/662'))
  fireEvent.change(input(), { target: { value: '第一档输入' } })
  action('导出 JSON 备份')
  await screen.findByText(/备份已生成/)
  const content = download.mock.calls[0]?.[1]
  if (typeof content !== 'string') throw Error('未取得文件内容')
  const json = JSON.parse(content)
  expect(json.observations[1].revisions[0].row.level).toBe('12')
  expect(json.drafts.calculator).toContain('第一档输入')
  vi.spyOn(files, 'readText').mockResolvedValue(content)
  fireEvent.change(picker(), { target: { value: '2' } })
  await waitFor(() => expect(result()).toBe('2/0/0/0//'))
  await waitFor(() => expect(document.activeElement).toBe(picker()))
  expect(input().value).toBe('')
  selectBackup()
  await screen.findByText(/新增 2 条/)
  expect(result()).toBe('2/0/0/0//')
  action('确认恢复')
  await waitFor(() => expect(result()).toBe('2/1/1/2/331/662'))
  expect(input().value).toBe('第一档输入')
  action('导出 JSON 备份')
  await screen.findByText(/备份已生成/)
  const restored = download.mock.calls[1]?.[1]
  expect(typeof restored === 'string' && JSON.parse(restored)).toEqual(json)
  const generated = document.querySelector('time')?.dateTime
  expect(generated).toBeTruthy()
  fireEvent.change(screen.getByLabelText('恢复方式'), { target: { value: 'merge' } })
  selectBackup()
  await screen.findByText(/无需改动|合并后本档没有变化/)
  expect(screen.queryByRole('button', { name: '确认恢复' })).toBeNull()
  action('关闭')
  expect(result()).toBe('2/1/1/2/331/662')
  expect(document.querySelector('time')?.dateTime).toBe(generated)
  fireEvent.click(screen.getByRole('link', { name: '本地备份' }))
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: '本地备份' })),
  )
  fireEvent.click(screen.getByRole('link', { name: '切换档位' }))
  await waitFor(() => expect(document.activeElement).toBe(picker()))
  fireEvent.change(input(), { target: { value: '第二档的新目标' } })
  fireEvent.change(picker(), { target: { value: '1' } })
  await waitFor(() => expect(result()).toBe('1/0/3/2/331/662'))
  await waitFor(() => expect(document.activeElement).toBe(picker()))
  expect(input().value).toBe('第一档输入')
})
