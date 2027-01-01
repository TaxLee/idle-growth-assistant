import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { afterEach, expect, it, vi } from 'vitest'
import { blank } from '../domain/model'
import { dbName, openSlot } from './store'

const name = dbName('3')
afterEach(async () => {
  await Dexie.delete(name)
})

// An independent set of old table definitions. No production origin is opened.
function legacy(version: number) {
  const db = new Dexie(name)
  const schema: Record<string, string> = {
    observations: 'id,sourceFileId,time.timestamp',
    sources: 'id',
    events: version < 4 ? 'id,type' : 'id,type,rebirthId',
    metadata: 'id',
  }
  if (version >= 2) schema.deletions = 'id'
  if (version >= 3) schema.workspace = 'id'
  if (version >= 4) schema.balances = 'id,eventId,&[eventId+phase]'
  if (version >= 5) schema.planTrials = 'id'
  if (version >= 6) schema.forecastChecks = 'id,savedAt'
  if (version >= 7) schema.validationRuns = 'id,cycle,issued'
  db.version(version).stores(schema)
  return db
}

const time = { timestamp: 60_000, precision: 'minute', timeZone: 'UTC' }
const state = { id: 'state', revision: 7, settings: { timeZone: 'UTC' } }
const observation = {
  id: 'record',
  source: 'manual',
  level: '9007199254740993',
  sequence: 3,
  time,
}
const event = { id: 'rebirth', source: 'manual', type: 'rebirth', sequence: 4, time }
const evidence = [
  ['observations', observation],
  ['events', event],
  [
    'sources',
    { id: 'source', format: 'txt', timeZone: 'UTC', rawText: '12:34 9007199254740993\r\n' },
  ],
  ['deletions', { id: 'deleted', kind: 'observation', source: 'manual' }],
  ['workspace', { id: 'level', value: '1,000,000 ' }],
  [
    'balances',
    {
      id: 'balance',
      eventId: 'rebirth',
      phase: 'afterPurchase',
      source: 'manual',
      versions: [{ time, powerRaw: '9876543210987654321098', knownAt: 60_000 }],
    },
  ],
  ['planTrials', { id: 'plan', slot: '2', input: '保留' }],
  ['forecastChecks', { id: 'check', savedAt: 12, reference: observation.id }],
  [
    'validationRuns',
    { id: 'run', cycle: 'x', issued: 23, inputs: [[observation.id, 0, null]] },
  ],
] as const

it.each([1, 2, 3, 4, 5, 6, 7])(
  '独立命名空间升级 Dexie v%i，保留原始值与已有证据，缺失的表留空',
  async (version) => {
    const old = legacy(version)
    const metadata =
      version === 7
        ? {
            ...state,
            generation: 4,
            aliases: [{ id: 'duplicate', recordId: observation.id }],
            lastBackupGeneratedAt: 89,
          }
        : state
    const rows = evidence.slice(0, version + 2)
    try {
      await old.table('metadata').add(metadata)
      for (const [table, item] of rows) await old.table(table).add(item)
    } finally {
      old.close()
    }
    const target = openSlot('3')
    try {
      const result = await target.read()
      expect(result.slot).toBe('3')
      expect(result.revision).toBe(7)
      expect(result.generation).toBe(version === 7 ? 4 : 0)
      expect(result.backedUpAt).toBe(version === 7 ? 89 : undefined)
      expect(result.data).toMatchObject({
        ...blank('UTC'),
        ...Object.fromEntries(rows.map(([table, item]) => [table, [item]])),
        aliases: version === 7 ? [{ id: 'duplicate', recordId: observation.id }] : [],
      })
      await target.writeDraft(result.generation, 'native', undefined, '未提交')
      expect((await target.read()).data.workspace).toEqual(result.data.workspace)
    } finally {
      target.close()
    }
  },
)

it('发现旧版本号损坏时迁移失败，旧版布局及每行仍可读取', async () => {
  const old = legacy(3)
  const metadata = { ...state, revision: -1 }
  await old.table('metadata').add(metadata)
  await old.table('observations').add(observation)
  old.close()
  const target = openSlot('3')
  try {
    await expect(target.read()).rejects.toThrow(/版本|迁移/)
  } finally {
    target.close()
  }
  const intact = legacy(3)
  try {
    await intact.open()
    expect(intact.verno).toBe(3)
    expect(await intact.table('metadata').get('state')).toEqual(metadata)
    expect(await intact.table('observations').toArray()).toEqual([observation])
  } finally {
    intact.close()
  }
})

it('旧版编辑草稿标注原历史版本，后续修改实测后不得继续匹配旧版本', async () => {
  const old = legacy(3)
  await old.table('metadata').add(state)
  await old.table('observations').add(observation)
  await old.table('workspace').add({ id: 'entry.revision', value: '7' })
  old.close()
  const store = openSlot('3')
  try {
    const initial = await store.read()
    expect(initial.data.historyRevision).toBe(7)
    const edited = await store.commit(
      initial,
      (d) => {
        d.observations[0].level = '3'
      },
      10,
    )
    expect(edited.data.historyRevision).not.toBe(7)
    expect(edited.data.workspace).toEqual([{ id: 'entry.revision', value: '7' }])
  } finally {
    store.close()
  }
})

it('新历史已经写入而版本登记失败，仍可重新打开完整旧档并再次升级', async () => {
  const old = legacy(7)
  try {
    await old.table('metadata').add(state)
    for (const [table, item] of evidence) await old.table(table).add(item)
  } finally {
    old.close()
  }
  const target = openSlot('3')
  const put = IDBObjectStore.prototype.put
  let started = false
  const fault = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    ...args
  ) {
    if (this.name === 'content') started = true
    if (this.name === 'control' && started) throw Error('迁移过程中断')
    return put.apply(this, args)
  })
  try {
    await expect(target.read()).rejects.toThrow()
    expect(started).toBe(true)
  } finally {
    target.close()
    fault.mockRestore()
  }
  const original = legacy(7)
  try {
    await original.open()
    expect(original.verno).toBe(7)
    for (const [table, item] of evidence)
      expect(await original.table(table).toArray()).toEqual([item])
    expect(await original.table('metadata').get('state')).toEqual(state)
  } finally {
    original.close()
  }
  const retry = openSlot('3')
  try {
    const upgraded = await retry.read()
    expect(upgraded.revision).toBe(state.revision)
    expect(upgraded.data.observations).toEqual([observation])
  } finally {
    retry.close()
  }
})
