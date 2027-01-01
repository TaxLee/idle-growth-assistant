import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { expect, it, beforeEach } from 'vitest'
import { parseInstant } from '../domain/time'
import { parseText } from '../domain/text'
import type { Observation } from '../domain/model'
import { timeline } from '../domain/timeline'
import { combine, decodeBackup, encodeBackup } from '../domain/archive'
import { dbName, openSlot } from '../storage/store'
import { commitFacts } from './transaction'

const now = Date.parse('2026-12-29T09:00Z')
const reading = (id: string, level: string, at = '10:00'): Observation => ({
  id,
  level,
  time: parseInstant('2026-12-29T' + at),
  source: 'manual',
  sequence: 0,
})

beforeEach(async () => {
  for (const slot of ['1', '2'] as const) await Dexie.delete(dbName(slot))
})

it('walks from observation to independently restored, repeatable evidence', async () => {
  const db = openSlot('1')
  const empty = await db.read()
  const a = reading('a', '10'),
    b = reading('b', '12', '10:30')
  const put = (fact: Observation) => ({ type: 'put' as const, fact })
  const first = await commitFacts(db, empty, [put(a)], now)
  await expect(commitFacts(db, empty, [put(b)], now + 1)).rejects.toThrow()
  const second = await commitFacts(db, first.next, [put(b)], now + 2)
  const view = timeline(second.next.data, now)
  expect(view.intervals[0]).toMatchObject({ delta: 728n, perHour: 1456 })
  const edit = await commitFacts(db, second.next, [put({ ...b, level: '11' })], now + 3)
  expect(timeline(edit.next.data, now).intervals[0]).toMatchObject({
    delta: 331n,
    perHour: 662,
  })
  expect(edit.next.data.entries.map((e) => e.kind)).toEqual(['validation', 'validation'])
  const original = encodeBackup(edit.next.data)
  const restored = await decodeBackup(original)
  const other = openSlot('2')
  const target = await other.read()
  const created = combine(target.data, restored, 'empty')
  expect(created.added).toBe(2)
  const saved = await other.commit(target, (d) => Object.assign(d, created.data), now + 4, {
    reset: true,
  })
  expect(saved.data.observations[1].revisions?.[0]?.row).toMatchObject({ level: '12' })
  expect(combine(saved.data, restored, 'merge').added).toBe(0)
  expect(await decodeBackup(encodeBackup(saved.data))).toEqual(restored)
  expect((await db.read()).data).toEqual(edit.next.data)
  db.close()
  other.close()
})

it('checks original text, current draft and the entire transaction before publishing', async () => {
  const db = openSlot('1')
  const blank = await db.read()
  await db.writeDraft(0, 'record', undefined, '{"level":"7"}')
  const command = { type: 'put' as const, fact: reading('7', '7') }
  await expect(commitFacts(db, blank, [command], now, 'record')).rejects.toThrow(/草稿/)
  const current = await db.read()
  await expect(
    commitFacts(
      db,
      current,
      [command, { ...command, fact: reading('8', '-1') }],
      now,
      'record',
    ),
  ).rejects.toThrow()
  expect(await db.read()).toEqual(current)
  const { rows, source } = await parseText('2026.12.29\n10:00 7', 'txt')
  await expect(
    commitFacts(
      db,
      current,
      [{ type: 'import', rows: [{ ...rows[0], level: '77' }], source }],
      now,
    ),
  ).rejects.toThrow(/原文/)
  expect(await db.read()).toEqual(current)
  const saved = await commitFacts(db, current, [command], now, 'record')
  expect(saved.next.data.drafts).toEqual({})
  db.close()
})

it('本机时钟回拨后按获知版本找最新实测，不跳过新笔的签发', async () => {
  const db = openSlot('1')
  const at = (hour: number) =>
    parseInstant('2026-12-29T' + String(hour).padStart(2, '0') + ':00').timestamp
  const put = (fact: Observation) => ({ type: 'put' as const, fact, allowRisk: true })
  try {
    const first = await commitFacts(
      db,
      await db.read(),
      [put(reading('a', '1', '00:00'))],
      at(0),
    )
    const second = await commitFacts(db, first.next, [put(reading('b', '100', '01:00'))], at(1))
    const corrected = await commitFacts(
      db,
      second.next,
      [put(reading('b', '100', '04:00'))],
      at(6),
    )
    const next = await commitFacts(
      db,
      corrected.next,
      [put(reading('c', '300', '03:00'))],
      at(5),
    )
    expect(next.next.data.entries.map((e) => e.createdAt)).toContain(at(5))
    const copy = await decodeBackup(encodeBackup(next.next.data))
    expect(copy.entries).toHaveLength(3)
  } finally {
    db.close()
  }
})
