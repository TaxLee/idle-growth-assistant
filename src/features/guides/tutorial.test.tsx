// @vitest-environment jsdom
import { webcrypto } from 'node:crypto'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import Tutorial from '../tutorial'
import * as examples from './example'

function Stage({ kind }: { kind: 'practice' | 'tour' }) {
  const [open, setOpen] = useState(false)
  const location = useLocation()
  return (
    <>
      <span>{location.pathname + location.hash}</span>
      <label>
        观测等级
        <input id="calculator-level" defaultValue="5678" />
      </label>
      <button onClick={() => setOpen(true)}>打开教程</button>
      {open && <Tutorial kind={kind} onClose={() => setOpen(false)} />}
    </>
  )
}

const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const mount = (kind: 'practice' | 'tour', route = '/calculator') => {
  render(
    <MemoryRouter initialEntries={[route]}>
      <Stage kind={kind} />
    </MemoryRouter>,
  )
  screen.getByText('打开教程').focus()
  click('打开教程')
}
beforeEach(() => {
  if (!crypto.subtle) vi.stubGlobal('crypto', webcrypto)
  vi.stubGlobal('indexedDB', { open: vi.fn(), deleteDatabase: vi.fn() })
  vi.stubGlobal('fetch', vi.fn())
  if (!HTMLDialogElement.prototype.showModal)
    Object.assign(HTMLDialogElement.prototype, {
      showModal(this: HTMLDialogElement) {
        this.open = true
      },
      close(this: HTMLDialogElement) {
        this.open = false
      },
    })
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw Error('练习不能写入档位')
  })
})
afterEach(() => {
  cleanup()
  expect(indexedDB.open).not.toHaveBeenCalled()
  expect(indexedDB.deleteDatabase).not.toHaveBeenCalled()
  expect(fetch).not.toHaveBeenCalled()
  expect(Storage.prototype.setItem).not.toHaveBeenCalled()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('快速上手只在弹窗内试算，退回可修改，退出再进从第一步开始', async () => {
  mount('practice')
  const draft = screen.getByLabelText<HTMLInputElement>('观测等级')
  click('下一步')
  const field = screen.getByLabelText('练习等级')
  expect(document.activeElement).toBe(field)
  fireEvent.change(field, { target: { value: '0' } })
  click('看看变化')
  expect(screen.getByRole('alert').textContent).toContain('正整数')
  fireEvent.change(field, { target: { value: '980000' } })
  click('看看变化')
  expect(screen.getByRole('dialog').textContent).toContain('2 小时升了 16 万级')
  click('上一步')
  fireEvent.change(screen.getByLabelText('练习等级'), { target: { value: '1000000' } })
  click('看看变化')
  expect(screen.getByRole('dialog').textContent).toContain('已达到')
  click('退出练习')
  expect(draft.value).toBe('5678')
  expect(document.activeElement).toBe(screen.getByText('打开教程'))
  click('打开教程')
  click('下一步')
  expect(screen.getByLabelText<HTMLInputElement>('练习等级').value).toBe('980000')
  click('看看变化')
  click('开始记录我的成长')
  await waitFor(() => expect(document.activeElement).toBe(draft))
  expect(draft.value).toBe('5678')
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('从其他页面完成练习后，只有主动选择开始记录才去个人输入', () => {
  mount('practice', '/overview')
  click('下一步')
  click('看看变化')
  expect(screen.getByText('/overview')).toBeTruthy()
  click('开始记录我的成长')
  expect(screen.getByText('/calculator#observation')).toBeTruthy()
})

it('十步只读示例与 17 轮实测可离线浏览，不展示案例写入控件', async () => {
  mount('tour')
  const dialog = screen.getByRole('dialog', { name: '使用教程' })
  await within(dialog).findByText('用战斗截图记下这次收益')
  const cases = [
    '识别战斗截图',
    '修正上次',
    '17,800',
    '第 17 轮',
    '71 小时',
    '13,621,295 级',
    '18,540,110 级',
    '搜索期限',
    '按日程合计',
    '导出 JSON 备份',
  ]
  for (const [step, text] of cases.entries()) {
    expect(dialog.textContent).toContain('第 ' + (step + 1) + ' / 10 步')
    expect(dialog.textContent).toContain(text)
    expect(dialog.querySelectorAll('input:not([readonly])')).toHaveLength(0)
    if (step === 5) expect(dialog.textContent).toContain('本轮预测')
    if (step === 4) {
      expect(dialog.textContent).toContain('成长回顾')
      fireEvent.click(within(dialog).getByText('查看 17 轮实测'))
      expect(dialog.querySelectorAll('tbody tr')).toHaveLength(17)
    }
    click(step === 9 ? '完成教程' : '下一步')
  }
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getByLabelText<HTMLInputElement>('观测等级').value).toBe('5678')
  expect(document.activeElement).toBe(screen.getByText('打开教程'))
})

it('可按章节跳转、回退和提前退出', async () => {
  mount('tour')
  const selector = await screen.findByRole('combobox', { name: '选择教程章节' })
  const chapter = within(selector).getByRole<HTMLOptionElement>('option', { name: '成长预测' })
  fireEvent.change(selector, { target: { value: chapter.value } })
  expect(screen.getByText('第 6 / 10 步')).toBeTruthy()
  click('上一步')
  expect(screen.getByText('第 5 / 10 步')).toBeTruthy()
  click('退出教程')
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('中途取消只关闭弹窗，重新打开不保留先前进度', async () => {
  mount('tour', '/settings')
  await screen.findByText('第 1 / 10 步')
  click('下一步')
  fireEvent(
    screen.getByRole('dialog'),
    new Event('cancel', { bubbles: false, cancelable: true }),
  )
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(document.activeElement).toBe(screen.getByText('打开教程'))
  expect(screen.getByText('/settings')).toBeTruthy()
  click('打开教程')
  await screen.findByText('第 1 / 10 步')
})

it('示例载入失败时给出重试，并在原页面重新开始', async () => {
  vi.spyOn(examples, 'authorTimeline').mockRejectedValueOnce(new Error('示例数据缺失'))
  mount('tour', '/settings')
  expect((await screen.findByRole('alert')).textContent).toContain('示例数据缺失')
  click('重试')
  await screen.findByText('第 1 / 10 步')
  click('退出教程')
  expect(screen.getByText('/settings')).toBeTruthy()
})
