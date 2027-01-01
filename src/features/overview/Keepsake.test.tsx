// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Keepsake } from './Keepsake'
import { picture } from './picture'
import { HOUR } from '../../domain/time'

vi.mock('./picture', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./picture')>()),
  picture: vi.fn(),
}))
const report = {
  kind: '挂机战报' as const,
  gain: 2n,
  level: 12n,
  round: 1,
  elapsed: HOUR / 2,
  powerGain: 728n,
}
const dialog = HTMLDialogElement.prototype
const original = { showModal: dialog.showModal, close: dialog.close }

beforeEach(() => {
  dialog.showModal = function () {
    this.open = true
  }
  dialog.close = function () {
    this.open = false
  }
  vi.mocked(picture).mockReset()
})
afterEach(() => {
  cleanup()
  Object.assign(dialog, original)
})

test('预览只在主动生成时编码，下载复用同一张图。关闭后恢复键盘焦点', () => {
  const png = 'data:image/png;base64,AAABBB'
  vi.mocked(picture).mockReturnValue(png)
  render(<Keepsake report={report} />)
  expect(picture).not.toHaveBeenCalled()
  const trigger = screen.getByRole('button', { name: '生成挂机战报纪念图' })
  trigger.focus()
  fireEvent.click(trigger)
  const preview = screen.getByRole('dialog', { name: '成长纪念图' })
  expect(within(preview).getByRole('img').getAttribute('src')).toBe(png)
  expect(within(preview).getByRole('img').getAttribute('alt')).toMatch(
    /10 级 → 12 级.*新增理论神力.*728/,
  )
  const download = within(preview).getByRole('link', { name: '下载 PNG 图片' })
  expect(download.getAttribute('href')).toBe(png)
  expect(download.getAttribute('download')).toBe('无限升级-挂机战报.png')
  const close = within(preview).getByRole('button', { name: '关闭' })
  close.focus()
  fireEvent.click(close)
  expect(document.activeElement).toBe(trigger)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(picture).toHaveBeenCalledTimes(1)
})
test('编码失败可取消，异常字符串和身份均不显示', () => {
  vi.mocked(picture).mockImplementation(() => {
    throw new Error('err: 玩家名张三，ID 999')
  })
  render(<Keepsake report={report} />)
  fireEvent.click(screen.getByRole('button', { name: '生成挂机战报纪念图' }))
  const preview = screen.getByRole('dialog')
  expect(within(preview).getByRole('alert').textContent).toContain('无法生成')
  expect(preview.textContent).not.toContain('张三')
  expect(within(preview).queryByRole('link')).toBeNull()
  fireEvent(preview, new Event('cancel', { bubbles: false, cancelable: true }))
  expect(screen.queryByRole('dialog')).toBeNull()
})
