// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import Guides from '../guides'

const save = vi.fn()
vi.mock('../../app/context', () => ({
  useFields(key: string) {
    const [fields, update] = useState({ query: '', category: '' })
    function patch(values: Record<string, string>) {
      update({ ...fields, ...values })
      save(key, values)
    }
    return { fields, set: (name: string, value: string) => patch({ [name]: value }), patch }
  },
}))

function mount(path = '/guides') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Guides />
    </MemoryRouter>,
  )
}
afterEach(() => {
  save.mockClear()
  cleanup()
})

it('检索条件按档保存，阅读与站内跳转不改草稿', () => {
  const view = mount()
  expect(view.container.querySelectorAll('details')).toHaveLength(11)
  const input = screen.getByLabelText('搜索攻略')
  expect(save).not.toHaveBeenCalled()
  fireEvent.change(input, { target: { value: 'ＯＣＲ 截图' } })
  expect(save).toHaveBeenCalledWith('guides', { query: 'ＯＣＲ 截图' })
  expect(screen.getByRole('status').textContent).toContain('找到 2 篇攻略')
  expect(screen.getByText('五维配点与经验加成')).toBeTruthy()
  fireEvent.click(screen.getByText('怎样从战斗截图录入等级？'))
  expect(screen.getByRole('link', { name: '去截图录入' }).getAttribute('href')).toBe(
    '/records?capture=1',
  )
  fireEvent.change(screen.getByLabelText('分类'), { target: { value: '数据管理' } })
  expect(screen.getByRole('status').textContent).toContain('未找到匹配攻略')
  fireEvent.click(screen.getByRole('button', { name: '清除条件' }))
  expect(document.activeElement).toBe(input)
  expect(view.container.querySelectorAll('details')).toHaveLength(11)
  fireEvent.click(screen.getByRole('button', { name: '备份' }))
  fireEvent.click(screen.getByText('如何备份，换设备后怎样恢复？'))
  expect(screen.getByRole('link', { name: '打开本地备份' }).getAttribute('href')).toBe(
    '/settings#backup',
  )
})

it('深链接直接展开指定攻略，来源和核验信息不进入页面', () => {
  mount('/guides?article=before-reset')
  expect(screen.getByRole('link', { name: '回到转生前核对' }).getAttribute('href')).toBe(
    '/forecast?view=attributes',
  )
  expect(document.body.textContent).not.toMatch(/工具说明|verified|核验/)
  expect(save).not.toHaveBeenCalled()
})

it('旧链接失效时仍能返回目录', () => {
  mount('/guides?article=nothing')
  expect(screen.getByRole('status').textContent).toContain('未找到')
  fireEvent.click(screen.getByRole('link', { name: '返回攻略列表' }))
  expect(screen.getByLabelText('搜索攻略')).toBeTruthy()
  expect(save).not.toHaveBeenCalled()
})

it('每篇只显示一条问题，选词后以结果和清除代替关键词，保留当前焦点', () => {
  const view = mount()
  const input = screen.getByLabelText('搜索攻略')
  const items = view.container.querySelectorAll('summary')
  expect(items).toHaveLength(11)
  expect(items[0].textContent).toBe('挂机回来，怎么知道升了多少级？')
  expect(screen.queryByText('常见问题')).toBeNull()
  const keyword = screen.getByRole('button', { name: 'OCR' })
  keyword.focus()
  fireEvent.click(keyword)
  expect(screen.queryByRole('group', { name: '常用关键词' })).toBeNull()
  expect(document.activeElement).toBe(input)
  expect(screen.getByRole('status').textContent).toContain('找到 2 篇攻略')
  fireEvent.click(screen.getByRole('button', { name: '清除条件' }))
  expect(document.activeElement).toBe(input)
  expect(screen.getByRole('group', { name: '常用关键词' })).toBeTruthy()
})

it('从计算器直接阅读时用问题作为唯一标题，返回列表不改筛选', () => {
  mount('/guides?article=two-times')
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
    '为什么同一目标有两个达标时间？',
  )
  fireEvent.click(screen.getByRole('link', { name: '返回攻略列表' }))
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('攻略')
  expect(save).not.toHaveBeenCalled()
})
