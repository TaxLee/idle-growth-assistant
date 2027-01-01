import { describe, expect, it, vi } from 'vitest'
import { blank } from '../domain/model'
import { DraftQueue, readFields } from './drafts'
import { activeGoal, calculatorGoal } from './goals'

describe('isolated edits', () => {
  it('keeps the old field store separate from native changes, including an intentional clear', () => {
    const data = blank()
    data.workspace = [
      { id: 'levelOverride', value: '88' },
      { id: 'prediction.level', value: '100' },
      { id: 'plan.policy', value: 'combat' },
      { id: 'rounds.rate', value: '120' },
    ]
    expect(readFields(data, 'plan')).toEqual({ policy: 'combat', 'rounds.rate': '120' })
    expect(activeGoal(data)).toBe('100')
    data.drafts.forecast = '{}'
    expect(activeGoal(data)).toBe('88')
    data.drafts.calculator = '{"levelOverride":"42"}'
    expect(calculatorGoal(data)).toBe('42')
    expect(data.workspace[0].value).toBe('88')
    data.drafts.calculator = '{"levelOverride":"42oops"}'
    expect(calculatorGoal(data)).toBeUndefined()
  })
  it('handles deep integer goals without JS number conversion', () => {
    const data = blank()
    data.drafts.calculator = JSON.stringify({
      'current.exp': '16900',
      'current.attack': '16200',
      'current.bonus': '16200',
      'current.crit': '16200',
      'current.other': '12000',
      'target.attack': '17800',
      'target.bonus': '17800',
      'target.crit': '17800',
      'target.other': '14000',
    })
    expect(calculatorGoal(data)).toBe('18540110')
    data.drafts.forecast = JSON.stringify({ goal: '9,007,199,254,740,993' })
    expect(activeGoal(data)).toBe('9007199254740993')
  })
  it('coalesces local edits and flushes the last keystroke to its original generation', async () => {
    const write = vi.fn(async () => {})
    const queue = new DraftQueue(5, {}, write)
    queue.edit('calculator', { v: '1' })
    queue.edit('calculator', { v: '12' })
    queue.edit('forecast', { goal: '14' })
    await queue.flush()
    expect(write.mock.calls).toEqual([
      [5, 'calculator', undefined, '{"v":"12"}'],
      [5, 'forecast', undefined, '{"goal":"14"}'],
    ])
    queue.edit('calculator', { v: '11' })
    await queue.flush()
    expect(write).toHaveBeenLastCalledWith(5, 'calculator', '{"v":"12"}', '{"v":"11"}')
  })
  it('retains local input when another window writes and refuses to overwrite silently', async () => {
    const write = vi.fn(async () => {
      throw Error('另一页面已修改此草稿。')
    })
    const queue = new DraftQueue(1, { x: '{"a":"1"}' }, write)
    queue.edit('x', { a: '2' })
    queue.receive({ x: '{"a":"3"}' })
    await expect(queue.flush()).rejects.toThrow()
    expect(queue.local('x')).toEqual({ a: '2' })
    expect(queue.conflict('x')).toBe(true)
    queue.reload('x')
    expect(queue.local('x')).toBeUndefined()
    expect(queue.conflict('x')).toBe(false)
    expect(queue.raw('x')).toBe('{"a":"3"}')
  })
})
it('detects a later external write while the same editor still has focus', async () => {
  const queue = new DraftQueue(0, {}, async () => {})
  const stop = queue.watch('form')
  queue.edit('form', { v: '12' })
  await queue.flush()
  queue.receive({ form: '{"v":"11"}' })
  expect(queue.local('form')).toEqual({ v: '12' })
  expect(queue.conflict('form')).toBe(true)
  queue.reload('form')
  expect(queue.raw('form')).toBe('{"v":"11"}')
  stop()
})

it('keeps an idle record window pinned for the second entry and after manual reload', async () => {
  const q = new DraftQueue(0, {}, async () => {})
  const stop = q.watch('record', {})
  q.edit('record', { level: '10' })
  await q.flush()
  q.own({})
  q.receive({ record: '{"level":"20"}' })
  expect(q.conflict('record')).toBe(true)
  expect(q.local('record')).toEqual({})
  q.reload('record')
  expect(q.conflict('record')).toBe(false)
  q.receive({ record: '{"level":"30"}' })
  expect(q.local('record')).toEqual({ level: '20' })
  stop()
})

it('keeps input typed after a passive conflict when leaving the editor or reloading', async () => {
  const write = vi.fn().mockResolvedValue(undefined)
  const queue = new DraftQueue(0, {}, write)
  const stop = queue.watch('calculatorEdit', {})
  const stored = { calculatorEdit: '{"level":"10"}' }
  queue.receive(stored)
  expect(queue.conflict('calculatorEdit')).toBe(true)
  expect(queue.pendingEdits()).toEqual([])
  queue.edit('calculatorEdit', { level: '12' })
  await expect(queue.flush()).rejects.toThrow(/另一页面/)
  stop()
  expect(queue.local('calculatorEdit')).toEqual({ level: '12' })
  expect(queue.conflict('calculatorEdit')).toBe(true)
  expect(queue.pendingEdits()).toHaveLength(1)
  const reopened = new DraftQueue(0, stored, write)
  for (const item of queue.pendingEdits()) reopened.resume(item.key, item.value, item.previous)
  await expect(reopened.flush()).rejects.toThrow(/另一页面/)
  expect(reopened.local('calculatorEdit')).toEqual({ level: '12' })
  expect(write).not.toHaveBeenCalled()
  reopened.reload('calculatorEdit')
  expect(reopened.pendingEdits()).toEqual([])
  expect(reopened.raw('calculatorEdit')).toBe(stored.calculatorEdit)
})
