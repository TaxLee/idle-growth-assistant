// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, it } from 'vitest'
import { Session, useApp } from '../../app/context'
import Guides from '../guides'

function ChangeSlot() {
  const { slot, switchSlot, line } = useApp()
  return (
    <button onClick={() => switchSlot(slot === '1' ? '2' : '1')}>
      档位 {slot} · {line.points.length} 条实测
    </button>
  )
}

afterEach(() => {
  cleanup()
  sessionStorage.clear()
  localStorage.clear()
})

it('离开页面立即切档，实测仍为空，检索词和分类只保留在原档', async () => {
  const open = () =>
    render(
      <MemoryRouter initialEntries={['/guides']}>
        <Session tutorial={() => {}}>
          <ChangeSlot />
          <Guides />
        </Session>
      </MemoryRouter>,
    )
  const search = () => screen.getByLabelText<HTMLInputElement>('搜索攻略')
  const category = () => screen.getByLabelText<HTMLSelectElement>('分类')
  const ready = (slot: number) => screen.findByText('档位 ' + slot + ' · 0 条实测')
  const page = open()
  const first = await ready(1)
  fireEvent.change(search(), { target: { value: '三维' } })
  fireEvent.change(category(), { target: { value: '属性配点' } })
  fireEvent.click(first)
  const second = await ready(2)
  expect(search().value).toBe('')
  expect(category().value).toBe('')
  fireEvent.click(screen.getByRole('button', { name: '备份' }))
  fireEvent.click(second)
  await ready(1)
  expect(search().value).toBe('三维')
  expect(category().value).toBe('属性配点')
  page.unmount()
  open()
  fireEvent.click(await ready(1))
  await ready(2)
  expect(search().value).toBe('备份')
  expect(category().value).toBe('')
})
