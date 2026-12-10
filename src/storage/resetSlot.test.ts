// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { HistoryDatabase } from './db'
import { exportBackup, restoreBackup } from './backup'
import { initialState, saveSettings } from './history'
import { resetSlot } from './resetSlot'
import {
  journalOnExit,
  recoverPageWrites,
  writeFields,
} from './workspaceJournal'

let first: HistoryDatabase
let second: HistoryDatabase
beforeEach(() => {
  first = new HistoryDatabase('slot-test-a')
  second = new HistoryDatabase('slot-test-b')
})

afterEach(async () => {
  localStorage.clear()
  await Promise.all([first.delete(), second.delete()])
})

it('重置只清当前档的表和退出草稿，旧连接不能在清空后补写或载入备份', async () => {
  const empty = await exportBackup(first)
  await saveSettings({ timeZone: 'UTC' }, 0, first)
  await first.metadata.update('state', {
    aliases: [{ id: 'old', recordId: 'current' }],
  })
  await writeFields({ 'entry.level': '200' }, first)
  await writeFields({ 'entry.level': '300' }, second)
  const other = await exportBackup(second)
  const pending = [
    { before: { 'import.raw': null }, patch: { 'import.raw': '中断的草稿' } },
  ]
  journalOnExit(pending, first)
  journalOnExit(pending, second)
  const stale = new HistoryDatabase(first.name)
  await stale.open()
  const reopened = new HistoryDatabase(first.name)
  try {
    await resetSlot(first)
    expect(localStorage.length).toBe(1)
    await expect(writeFields({ level: '12' }, stale)).rejects.toThrow('已重置')
    await expect(restoreBackup(empty, 'empty', stale)).rejects.toThrow('已重置')
    journalOnExit(pending, stale)
    await recoverPageWrites(reopened)
    expect(await exportBackup(reopened)).toBe(empty)
    expect(await exportBackup(second)).toBe(other)
    await recoverPageWrites(second)
    expect((await second.workspace.get('import.raw'))?.value).toBe('中断的草稿')
    expect(localStorage.length).toBe(0)
    await restoreBackup(empty, 'empty', reopened)
    await writeFields({ 'entry.level': '789' }, reopened)
    expect((await reopened.workspace.get('entry.level'))?.value).toBe('789')
  } finally {
    stale.close()
    reopened.close()
  }
})

it('重置事务中途失败时数据与待恢复草稿一起保留', async () => {
  await first.metadata.put(initialState())
  await writeFields({ level: '456' }, first)
  journalOnExit([{ before: { level: '456' }, patch: { level: '567' } }], first)
  const before = await exportBackup(first)
  const fail = () => {
    throw new Error('模拟存储失败')
  }
  first.metadata.hook('creating', fail)
  try {
    await expect(resetSlot(first)).rejects.toThrow('模拟存储失败')
    expect(await exportBackup(first)).toBe(before)
    expect(localStorage.length).toBe(1)
  } finally {
    first.metadata.hook('creating').unsubscribe(fail)
  }
})
