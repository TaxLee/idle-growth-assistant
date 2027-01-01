// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import {
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import Dexie from 'dexie'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { apply } from '../../domain/actions'
import { Session, useApp } from '../../app/context'
import { openSlot } from '../../storage/store'
import Calculator from '../calculator'
import { makeObservation } from './form'

const clock = Date.parse('2026-12-10T11:00:00+08:00')
const level = '观测等级',
  date = '观测时间（北京时间）'
function Tester() {
  const { slot, switchSlot } = useApp()
  return (
    <>
      <button onClick={() => void switchSlot(slot === '1' ? '2' : '1')}>测试换档 {slot}</button>
      <Calculator />
    </>
  )
}
function start(path = '/calculator') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Session tutorial={() => {}}>
        <Tester />
      </Session>
    </MemoryRouter>,
  )
}
function press(name: string) {
  fireEvent.click(screen.getByRole('button', { name }))
}
async function saveReading() {
  // The live slot can expose the form before its first draft render.
  // Wait for an actionable button, then perform exactly one user click.
  const save = await waitFor(() => {
    const button = screen.getByRole('button', { name: '保存本次记录' })
    expect(button.hasAttribute('disabled')).toBe(false)
    return button
  })
  fireEvent.click(save)
}
function fill(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
}

configure({ asyncUtilTimeout: 4_000 })
const originalDb = Dexie.dependencies.indexedDB
beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(clock)
  Dexie.dependencies.indexedDB = new IDBFactory()
  sessionStorage.clear()
  localStorage.clear()
})
afterEach(() => {
  cleanup()
  Dexie.dependencies.indexedDB = originalDb
  vi.restoreAllMocks()
})

it('在本档会话中录入、纠错、换档和重开，结果与真实记录同步', async () => {
  const app = start()
  await screen.findByLabelText(level)
  fill(level, '10')
  fill(date, '2026-12-10T10:00')
  await saveReading()
  await screen.findByText('本次实测已保存。')
  expect(screen.getByRole('region', { name: '最近实测变化' }).textContent).toContain('1,000')
  press('记当前等级')
  fill(level, '12')
  fill(date, '2026-12-10T10:30')
  fireEvent.submit(screen.getByLabelText(level).closest('form')!)
  const outcome = () => screen.getByRole('region', { name: '最近实测变化' })
  await waitFor(() => expect(outcome().textContent).toContain('1,456'))
  expect(outcome().textContent).toContain('728')
  press('修正上次')
  fill(level, '11')
  press('保存修改')
  await waitFor(() => expect(outcome().textContent).toContain('662'))
  expect(outcome().textContent).toContain('331')
  expect(screen.getByDisplayValue('11')).toBeTruthy()
  fill('目标等级', '1,000,000 级')
  press('测试换档 1')
  await screen.findByRole('button', { name: '测试换档 2' })
  expect(screen.queryByRole('region', { name: '最近实测变化' })).toBeNull()
  expect(screen.queryByDisplayValue('11')).toBeNull()
  expect(screen.queryByDisplayValue('1,000,000 级')).toBeNull()
  press('测试换档 2')
  await screen.findByRole('button', { name: '测试换档 1' })
  const store = openSlot('1')
  try {
    const { data } = await store.read()
    expect(data.observations.map((row) => row.level)).toEqual(['10', '11'])
    expect(data.observations[1].revisions?.[0].row).toMatchObject({ level: '12' })
    expect(data.drafts.calculatorEdit).toBeUndefined()
  } finally {
    store.close()
  }
  app.unmount()
  start()
  await screen.findByDisplayValue('1,000,000 级')
  expect(within(outcome()).getByText(/662\/小时/)).toBeTruthy()
  expect(screen.getByDisplayValue('11')).toBeTruthy()
})

it('两次确认前若另一页修订了记录，保留旧输入并阻止写入', async () => {
  start()
  await screen.findByLabelText(level)
  fill(level, '10')
  fill(date, '2026-12-10T10:00')
  await saveReading()
  await screen.findByText('本次实测已保存。')
  press('修正上次')
  fill(level, '12')
  const store = openSlot('1')
  try {
    const head = await store.read()
    await store.commit(
      head,
      (draft) => {
        const old = draft.observations[0]
        draft.observations[0] = {
          ...old,
          level: '13',
          editedAt: clock,
          revisions: [{ until: clock, row: old }],
        }
      },
      clock,
    )
    await screen.findByText(/这条记录已被更改或删除/)
    expect(screen.getByDisplayValue('12')).toBeTruthy()
    expect(screen.getByRole('button', { name: '保存修改' }).hasAttribute('disabled')).toBe(true)
    const now = await store.read()
    expect(now.data.observations[0].level).toBe('13')
    expect(now.data.observations[0].revisions).toHaveLength(1)
  } finally {
    store.close()
  }
})

it('检查转生前等级后仅保存一条转生起点，下一次变更重置核对', async () => {
  const dialogPrototype = HTMLDialogElement.prototype
  Object.defineProperties(dialogPrototype, {
    showModal: {
      configurable: true,
      value(this: HTMLDialogElement) {
        this.open = true
      },
    },
    close: {
      configurable: true,
      value(this: HTMLDialogElement) {
        this.open = false
      },
    },
  })
  start()
  await screen.findByLabelText(level)
  fill(level, '1024')
  fill(date, '2026-12-10T09:00')
  await saveReading()
  await screen.findByText('本次实测已保存。')
  press('记当前等级')
  fill(level, '1')
  fill(date, '2026-12-10T10:00')
  await saveReading()
  expect(screen.getByRole('dialog', { name: '转生前是多少级？' }).textContent).toContain(
    '1,024',
  )
  press('跳过')
  await screen.findByText('本次实测已保存。')
  expect(screen.getByLabelText('转生时间（北京时间）').getAttribute('value')).toBe(
    '2026-12-10T10:00',
  )
  await saveReading()
  await screen.findByText('这次实测已经保存。')
  const store = openSlot('1')
  try {
    const now = await store.read()
    expect(now.data.observations.map((row) => row.level)).toEqual(['1024', '1'])
    expect(now.data.observations[1].confirmedFinalLevel).toBe(null)
    expect(now.data.events).toHaveLength(0)
  } finally {
    store.close()
  }
})

it('打开示例时保留个人目标，修正实测时仍能查看当前目标', async () => {
  start()
  await screen.findByLabelText(level)
  fill(level, '1000000')
  fill(date, '2026-12-10T10:00')
  fill('目标等级', '2000000')
  await saveReading()
  await screen.findByText('本次实测已保存。')
  press('试算示例')
  expect(screen.getByText('2026-12-19 00 时左右')).toBeTruthy()
  expect(screen.getByText(/约 8.1 天/)).toBeTruthy()
  press('退出示例')
  expect(screen.getByDisplayValue('2000000')).toBeTruthy()
  press('修正上次')
  expect(screen.getByDisplayValue('2000000')).toBeTruthy()
  fill('目标等级', '2300000')
  fill(level, '1040000')
  press('保存修改')
  await screen.findByRole('button', { name: '保存本次记录' })
  expect(screen.getByDisplayValue('2300000')).toBeTruthy()
})

it('另一窗口删除刚保存的记录后，撤下成功回执并保留表单', async () => {
  start()
  await screen.findByLabelText(level)
  fill(level, '10')
  fill(date, '2026-12-10T10:00')
  await saveReading()
  await screen.findByText('本次实测已保存。')
  const mirror = openSlot('1')
  try {
    const head = await mirror.read()
    await mirror.commit(
      head,
      (draft) => {
        const row = draft.observations[0]
        apply(draft, { type: 'delete', id: row.id }, clock)
      },
      clock,
    )
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: '最近实测变化' })).toBeNull(),
    )
    expect(screen.queryByText('本次实测已保存。')).toBeNull()
    expect(screen.getByDisplayValue('10')).toBeTruthy()
  } finally {
    mirror.close()
  }
})

it('修正只回填仍指向旧实测的值；试填转生时间和面板不会被清空或记录为事实', async () => {
  start()
  await screen.findByLabelText(level)
  fill(level, '10')
  fill(date, '2026-12-10T10:00')
  await saveReading()
  await screen.findByText('本次实测已保存。')
  fill('转生时间（北京时间）', '2026-12-10T09:30')
  fill('攻击力原值', '593')
  press('修正上次')
  fill(level, '12')
  press('保存修改')
  await screen.findByRole('button', { name: '保存本次记录' })
  expect(screen.getByDisplayValue('2026-12-10T09:30')).toBeTruthy()
  expect(screen.getByDisplayValue('593')).toBeTruthy()
  const store = openSlot('1')
  try {
    const now = await store.read()
    expect(now.data.observations[0].level).toBe('12')
    expect(now.data.observations[0].observedPanel).toBeUndefined()
    expect(now.data.events).toHaveLength(0)
  } finally {
    store.close()
  }
})

it.each([
  ['1,000', '1,000'],
  ['９９９', '１０００'],
  ['250.25', '０００１０００'],
])('修正实测同步已保存的经验 %s 与属性 %s，保留目标', async (income, attack) => {
  start()
  await screen.findByLabelText(level)
  fill(level, '10')
  fill(date, '2026-12-10T10:00')
  fill('每分钟经验收益', income)
  fill('攻击力原值', attack)
  fill('目标等级', '20')
  await saveReading()
  await screen.findByText('本次实测已保存。')
  press('修正上次')
  fill(level, '11')
  fill('攻击力原值', '1024')
  press('保存修改')
  await screen.findByRole('button', { name: '保存本次记录' })
  expect((screen.getByLabelText(level) as HTMLInputElement).value).toBe('11')
  expect((screen.getByLabelText('攻击力原值') as HTMLInputElement).value).toBe('1024')
  expect(screen.getByDisplayValue('20')).toBeTruthy()
  press('记当前等级')
  expect(screen.queryByText('这次观测尚未保存。')).toBeNull()
})

it.each([false, true])(
  '历史核对会话保留当前草稿，另一页改动历史时暂停保存 %s',
  async (changed) => {
    const store = openSlot('1')
    const future = {
      level: '1350000',
      observedAt: '2026-12-10T10:30',
      levelOverride: '2700000',
    }
    try {
      const saved = await store.commit(
        await store.read(),
        (data) => {
          const rebirthAt = '2026-12-10T08:00'
          const original = makeObservation(
            {
              level: '1200000',
              observedAt: '2026-12-10T09:00',
              rebirthAt,
              experiencePerMinute: '50',
              experienceUnit: 'CC',
              'current.exp': '100',
              'current.attack': '100',
              'current.crit': '100',
              'current.bonus': '100',
              'current.other': '100',
            },
            'historic',
          )
          const one = makeObservation({ level: '1', observedAt: rebirthAt }, 'one')
          apply(data, { type: 'put', fact: one }, clock - 3)
          apply(data, { type: 'put', fact: original }, clock - 3)
          apply(
            data,
            { type: 'put', fact: { ...data.observations[1], level: '1200001' } },
            clock - 2,
          )
          apply(data, { type: 'put', fact: makeObservation(future, 'current') }, clock - 1)
          data.drafts.calculator = JSON.stringify(future)
        },
        clock,
      )
      start(
        '/calculator?review=historic&slot=1&generation=' +
          saved.generation +
          '&revision=' +
          saved.revision +
          '#observation',
      )
      await screen.findByText(/将修订原实测/)
      expect(screen.getByDisplayValue('1200001')).toBeTruthy()
      fill('每分钟经验收益', '51')
      if (changed) {
        await store.commit(
          await store.read(),
          (data) => {
            apply(
              data,
              {
                type: 'put',
                fact: makeObservation(
                  { level: '1500000', observedAt: '2026-12-10T11:00' },
                  'new',
                ),
              },
              clock,
            )
          },
          clock,
        )
        await screen.findByText(/原实测或核对输入已改变/)
        expect(screen.getByRole('button', { name: '保存修改' }).hasAttribute('disabled')).toBe(
          true,
        )
        expect(screen.getByDisplayValue('51')).toBeTruthy()
        press('取消编辑')
      } else {
        press('保存修改')
        await screen.findByText(/本次实测已保存/)
      }
      await screen.findByDisplayValue('1350000')
      expect(screen.getByDisplayValue('2700000')).toBeTruthy()
      const { data } = await store.read()
      expect(data.drafts.calculator).toBe(JSON.stringify(future))
      expect(data.observations[1].calculator).toMatchObject(
        changed
          ? { level: '1200000', experiencePerMinute: '50' }
          : { level: '1200001', experiencePerMinute: '51' },
      )
      expect(data.observations[1].revisions).toHaveLength(changed ? 1 : 2)
      expect(data.events).toHaveLength(0)
    } finally {
      store.close()
    }
  },
)
