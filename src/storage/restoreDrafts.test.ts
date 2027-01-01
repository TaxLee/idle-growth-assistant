import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { afterEach, expect, it } from 'vitest'
import { readFields } from '../app/drafts'
import { commitFacts } from '../app/transaction'
import { combine, decodeBackup, encodeBackup } from '../domain/archive'
import { restoredDraft } from '../domain/archiveDrafts'
import { blank, type Journal, type Slot } from '../domain/model'
import { timeline } from '../domain/timeline'
import { editFields, repairFields, restoredFields } from '../features/records/form'
import { dbName, openSlot, type Store } from './store'

const stores: Store[] = []
function connect(slot: Slot) {
  const store = openSlot(slot)
  stores.push(store)
  return store
}
afterEach(async () => {
  for (const store of stores.splice(0)) store.close()
  await Promise.all((['1', '2', '3'] as const).map((slot) => Dexie.delete(dbName(slot))))
})

const at = Date.UTC(2026, 11, 11)
async function restore(store: Store, data: Journal) {
  const before = await store.read()
  return store.commit(before, (draft) => Object.assign(draft, data), at, { reset: true })
}

it('源档改正后的过期编辑，恢复到碰巧同号的目标档也不能直接保存', async () => {
  const source = connect('1')
  const data = blank()
  const zone = data.settings.timeZone
  data.observations.push({
    id: 'p',
    level: '100',
    source: 'manual',
    sequence: 0,
    time: { timestamp: at, timeZone: zone, precision: 'minute' },
  })
  const initial = await restore(source, await decodeBackup(encodeBackup(data, true)))
  const row = initial.data.observations[0]
  const key = 'record-edit:p'
  const edit = {
    ...editFields(row, zone),
    note: '原备注',
    zone,
    recordRevision: String(initial.revision),
  }
  await source.writeDraft(initial.generation, key, undefined, JSON.stringify(edit))
  const { next } = await commitFacts(
    source,
    await source.read(),
    [{ type: 'put', fact: { ...row, level: '200' } }],
    at + 1000,
  )
  expect(next.revision).toBe(2)
  expect(readFields(next.data, key)).toEqual(edit)
  const incoming = await decodeBackup(encodeBackup(next.data))
  const target = connect('2')
  const restored = await restore(target, combine(blank(), incoming, 'empty').data)
  expect(restored.revision).toBe(initial.revision)
  expect(restored.data.observations[0].level).toBe('200')
  const fields = readFields(restored.data, key)
  expect(fields.recordRevision).not.toBe(String(restored.revision))
  expect(fields).toEqual({ ...edit, recordRevision: 'review:1' })
  expect(await source.read()).toEqual(next)
  expect(await target.read()).toEqual(restored)
  const again = await restore(connect('3'), await decodeBackup(encodeBackup(restored.data)))
  expect(again.data).toEqual(restored.data)
})

it('改写过的旧档补记保存在 record，恢复到同修订号的空档仍需核对', async () => {
  const source = connect('1')
  const data = blank()
  const zone = data.settings.timeZone
  const time = { timestamp: at, timeZone: zone, precision: 'minute' } as const
  data.observations = [
    { id: 'high', level: '200', source: 'manual', time, sequence: 2 },
    { id: 'low', level: '20', source: 'manual', time, sequence: 4 },
  ]
  data.historyRevision = 4
  data.workspace = [
    { id: 'entry.kind', value: 'level' },
    { id: 'entry.level', value: '1' },
    { id: 'entry.reset', value: 'low' },
    { id: 'entry.revision', value: '4' },
  ]
  const initial = await restore(source, await decodeBackup(encodeBackup(data, true)))
  const gap = timeline(initial.data, at).mistakes[0]
  const edit = {
    ...repairFields(gap, zone),
    ...restoredFields(readFields(initial.data, 'record'), zone, gap),
    note: '确认补记位置',
    zone,
    recordRevision: String(initial.revision),
  }
  await source.writeDraft(initial.generation, 'record', undefined, JSON.stringify(edit))
  const { next } = await commitFacts(
    source,
    await source.read(),
    [{ type: 'put', allowRisk: true, fact: { ...initial.data.observations[0], level: '500' } }],
    at + 1000,
  )
  expect(next.revision).toBe(2)
  const incoming = await decodeBackup(encodeBackup(next.data))
  const plan = combine(blank(), incoming, 'empty')
  expect(plan.warnings.join(' ')).toMatch(/核对/)
  const restored = await restore(connect('2'), plan.data)
  expect(restored.revision).toBe(initial.revision)
  expect(restored.data.observations.map((row) => row.level)).toEqual(['500', '20'])
  expect(readFields(restored.data, 'record')).toEqual({
    ...edit,
    order: 'before:low',
    recordRevision: 'review:1',
  })
  expect(readFields((await source.read()).data, 'record')).toEqual(edit)
})

it('仅旧档绑定补记或指定顺序的等级草稿需核对，普通快记保持原文', () => {
  for (const fields of [
    { reset: 'low' },
    { kind: 'level', position: 'low' },
    { kind: 'level', order: 'before:low' },
  ]) {
    const raw = JSON.stringify({ ...fields, recordRevision: '1' })
    const reviewed = restoredDraft('record', raw)
    expect(JSON.parse(reviewed)).toEqual({ ...fields, recordRevision: 'review:1' })
    expect(restoredDraft('record', reviewed)).toBe(reviewed)
    expect(restoredDraft('record', raw, 1)).toBe(raw)
    expect(JSON.parse(restoredDraft('record', JSON.stringify(fields))).recordRevision).toBe(
      'review:',
    )
  }
  for (const fields of [
    { level: '888', order: 'before:low' },
    { kind: 'level', position: 'keep', reset: '' },
    { kind: 'level', position: 'last' },
    { kind: 'level', order: 'last' },
  ]) {
    const raw = ' ' + JSON.stringify(fields)
    expect(restoredDraft('record', raw)).toBe(raw)
  }
})

it('恢复后保留补记和交易的输入，缺修订也需核对，空草稿、日常草稿和未知格式原样保留', async () => {
  const data = blank()
  data.drafts = Object.freeze({
    'record-repair:a': '{"recordRevision":"1","order":"before:a"}',
    'record-edit:b': '{"note":"没有源版本"}',
    'ledger.rebirth.edit.reset': '{"revision":"1","id":"reset","amount":"12"}',
    'ledger.upgrade.new.[null,null]': '{"revision":"5","id":"new","note":"待核对"}',
    'record-edit:c': ' {} ',
    'record-repair:d': '{unfinished',
    'ledger.upgrade.edit.e': '{}',
    'settlement.reset': '{"amount":"7"}',
    record: '{"level":"888"}',
    calculator: '{}',
    import: ' { "raw": "历史" } ',
  })
  const before = structuredClone(data)
  const first = await restore(connect('1'), data)
  expect(readFields(first.data, 'record-repair:a')).toEqual({
    recordRevision: 'review:1',
    order: 'before:a',
  })
  expect(readFields(first.data, 'record-edit:b')).toEqual({
    recordRevision: 'review:',
    note: '没有源版本',
  })
  expect(readFields(first.data, 'ledger.rebirth.edit.reset')).toEqual({
    revision: 'review:1',
    id: 'reset',
    amount: '12',
  })
  expect(readFields(first.data, 'ledger.upgrade.new.[null,null]')).toEqual({
    revision: 'review:5',
    id: 'new',
    note: '待核对',
  })
  for (const key of Object.keys(data.drafts).slice(4))
    expect(first.data.drafts[key]).toBe(data.drafts[key])
  expect(data).toEqual(before)
  expect(combine(first.data, data, 'merge').data).toEqual(first.data)
})

it('空档中残留的同值草稿不能让相同修订号的外来编辑通过', async () => {
  const target = connect('1')
  const key = 'record-edit:pending'
  const raw = '{"level":"9","recordRevision":"1"}'
  await target.writeDraft(0, key, undefined, raw)
  const restored = await restore(target, { ...blank(), drafts: { [key]: raw } })
  expect(readFields(restored.data, key).recordRevision).toBe('review:1')
})

it('合并跨档别名后只能核对本档目标，保留有效本档草稿，预览后的并发输入使整批恢复回滚', async () => {
  const target = connect('1')
  const incoming = blank()
  incoming.observations.push({
    id: 'remote',
    level: '100',
    source: 'manual',
    sequence: 0,
    time: { timestamp: at, timeZone: 'Asia/Shanghai', precision: 'minute' },
    calculatorReading: {},
  })
  incoming.drafts['record-edit:remote'] = '{"recordRevision":"2","note":"异机输入"}'
  const local = blank()
  local.observations = [{ ...incoming.observations[0], id: 'own' }]
  const start = await restore(target, local)
  const own = '{"recordRevision":"1","order":"before:own"}'
  await target.writeDraft(start.generation, 'record-repair:own', undefined, own)
  const before = await target.read()
  const plan = combine(before.data, incoming, 'merge')
  expect(plan.warnings.join(' ')).toMatch(/核对/)
  await target.writeDraft(before.generation, 'record', undefined, '{"level":"7"}')
  await expect(
    target.commit(before, (draft) => Object.assign(draft, plan.data), at, { reset: true }),
  ).rejects.toThrow(/草稿/)
  const latest = await target.read()
  expect(latest.revision).toBe(before.revision)
  expect(latest.data.aliases).toEqual([])
  expect(latest.data.drafts.record).toBe('{"level":"7"}')
  const after = await restore(target, combine(latest.data, incoming, 'merge').data)
  expect(after.revision).toBe(2)
  expect(after.data.drafts).toEqual({
    ...latest.data.drafts,
    'record-edit:own': '{"recordRevision":"review:2","note":"异机输入"}',
  })
  expect(combine(after.data, incoming, 'merge').data).toEqual(after.data)
})
