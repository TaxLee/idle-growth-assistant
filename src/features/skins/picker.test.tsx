// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Link, Route, Routes } from 'react-router'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { blank, type Journal, type Snapshot } from '../../domain/model'
import { timeline } from '../../domain/timeline'
import { parseInstant, ZONE } from '../../domain/time'
import { SkinPicker, SkinProvider } from '../skins'

const today = parseInstant('2026-12-18T10:00')
let snapshot: Snapshot
const run = vi.fn(async (expected: Snapshot, mutate: (draft: Journal) => void) => {
  if (expected !== snapshot) throw new Error('存档已变更。')
  const data = structuredClone(expected.data)
  mutate(data)
  snapshot = { ...expected, data, revision: expected.revision + 1 }
  return snapshot
})

vi.mock('../../app/context', () => ({
  useApp: () => ({
    data: snapshot.data,
    snapshot,
    slot: snapshot.slot,
    busy: false,
    line: timeline(snapshot.data, today.timestamp),
    run,
  }),
}))

beforeEach(() => {
  snapshot = { slot: '1', revision: 1, generation: 0, data: blank() }
})
afterEach(() => {
  cleanup()
  expect(document.documentElement.hasAttribute('data-realm-skin')).toBe(false)
  vi.clearAllMocks()
})

function app(path = '/settings') {
  return (
    <MemoryRouter initialEntries={[path]}>
      <SkinProvider>
        <Link to="/overview">概览</Link>
        <Link to="/settings">设置</Link>
        <Routes>
          <Route path="/settings" element={<SkinPicker />} />
          <Route path="/overview" element={<p>其他页面</p>} />
        </Routes>
      </SkinProvider>
    </MemoryRouter>
  )
}

const active = () => document.documentElement.dataset.realmSkin
const radio = (name: string) => screen.getByRole<HTMLInputElement>('radio', { name })
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name })
const saved = () => snapshot.data.workspace.find((item) => item.id === 'settings.skin')?.value

test('概览快捷链接聚焦标题。默认跟随秘境，未记录、日期未定与未知名称均不换色', () => {
  const page = render(app('/settings#skin-heading'))
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: '界面皮肤' }))
  expect(screen.getByRole('region', { name: '界面皮肤' })).toBeTruthy()
  expect(radio('跟随秘境').checked).toBe(true)
  expect(active()).toBeUndefined()
  snapshot.data.events.push({
    id: 'change',
    sequence: 1,
    source: 'manual',
    type: 'realm_change',
    time: today,
    realmName: '次元II',
  })
  page.rerender(app())
  expect(active()).toBe('cascade')
  snapshot.data.events.push({
    id: 'later',
    sequence: 2,
    source: 'manual',
    type: 'realm_change',
    time: today,
    realmName: '名单外',
  })
  page.rerender(app())
  expect(active()).toBeUndefined()
  snapshot.data.events[1] = {
    id: 'later',
    sequence: 2,
    source: 'manual',
    type: 'realm_change',
    time: { date: '2026-12-18', timeZone: ZONE, precision: 'date' },
    realmName: '次元III',
  }
  page.rerender(app())
  expect(active()).toBeUndefined()
  expect(run).not.toHaveBeenCalled()
})

test('手动浏览仅保留临时选择，可用方向键和 Escape，取消后恢复当前模式', () => {
  render(app())
  fireEvent.click(radio('手动选择'))
  expect(button('确认并固定').disabled).toBe(true)
  expect(screen.getAllByRole('button', { name: /^预览/ })).toHaveLength(19)
  const tile = button('预览次元III')
  fireEvent.click(tile)
  expect(active()).toBe('crescent')
  fireEvent.keyDown(tile, { key: 'ArrowLeft' })
  expect(document.activeElement).toBe(button('预览次元II'))
  expect(active()).toBe('cascade')
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  expect(active()).toBeUndefined()
  expect(document.activeElement).toBe(radio('跟随秘境'))
  expect(run).not.toHaveBeenCalled()
})

test('确认只写本档偏好，重开后独立于当前记录。离开或取消预览立即回退', async () => {
  snapshot.data.workspace = [{ id: 'settings.mode', value: 'merge' }]
  snapshot.data.observations.push({
    id: 'base',
    source: 'manual',
    level: '12',
    sequence: 1,
    time: today,
    observedRealm: '次元IV',
  })
  const view = render(app())
  expect(active()).toBe('prism')
  fireEvent.click(radio('手动选择'))
  fireEvent.click(button('预览虚无 II'))
  fireEvent.click(button('确认并固定'))
  await screen.findByRole('button', { name: '更换固定皮肤' })
  expect(run).toHaveBeenCalledTimes(1)
  expect(snapshot.data.workspace).toEqual([
    { id: 'settings.mode', value: 'merge' },
    { id: 'settings.skin', value: 'void-2' },
  ])
  expect(snapshot.data.observations[0].observedRealm).toBe('次元IV')
  view.unmount()

  const reopened = render(app())
  expect(radio('手动选择').checked).toBe(true)
  expect(active()).toBe('void-2')
  fireEvent.click(button('更换固定皮肤'))
  fireEvent.click(button('预览次元IV'))
  fireEvent.click(button('取消预览'))
  expect(active()).toBe('void-2')
  fireEvent.click(button('更换固定皮肤'))
  fireEvent.click(button('预览异能 I'))
  expect(active()).toBe('ability-1')
  fireEvent.click(screen.getByRole('link', { name: '概览' }))
  expect(active()).toBe('void-2')
  fireEvent.click(screen.getByRole('link', { name: '设置' }))
  fireEvent.click(radio('默认皮肤'))
  await waitFor(() => expect(saved()).toBe('default'))
  reopened.rerender(app())
  expect(active()).toBeUndefined()
  fireEvent.click(radio('跟随秘境'))
  await waitFor(() => expect(saved()).toBe('realm'))
  reopened.rerender(app())
  expect(active()).toBe('prism')
  expect(snapshot.data.workspace).toHaveLength(2)
})

test('未确认时另一窗口变更设置，禁止旧预览覆盖新值', () => {
  const view = render(app())
  fireEvent.click(radio('手动选择'))
  fireEvent.click(button('预览次元II'))
  snapshot = {
    ...snapshot,
    revision: 2,
    data: { ...snapshot.data, workspace: [{ id: 'settings.skin', value: 'void-3' }] },
  }
  view.rerender(app())
  expect(button('确认并固定').disabled).toBe(true)
  expect(screen.getByRole('alert').textContent).toMatch(/变更|变化|已更新/)
  fireEvent.click(button('取消预览'))
  expect(active()).toBe('void-3')
  expect(run).not.toHaveBeenCalled()
})

test('保存失败保留预览并提示原因，允许放弃', async () => {
  run.mockRejectedValueOnce(new Error('空间不足，请先备份。'))
  render(app())
  fireEvent.click(radio('手动选择'))
  fireEvent.click(button('预览异能 V'))
  fireEvent.click(button('确认并固定'))
  expect((await screen.findByRole('alert')).textContent).toContain('空间不足')
  expect(active()).toBe('ability-5')
  fireEvent.click(button('取消预览'))
  expect(saved()).toBeUndefined()
  expect(active()).toBeUndefined()
})

test('换档和重置不会带入尚未确认的候选皮肤', () => {
  const view = render(app())
  fireEvent.click(radio('手动选择'))
  fireEvent.click(button('预览虚无 V'))
  expect(active()).toBe('void-5')
  const prior = snapshot
  snapshot = { ...snapshot, slot: '2', data: blank() }
  view.rerender(app())
  expect(active()).toBeUndefined()
  expect(radio('跟随秘境').checked).toBe(true)
  snapshot = prior
  view.rerender(app())
  expect(active()).toBeUndefined()
  fireEvent.click(radio('手动选择'))
  fireEvent.click(button('预览异能 V'))
  snapshot = { ...snapshot, generation: 2, data: blank() }
  view.rerender(app())
  expect(active()).toBeUndefined()
  expect(document.documentElement.style.getPropertyValue('--realm-accent')).toBe('')
  expect(document.documentElement.style.getPropertyValue('--realm-sky')).toBe('')
  expect(run).not.toHaveBeenCalled()
})

test('两组皮肤换行后可用方向键进入相邻行，首尾键在整个目录内跳转', () => {
  render(app())
  fireEvent.click(radio('手动选择'))
  const tiles = screen.getAllByRole('button', { name: /^预览/ })
  tiles.forEach((tile, i) =>
    Object.defineProperty(tile, 'offsetTop', {
      value: i < 9 ? Math.floor(i / 4) * 70 : 210 + Math.floor((i - 9) / 4) * 70,
    }),
  )
  fireEvent.keyDown(tiles[0], { key: 'End' })
  expect(document.activeElement).toBe(tiles[18])
  expect(active()).toBe('void-5')
  fireEvent.keyDown(tiles[18], { key: 'ArrowUp' })
  expect(document.activeElement).toBe(tiles[14])
  fireEvent.keyDown(tiles[14], { key: 'Home' })
  expect(document.activeElement).toBe(tiles[0])
  fireEvent.keyDown(tiles[8], { key: 'ArrowDown' })
  expect(document.activeElement).toBe(tiles[9])
  expect(run).not.toHaveBeenCalled()
})
