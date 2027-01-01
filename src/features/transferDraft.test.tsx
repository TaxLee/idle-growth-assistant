// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { webcrypto } from 'node:crypto'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Link, Route, Routes } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import Dexie from 'dexie'
import { Session } from '../app/context'
import { dbName, openSlot } from '../storage/store'
import { decodeBackup, encodeBackup } from '../domain/archive'
import { blank } from '../domain/model'
import TextTransfer from './transfer'

beforeEach(async () => {
  vi.stubGlobal('crypto', webcrypto)
  sessionStorage.clear()
  for (const slot of ['1', '2'] as const) await Dexie.delete(dbName(slot))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
function open() {
  return render(
    <MemoryRouter initialEntries={['/import']}>
      <Session tutorial={() => {}}>
        <Routes>
          <Route
            path="/import"
            element={
              <>
                <TextTransfer />
                <Link to="/away">离开面板</Link>
              </>
            }
          />
          <Route path="/away" element={<Link to="/import">回到面板</Link>} />
        </Routes>
      </Session>
    </MemoryRouter>,
  )
}
function revisit() {
  fireEvent.click(screen.getByText('离开面板'))
  fireEvent.click(screen.getByText('回到面板'))
}
const input = () => screen.getByLabelText<HTMLTextAreaElement>('历史文本')
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name })
const raw = '\ufeffdate,time,level,note\r\n2026-10-19,12:00,100,"甲\r\n乙"'

it('旧版未确认的 CSV 草稿恢复原文、文件名、格式及独立时区，原样入档后不重复保存全文', async () => {
  const store = openSlot('1')
  try {
    const workspace = [
      ['raw', raw],
      ['format', 'csv'],
      ['fileName', '试用.csv'],
      ['zone', 'UTC'],
    ].map(([id, value]) => ({ id: 'import.' + id, value }))
    const restored = await decodeBackup(encodeBackup({ ...blank(), workspace }, true))
    await store.commit(
      await store.read(),
      (data) => Object.assign(data, restored),
      Date.now(),
      { reset: true },
    )
    open()
    await screen.findByLabelText('历史文本')
    expect(input().value).toBe(raw.replaceAll('\r\n', '\n'))
    expect(screen.getByText('试用.csv')).toBeTruthy()
    expect(screen.getByLabelText<HTMLSelectElement>('格式').value).toBe('csv')
    expect(screen.getByLabelText<HTMLInputElement>('历史时区').value).toBe('UTC')
    fireEvent.click(button('预览导入'))
    await screen.findByText('确认导入')
    fireEvent.click(button('确认导入'))
    await screen.findByText(/导入完成/)
    const saved = (await store.read()).data
    expect(saved.sources).toMatchObject([
      { rawText: raw, fileName: '试用.csv', timeZone: 'UTC' },
    ])
    expect(saved.observations).toMatchObject([{ note: '甲\r\n乙', sourceLine: 2 }])
    expect(saved.workspace).toEqual(workspace)
    expect(JSON.parse(saved.drafts.import)).toMatchObject({ sourceId: saved.sources[0].id })
    expect(JSON.parse(saved.drafts.import)).not.toHaveProperty('raw')
    expect(await decodeBackup(encodeBackup(saved))).toEqual(saved)
    revisit()
    expect(input().value).toBe(raw.replaceAll('\r\n', '\n'))
    fireEvent.click(button('清空文本'))
    revisit()
    expect(input().value).toBe('')
    await waitFor(async () =>
      expect(JSON.parse((await store.read()).data.drafts.import).raw).toBe(''),
    )
    expect((await store.read()).data.sources).toEqual(saved.sources)
  } finally {
    store.close()
  }
})

it('粘贴后立即切页保存原始 CRLF，合并快速输入，陈旧预览和授权不随草稿恢复', async () => {
  const store = openSlot('1')
  const other = openSlot('2')
  try {
    const page = open()
    await screen.findByLabelText('历史文本')
    fireEvent.change(screen.getByLabelText('格式'), { target: { value: 'csv' } })
    fireEvent.change(screen.getByLabelText('历史时区'), { target: { value: 'UTC' } })
    fireEvent.paste(input(), { clipboardData: { getData: () => raw } })
    revisit()
    expect(input().value).toBe(raw.replaceAll('\r\n', '\n'))
    fireEvent.click(button('预览导入'))
    await screen.findByText('确认导入')
    revisit()
    expect(screen.queryByText('确认导入')).toBeNull()
    await waitFor(async () => expect((await store.read()).data.drafts.import).toBeTruthy())
    const pending = await store.read()
    expect(pending.editRevision).toBe(1)
    expect(pending.revision).toBe(0)
    expect(pending.data.sources).toEqual([])
    expect(pending.data.observations).toEqual([])
    expect(JSON.parse(pending.data.drafts.import)).toMatchObject({
      raw,
      format: 'csv',
      zone: 'UTC',
    })
    expect((await other.read()).data.drafts).toEqual({})
    page.unmount()
    open()
    await screen.findByLabelText('历史文本')
    expect(input().value).toBe(raw.replaceAll('\r\n', '\n'))
    fireEvent.click(button('预览导入'))
    await screen.findByText('确认导入')
    fireEvent.click(button('确认导入'))
    await screen.findByText(/导入完成/)
    const saved = (await store.read()).data
    expect(saved.sources[0].rawText).toBe(raw)
    expect(saved.observations[0].time.timestamp).toBe(Date.UTC(2026, 9, 19, 12))
    expect(screen.queryByRole('alert')).toBeNull()
  } finally {
    store.close()
    other.close()
  }
})

it('在别页替换原文后，撤回旧确认，迟到的文件读取不能覆盖新草稿', async () => {
  const store = openSlot('1')
  try {
    const first = JSON.stringify({ raw: '2026.10.10\n12:00 11' })
    const second = JSON.stringify({ raw: '2026.10.10\n12:00 22' })
    const third = JSON.stringify({ raw: '2026.10.10\n12:00 33' })
    await store.writeDraft(0, 'import', undefined, first)
    open()
    await screen.findByLabelText('历史文本')
    fireEvent.click(button('预览导入'))
    await screen.findByText('确认导入')
    await store.writeDraft(0, 'import', first, second)
    await waitFor(() => expect(input().value).toBe(JSON.parse(second).raw))
    expect(screen.queryByText('确认导入')).toBeNull()
    const file = new File([], '过时.txt')
    let done!: (value: ArrayBuffer) => void
    file.arrayBuffer = () =>
      new Promise((resolve) => {
        done = resolve
      })
    fireEvent.change(screen.getByLabelText('选择历史文件'), { target: { files: [file] } })
    expect(button('预览导入').disabled).toBe(true)
    await store.writeDraft(0, 'import', second, third)
    await waitFor(() => expect(input().value).toBe(JSON.parse(third).raw))
    done(new TextEncoder().encode('2026.10.10\n12:00 44').buffer)
    await waitFor(() => expect(button('预览导入').disabled).toBe(false))
    expect(input().value).toBe(JSON.parse(third).raw)
    expect((await store.read()).data.drafts.import).toBe(third)
    expect((await store.read()).data.observations).toEqual([])
  } finally {
    store.close()
  }
})

it('确认后原文重读期间别页更新草稿，整笔事务回滚，保留两页输入供核对', async () => {
  const store = openSlot('1')
  try {
    open()
    await screen.findByLabelText('历史文本')
    const text = '2026.10.10\n12:00 11'
    fireEvent.paste(input(), { clipboardData: { getData: () => text } })
    fireEvent.click(button('预览导入'))
    await screen.findByText('确认导入')
    const digest = crypto.subtle.digest.bind(crypto.subtle)
    let resume!: () => void
    const wait = new Promise<void>((resolve) => {
      resume = resolve
    })
    const call = vi
      .spyOn(crypto.subtle, 'digest')
      .mockImplementationOnce(async (algorithm, content) => {
        await wait
        return digest(algorithm, content)
      })
    fireEvent.click(button('确认导入'))
    await waitFor(() => expect(call).toHaveBeenCalled())
    const prior = await store.read()
    const remote = JSON.stringify({ raw: '2026.10.10\n12:00 12' })
    await store.writeDraft(prior.generation, 'import', prior.data.drafts.import, remote)
    resume()
    await screen.findByText('读取最新草稿')
    expect(input().value).toBe(text)
    expect(screen.queryByText('确认导入')).toBeNull()
    fireEvent.click(button('读取最新草稿'))
    await waitFor(() => expect(button('预览导入').disabled).toBe(false))
    expect(input().value).toBe(JSON.parse(remote).raw)
    expect(await store.read()).toMatchObject({
      revision: 0,
      data: { drafts: { import: remote }, sources: [], observations: [] },
    })
  } finally {
    vi.restoreAllMocks()
    store.close()
  }
})
