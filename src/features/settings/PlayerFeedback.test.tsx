// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { PlayerFeedback } from './PlayerFeedback'

const gate = vi.hoisted(() => ({ release: vi.fn(), hold: vi.fn() }))
vi.mock('../../offline/client', () => ({
  protect: () => {
    gate.hold()
    return gate.release
  },
}))

afterEach(() => {
  cleanup()
  sessionStorage.clear()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})
it('点击前只准备邮件草稿，换档、重置后隔离，本档重开保留类型和原文', () => {
  const original = ' A+B & C#1？\n涨了 100% '
  const props = { slot: '2' as const, generation: 4, version: '2030-01-02.3' }
  const { unmount } = render(<PlayerFeedback {...props} />)
  expect(screen.getByText('问题反馈与改进建议').closest('details')?.open).toBe(false)
  fireEvent.click(screen.getByText('问题反馈与改进建议'))
  fireEvent.change(screen.getByLabelText('反馈内容'), { target: { value: original } })
  fireEvent.change(screen.getByLabelText('反馈类型'), { target: { value: '改进建议' } })
  const link = screen.getByRole<HTMLAnchorElement>('link', { name: '打开邮件草稿' })
  const url = new URL(link.href)
  expect(url.protocol).toBe('mailto:')
  expect(url.pathname).toBe('shuijinli@outlook.com')
  expect(url.searchParams.get('subject')).toContain(props.version)
  expect(url.searchParams.get('subject')).toContain('改进建议')
  expect(url.searchParams.get('body')?.replaceAll('\r\n', '\n')).toEqual(original)
  unmount()
  const second = render(<PlayerFeedback {...props} slot="3" />)
  expect(screen.getByLabelText<HTMLTextAreaElement>('反馈内容').value).toBe('')
  second.unmount()
  const reset = render(<PlayerFeedback {...props} generation={5} />)
  expect(screen.getByLabelText<HTMLTextAreaElement>('反馈内容').value).toBe('')
  reset.unmount()
  render(<PlayerFeedback {...props} />)
  expect(screen.getByText('问题反馈与改进建议').closest('details')?.open).toBe(true)
  expect(screen.getByLabelText<HTMLTextAreaElement>('反馈内容').value).toEqual(original)
  expect(screen.getByLabelText<HTMLSelectElement>('反馈类型').value).toEqual('改进建议')
})
it('无法保存时提示、保留文本、保护更新并可重试，剪贴板不可用仍能手动复制', async () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
    throw Error('已满')
  })
  render(<PlayerFeedback slot="1" generation={0} version="测试" />)
  expect(screen.getByText('问题反馈与改进建议').closest('details')?.open).toBe(false)
  fireEvent.click(screen.getByText('问题反馈与改进建议'))
  fireEvent.change(screen.getByLabelText('反馈内容'), { target: { value: '需要保留' } })
  expect(gate.hold).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: '重试保存反馈草稿' }))
  expect(gate.release).toHaveBeenCalledTimes(1)
  expect(screen.getByLabelText<HTMLTextAreaElement>('反馈内容').value).toBe('需要保留')
  fireEvent.click(screen.getByRole('button', { name: '复制 QQ 号' }))
  expect((await screen.findByRole('status')).textContent).toContain('手动复制')
  expect(screen.getByText('361875293')).toBeDefined()
})
