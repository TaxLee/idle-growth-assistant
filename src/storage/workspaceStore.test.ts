// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { afterEach, expect, it, vi } from 'vitest'
import { db } from './db'
import { WorkspaceStore } from './workspaceStore'
import { journalOnExit, recoverPageWrites } from './workspaceJournal'

afterEach(async () => {
  localStorage.clear()
  await db.workspace.clear()
})

it('退出时未提交的成组修改可重放，另一个标签已更新的草稿保留', async () => {
  journalOnExit([
    {
      before: { 'target.exp': null, levelOverride: null },
      patch: { 'target.exp': '', levelOverride: '19000000' },
    },
  ])
  await recoverPageWrites()
  expect(await db.workspace.get('target.exp')).toMatchObject({ value: '' })
  expect(await db.workspace.get('levelOverride')).toMatchObject({
    value: '19000000',
  })
  journalOnExit([
    {
      before: { 'target.exp': null, levelOverride: null },
      patch: { 'target.exp': '22250', levelOverride: '20000000' },
    },
  ])
  await recoverPageWrites()
  expect(await db.workspace.get('levelOverride')).toMatchObject({
    value: '19000000',
  })
  expect(localStorage.length).toBe(0)
})

it('写入失败时保留输入并显示错误，重试可落盘', async () => {
  const store = new WorkspaceStore()
  const stop = store.start()
  const fail = () => {
    throw new Error('模拟配额不足')
  }
  try {
    await vi.waitFor(() => expect(store.getSnapshot().ready).toBe(true))
    db.workspace.hook('creating', fail)
    store.write({ level: '42' })
    await vi.waitFor(() =>
      expect(store.getSnapshot().error).toContain('尚未保存'),
    )
    expect(store.getSnapshot().values.level).toBe('42')
    expect(await db.workspace.get('level')).toBeUndefined()
    db.workspace.hook('creating').unsubscribe(fail)
    store.retry()
    await vi.waitFor(() => expect(store.getSnapshot().saving).toBe(false))
    expect((await db.workspace.get('level'))?.value).toBe('42')
    expect(store.getSnapshot().error).toBe('')
  } finally {
    db.workspace.hook('creating').unsubscribe(fail)
    stop()
  }
})

it('损坏的退出草稿与有效草稿并存时仍能读取、保存，并保留坏草稿原文', async () => {
  const damagedKey = 'idle-growth-assistant:leaving:v1:damaged'
  localStorage.setItem(damagedKey, '{')
  await db.workspace.put({ id: 'level', value: '123' })
  journalOnExit([
    { before: { levelOverride: null }, patch: { levelOverride: '456' } },
  ])
  const store = new WorkspaceStore()
  const stop = store.start()
  try {
    await vi.waitFor(() => expect(store.getSnapshot().ready).toBe(true))
    expect(store.getSnapshot().values).toMatchObject({
      level: '123',
      levelOverride: '456',
    })
    expect(store.getSnapshot().error).toBe('')
    expect(localStorage.getItem(damagedKey)).toBe('{')
    expect(store.getSnapshot().warning).toContain('1 份')
    store.write({ level: '789' })
    await vi.waitFor(async () =>
      expect((await db.workspace.get('level'))?.value).toBe('789'),
    )
  } finally {
    stop()
  }
})

it('写入失败后点重试并马上关闭页面，下次可从原值补写最后一次输入', async () => {
  const store = new WorkspaceStore()
  const stop = store.start()
  const fail = () => {
    throw new Error('模拟配额不足')
  }
  try {
    await vi.waitFor(() => expect(store.getSnapshot().ready).toBe(true))
    db.workspace.hook('creating', fail)
    store.write({ level: '40' })
    store.write({ level: '42' })
    await vi.waitFor(() => expect(store.getSnapshot().saving).toBe(false))
    store.retry()
    window.dispatchEvent(new Event('pagehide'))
    await vi.waitFor(() => expect(store.getSnapshot().saving).toBe(false))
    expect(await db.workspace.get('level')).toBeUndefined()
  } finally {
    stop()
    db.workspace.hook('creating').unsubscribe(fail)
  }
  await recoverPageWrites()
  expect((await db.workspace.get('level'))?.value).toBe('42')
})
