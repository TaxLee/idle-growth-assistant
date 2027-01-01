import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { afterEach, expect, it } from 'vitest'
import { openSlot, dbName } from '../storage/store'
import { apply, preview } from './actions'
import { combine, decodeBackup, encodeBackup } from './archive'
import { parseText } from './text'
import { timeline } from './timeline'
import type { Observation } from './model'

const at = Date.parse('2026-08-01T12:30+08:00')
const sample: Observation = {
  id: 'once',
  level: '12',
  time: { timestamp: at, precision: 'minute', timeZone: 'Asia/Shanghai' },
  source: 'manual',
  sequence: 0,
}

afterEach(async () => {
  await Dexie.delete(dbName('1'))
  await Dexie.delete(dbName('2'))
})

it('两个编辑者看到同一版本时只有一个修订入库，迟到的表单、失败的第二步都不覆盖新值', async () => {
  const a = openSlot('1')
  const b = openSlot('1')
  try {
    const first = await a.commit(
      await a.read(),
      (data) => {
        apply(data, { type: 'put', fact: sample }, at)
      },
      at,
    )
    const copy = await b.read()
    const left = { type: 'put' as const, fact: { ...first.data.observations[0], level: '11' } }
    const right = { type: 'put' as const, fact: { ...copy.data.observations[0], level: '13' } }
    expect(preview(first.data, left, at + 1)).toMatchObject({ updated: 1 })
    expect(preview(copy.data, right, at + 1)).toMatchObject({ updated: 1 })
    const both = await Promise.allSettled([
      a.commit(
        first,
        (data) => {
          apply(data, left, at + 1)
        },
        at + 1,
      ),
      b.commit(
        copy,
        (data) => {
          apply(data, right, at + 1)
        },
        at + 1,
      ),
    ])
    expect(both.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const final = await b.read()
    expect(final.revision).toBe(2)
    expect(final.data.observations[0].revisions).toEqual([
      { until: at + 1, row: first.data.observations[0] },
    ])
    expect(['11', '13']).toContain(final.data.observations[0].level)
    await expect(
      a.commit(
        first,
        (d) => {
          apply(d, { type: 'delete', id: 'once' }, at + 2)
        },
        at + 2,
      ),
    ).rejects.toThrow()
    await expect(
      a.commit(
        final,
        (d) => {
          apply(d, { type: 'delete', id: 'once' }, at + 3)
          apply(d, { type: 'put', fact: { ...sample, id: 'broken', level: '-1' } }, at + 3)
        },
        at + 3,
      ),
    ).rejects.toThrow()
    expect(await a.read()).toEqual(final)
  } finally {
    a.close()
    b.close()
  }
})

it('真实解析到跨档恢复，导入与其他页面竞争时不重复记录，旧来源可回放', async () => {
  const a = openSlot('1'),
    b = openSlot('1'),
    other = openSlot('2')
  try {
    const { source, rows } = await parseText(
      '2026.08.01\n12:00 10\n12:30 12',
      'txt',
      'Asia/Shanghai',
    )
    const cmd = { type: 'import' as const, source, rows }
    const empty = await a.read()
    const receipts = await Promise.allSettled(
      [a, b].map((store) =>
        store.commit(
          empty,
          (data) => {
            apply(data, cmd, at)
          },
          at,
        ),
      ),
    )
    expect(receipts.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const imported = await a.read()
    expect(preview(imported.data, cmd, at + 1)).toMatchObject({ added: 0, skipped: 2 })
    const corrected = await a.commit(
      imported,
      (data) => {
        apply(
          data,
          { type: 'put', fact: { ...imported.data.observations[1], level: '11' } },
          at + 1,
        )
      },
      at + 1,
    )
    const incoming = await decodeBackup(encodeBackup(corrected.data))
    const fresh = await other.commit(
      await other.read(),
      (data) => {
        Object.assign(data, combine(data, incoming, 'empty').data)
      },
      at + 2,
    )
    expect(timeline(fresh.data, at + 2).intervals[0]).toMatchObject({
      delta: 331n,
      perHour: 662,
    })
    expect(fresh.data.observations).toEqual(corrected.data.observations)
    expect(fresh.data.sources).toEqual([source])
    expect(combine(fresh.data, incoming, 'merge').added).toBe(0)
    expect(await b.read()).toEqual(corrected)
  } finally {
    a.close()
    b.close()
    other.close()
  }
})
