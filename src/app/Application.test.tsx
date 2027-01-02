// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { parseInstant } from '../domain/time'
import { openSlot } from '../storage/store'
import { Application } from './Application'

beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  HTMLElement.prototype.scrollIntoView = vi.fn()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function mount(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Application />
    </MemoryRouter>,
  )
}

it('首开保留跳过导航入口，普通切页聚焦主内容，攻略直达属性原值', async () => {
  mount('/guides')
  await screen.findByLabelText('搜索攻略')
  expect(document.activeElement).toBe(document.body)
  const settings = screen.getByRole('link', { name: '设置' })
  settings.focus()
  fireEvent.click(settings)
  await screen.findByRole('heading', { name: '设置' })
  expect(document.activeElement === screen.getByRole('main')).toBe(true)
  fireEvent.click(screen.getByRole('link', { name: '攻略' }))
  fireEvent.click(await screen.findByText('五维配点与经验加成'))
  fireEvent.click(screen.getByRole('link', { name: '填写属性目标' }))
  const target = await screen.findByLabelText('经验原值')
  expect(document.activeElement === target).toBe(true)
})

it('跳到主要内容时，概览内的章节标题不夺走焦点', async () => {
  mount('/overview')
  await screen.findByRole('link', { name: '添加首条记录' })
  const skip = screen.getByRole('link', { name: '跳到主要内容' })
  skip.focus()
  fireEvent.click(skip)
  expect(document.activeElement === screen.getByRole('main')).toBe(true)
})

it('旧版设置深链接仍可聚焦本地备份标题', async () => {
  mount('/settings#backup-title')
  const heading = await screen.findByRole('heading', { name: '本地备份' })
  expect(document.activeElement === heading).toBe(true)
})

it('常用备份区只保留完整备份和恢复，维护工具独立，默认不启动预测验证', async () => {
  mount('/settings')
  const backup = await screen.findByRole('region', { name: '本地备份' })
  expect(within(backup).queryByText('旧版兼容与诊断')).toBeNull()
  expect(within(backup).getByLabelText('选择备份文件')).toBeTruthy()
  const tools = screen.getByRole('region', { name: '高级工具' })
  expect(
    within(tools).getByRole('button', { name: '预测验证' }).getAttribute('aria-expanded'),
  ).toBe('false')
  expect(within(tools).getByText('旧版兼容与诊断').closest('details')?.open).toBe(false)
  expect(screen.getByText('危险操作').closest('details')?.open).toBe(false)
  expect(screen.getByText('关于').closest('details')?.open).toBe(false)
  expect(screen.getByRole('button', { name: '3 步上手' })).toBeTruthy()
  fireEvent.click(screen.getByRole('link', { name: '高级工具' }))
  expect(document.activeElement).toBe(within(tools).getByRole('heading', { name: '高级工具' }))
})

it('预测验证锚点聚焦可键盘展开的按钮，不自动运行验证', async () => {
  mount('/settings#validation')
  const validation = await screen.findByRole('button', { name: '预测验证' })
  expect(document.activeElement === validation).toBe(true)
  expect(validation.getAttribute('aria-expanded')).toBe('false')
})

it('近期日志包括首发之前的更新和五维、预测等直达入口', async () => {
  mount('/settings')
  const notes = await screen.findByRole('region', { name: '更新日志' })
  fireEvent.click(within(notes).getByText('更新日志'))
  const history = within(notes).getByRole('list')
  const releases = [...history.querySelectorAll('li strong')].map((item) => item.textContent)
  expect(releases.slice(1)).toEqual([
    '2027-01-01.6',
    '2027-01-01.5',
    '2027-01-01.4',
    '2027-01-01.3',
    '2027-01-01.2',
    '2027-01-01.1',
    '2026-12-30.1',
    '2026-12-29.2',
    '2026-12-29.1',
    '2026-12-17.4',
    '2026-12-17.3',
    '2026-12-17.2',
    '2026-12-17.1',
    '2026-12-16.1',
    '2026-12-14.6',
    '2026-12-14.5',
    '2026-12-14.4',
    '2026-12-14.3',
    '2026-12-14.2',
    '2026-12-14.1',
  ])
  for (const [name, path] of [
    ['核对属性原值', '/calculator#attributes'],
    ['查看成长曲线', '/overview#curves'],
    ['选五维目标', '/forecast?view=attributes'],
    ['去预测', '/forecast'],
    ['去概览', '/overview'],
    ['去计算器', '/calculator'],
    ['去记录', '/records'],
  ]) {
    expect(within(history).getByRole('link', { name }).getAttribute('href')).toBe(path)
  }
})

it('顶栏可见及读屏计数同时包括实测与事件', async () => {
  const store = openSlot('1')
  try {
    const time = parseInstant('2026-12-08T12:00')
    await store.commit(
      await store.read(),
      (draft) => {
        draft.observations.push({
          id: 'level',
          level: '12',
          sequence: 1,
          time,
          source: 'manual',
        })
        draft.events.push({ id: 'reset', type: 'rebirth', sequence: 2, time, source: 'manual' })
      },
      Date.now(),
    )
  } finally {
    store.close()
  }
  mount('/guides')
  const account = await screen.findByRole('link', { name: /^档位 1/ })
  expect(account.textContent).toContain('2 条记录')
  expect(account.getAttribute('aria-label')).toBe('档位 1，2 条记录')
})
