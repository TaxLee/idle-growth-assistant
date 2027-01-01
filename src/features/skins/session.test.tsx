// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, test } from 'vitest'
import { Session, useApp } from '../../app/context'
import { SkinPicker, SkinProvider } from '../skins'

afterEach(cleanup)

function SlotControls() {
  const { slot, snapshot, switchSlot } = useApp()
  const next = slot === '1' ? '2' : '1'
  return (
    <>
      <p>{'档位 ' + slot + ' · 修订 ' + snapshot.revision}</p>
      <button type="button" onClick={() => void switchSlot(next)}>
        换到档位 {next}
      </button>
    </>
  )
}

function page() {
  return (
    <MemoryRouter initialEntries={['/settings']}>
      <Session tutorial={() => {}}>
        <SkinProvider>
          <SlotControls />
          <SkinPicker />
        </SkinProvider>
      </Session>
    </MemoryRouter>
  )
}

test('通过应用会话写入模拟 IndexedDB，重开、切至空档和切回均保留各自已确认外观', async () => {
  const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
  const active = () => document.documentElement.dataset.realmSkin
  const view = render(page())
  await screen.findByText('档位 1 · 修订 0')
  fireEvent.click(screen.getByRole('radio', { name: '手动选择' }))
  click('预览异能 IV')
  expect(active()).toBe('ability-4')
  click('确认并固定')
  await screen.findByText('档位 1 · 修订 1')
  await screen.findByRole('button', { name: '更换固定皮肤' })
  view.unmount()
  expect(active()).toBeUndefined()
  render(page())
  await screen.findByText('档位 1 · 修订 1')
  expect(active()).toBe('ability-4')
  click('更换固定皮肤')
  click('预览虚无 I')
  expect(active()).toBe('void-1')
  click('换到档位 2')
  await screen.findByText('档位 2 · 修订 0')
  expect(active()).toBeUndefined()
  fireEvent.click(screen.getByRole('radio', { name: '默认皮肤' }))
  await screen.findByText('档位 2 · 修订 1')
  await waitFor(() =>
    expect(screen.getByRole<HTMLInputElement>('radio', { name: '默认皮肤' }).checked).toBe(
      true,
    ),
  )
  click('换到档位 1')
  await screen.findByText('档位 1 · 修订 1')
  expect(active()).toBe('ability-4')
})
