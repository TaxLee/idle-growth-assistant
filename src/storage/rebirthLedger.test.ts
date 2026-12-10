import 'fake-indexeddb/auto'
import { afterEach, expect, it } from 'vitest'
import { workbookExample } from '../domain/workbookScenario'
import { saveCalculatorObservation } from './calculator'
import { HistoryDatabase } from './db'
import { timelineAt } from '../domain/timeline'
import { knownRealmChange } from '../domain/history'
import { balancesAt, ledgerDiscrepancies } from '../domain/rebirthLedger'
import { previewImport } from '../import/records'
import { exportBackup, previewRestore, restoreBackup } from './backup'
import { resetSlot } from './resetSlot'
import {
  commitImport,
  deleteRecord,
  readHistory,
  saveRecord,
  saveCurrentSettlement,
} from './history'
import { estimateRate } from '../forecast/predict'
import { parseInstant } from '../domain/historyTime'
import type { HistoryEvent } from '../domain/history'

const database = new HistoryDatabase('rp02-ledger')
afterEach(async () => {
  await database.delete()
  await database.open()
})
const time = parseInstant('2026-10-19T12:00', 'Asia/Shanghai')
const entered = time.timestamp + 86400000
const reset = {
  type: 'rebirth',
  id: 'reset',
  source: 'manual',
  sequence: 0,
  time,
} as const
function save(row: HistoryEvent, revision: number, asOf = entered) {
  return saveRecord(
    row,
    { mode: 'create', expectedRevision: revision, position: 'last', asOf },
    database,
  )
}
it('RP-02 补录转生之前的截点看不到间接生成的 1 级', async () => {
  await save(reset, 0)
  const snapshot = await readHistory(database)
  expect(estimateRate(snapshot, entered - 1).lastObservationId).toBeUndefined()
  expect(estimateRate(snapshot, entered).lastObservedLevel).toBe('1')
})

const huge = '900719925474099312345678901234567890'
const buyTime = { ...time, timestamp: time.timestamp + 3600000 }
const purchase = {
  ...reset,
  id: 'purchase',
  type: 'upgrade',
  rebirthId: reset.id,
  time: buyTime,
  upgradeName: '攻击强化',
  before: { exp: '0', attack: huge },
  after: { attack: String(BigInt(huge) + 1n) },
  costPowerRaw: '2',
} as const

it('RP-02/09 补结算、多笔购买、独立强化与余额分别保留时刻、精度、来源和零', async () => {
  await save(reset, 0)
  const receipt = {
    mode: 'edit',
    position: 'keep',
    expectedRevision: 1,
    asOf: entered + 1,
    balances: { beforeSettlement: '0', afterSettlement: huge },
  } as const
  await saveRecord(
    {
      ...reset,
      actualSettledPowerRaw: huge,
      confirmedFinalLevel: '9007199254740993',
    },
    receipt,
    database,
  )
  const options = {
    mode: 'create',
    position: 'last',
    expectedRevision: 2,
    asOf: entered + 2,
    balances: { afterPurchase: '0' },
  } as const
  await saveRecord(purchase, options, database)
  await expect(saveRecord(purchase, options, database)).rejects.toThrow(/刷新/)
  await save(
    { ...purchase, id: 'buy2', costPowerRaw: '0', before: { attack: '5' } },
    3,
    entered + 3,
  )
  await save(
    {
      ...purchase,
      id: 'standalone',
      rebirthId: undefined,
      before: undefined,
      costPowerRaw: undefined,
    },
    4,
    entered + 4,
  )
  const h = await readHistory(database)
  expect(h.events).toHaveLength(4)
  const old = timelineAt(h, entered)
  expect(old.known).toHaveLength(1)
  expect(old.known[0]).not.toHaveProperty('actualSettledPowerRaw')
  expect(balancesAt(h, entered)).toEqual([])
  expect(
    balancesAt(h, entered + 1).map((b) => [
      b.phase,
      b.powerRaw,
      b.firstKnownAt,
      b.time,
    ]),
  ).toEqual([
    ['beforeSettlement', '0', entered + 1, time],
    ['afterSettlement', huge, entered + 1, time],
  ])
  expect(balancesAt(h, entered + 2).at(-1)).toMatchObject({
    eventId: 'purchase',
    powerRaw: '0',
    time: buyTime,
    source: 'manual',
  })
  expect(h.events.find((e) => e.id === 'purchase')).toMatchObject({
    ...purchase,
    sequence: 2,
    firstKnownAt: entered + 2,
  })
  expect(
    ledgerDiscrepancies(h.events, h.balances).get('purchase')?.join(''),
  ).toContain(String(BigInt(huge) - 2n))
  expect(
    ledgerDiscrepancies(h.events, h.balances).get('buy2')?.join(''),
  ).toContain('攻击力')
  expect(h.balances).toHaveLength(3)
  const stable = h.balances.map((b) => b.id)
  await saveRecord(
    { ...purchase, costPowerRaw: '1' },
    {
      ...options,
      mode: 'edit',
      position: 'keep',
      expectedRevision: 5,
      asOf: entered + 5,
      balances: { afterPurchase: '1' },
    },
    database,
  )
  const edited = await readHistory(database)
  expect(edited.balances.map((b) => b.id)).toEqual(stable)
  expect(balancesAt(edited, entered + 2).at(-1)?.powerRaw).toBe('0')
  expect(balancesAt(edited, entered + 5).at(-1)?.powerRaw).toBe('1')
  await expect(
    deleteRecord(reset.id, 6, database, entered + 6),
  ).rejects.toThrow(/关联/)
  await deleteRecord(purchase.id, 6, database, entered + 6)
  await deleteRecord('buy2', 7, database, entered + 7)
  await deleteRecord(reset.id, 8, database, entered + 8)
  const archived = await readHistory(database)
  expect(timelineAt(archived, entered + 5).known).toHaveLength(4)
  expect(estimateRate(archived, entered + 5).lastObservationId).toBe(reset.id)
  expect(estimateRate(archived, entered + 8).lastObservationId).toBeUndefined()
  expect(balancesAt(archived, entered + 8)).toHaveLength(0)
  expect(balancesAt(archived, entered + 5)).toEqual(
    balancesAt(edited, entered + 5),
  )
  const json = await exportBackup(database)
  expect(JSON.parse(json).schemaVersion).toBe(8)
  const other = new HistoryDatabase('rp2-roundtrip')
  try {
    expect(await previewRestore(json, 'empty', other)).toMatchObject({
      balances: 3,
      deletions: 3,
      events: 1,
      conflicts: [],
    })
    await restoreBackup(json, 'empty', other)
    await restoreBackup(json, 'merge', other)
    expect(await exportBackup(other)).toBe(json)
  } finally {
    await other.delete()
  }
})

it('RP-09 空库迁移 v5，余额未知，旧档按事件前缀回放；后续修订按获知时刻生效', async () => {
  const legacy = JSON.stringify({
    schemaVersion: 5,
    events: [reset],
    observations: [],
    settings: { timeZone: 'Asia/Shanghai' },
    sources: [],
    deletions: [],
    workspace: [],
  })
  await restoreBackup(legacy, 'empty', database)
  expect(timelineAt(await readHistory(database), time.timestamp).known).toEqual(
    [reset],
  )
  await saveRecord(
    { ...reset, actualSettledPowerRaw: '0' },
    {
      mode: 'edit',
      position: 'keep',
      expectedRevision: 1,
      asOf: entered,
      balances: { afterSettlement: '0' },
    },
    database,
  )
  const s = await readHistory(database)
  expect(timelineAt(s, entered - 1).known).toEqual([reset])
  expect(timelineAt(s, entered).known[0]).toMatchObject({
    actualSettledPowerRaw: '0',
  })
  expect(balancesAt(s, entered).map((b) => b.phase)).toEqual([
    'afterSettlement',
  ])
})

it('RP-09 缺失或错序的引用、错误余额、冲突恢复和跨标签过期确认整笔回滚', async () => {
  await save(reset, 0)
  const options = {
    mode: 'create',
    position: 'last',
    expectedRevision: 1,
    asOf: entered + 1,
    balances: { afterPurchase: '0' },
  } as const
  const base = await exportBackup(database)
  for (const invalid of [
    { ...purchase, rebirthId: 'missing' },
    { ...purchase, time: { ...time, timestamp: time.timestamp - 60000 } },
  ]) {
    await expect(saveRecord(invalid, options, database)).rejects.toThrow(
      /关联购买|关联的转生/,
    )
    expect(await exportBackup(database)).toBe(base)
  }
  await expect(
    saveRecord(
      purchase,
      { ...options, balances: { afterPurchase: '1.5' } },
      database,
    ),
  ).rejects.toThrow(/整数/)
  expect(await exportBackup(database)).toBe(base)
  const peer = new HistoryDatabase(database.name)
  try {
    const writes = await Promise.allSettled(
      [database, peer].map((db, i) =>
        saveRecord({ ...purchase, id: 'buy-' + i }, options, db),
      ),
    )
    expect(writes.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const after = await exportBackup(database)
    const conflict = JSON.parse(after)
    conflict.balances[0].versions[0].powerRaw = '999'
    conflict.events.push({ ...reset, id: 'other', time: buyTime, sequence: 20 })
    expect(
      (await previewRestore(JSON.stringify(conflict), 'merge', database))
        .conflicts,
    ).not.toHaveLength(0)
    await expect(
      restoreBackup(JSON.stringify(conflict), 'merge', database),
    ).rejects.toThrow(/冲突/)
    expect(await exportBackup(database)).toBe(after)
    const invalid = JSON.parse(after)
    invalid.balances[0].eventId = 'missing'
    await expect(
      previewRestore(JSON.stringify(invalid), 'merge', database),
    ).rejects.toThrow(/所属事件/)
    await resetSlot(peer)
    await expect(
      saveRecord(
        reset,
        {
          ...options,
          expectedRevision: 0,
          balances: { beforeSettlement: '1' },
        },
        database,
      ),
    ).rejects.toThrow(/重置/)
    expect((await readHistory(peer)).balances).toEqual([])
  } finally {
    peer.close()
  }
})

it('RP-02 同刻高等级、转生与 1 级成对，余额不改变轮次；补录日期环境与等级对早期切点不可见', async () => {
  const parsed = await previewImport('2026.10.19\n12:00 12345\n12:00 1', {
    format: 'txt',
  })
  await commitImport(parsed, { asOf: entered }, database)
  await saveRecord(
    reset,
    {
      mode: 'create',
      position: { beforeId: parsed.observations[1].id },
      expectedRevision: 1,
      asOf: entered + 1,
      balances: { beforeSettlement: '0', afterSettlement: '0' },
    },
    database,
  )
  await save({ ...knownRealmChange(), source: 'manual' }, 2, entered + 2)
  const h = await readHistory(database)
  expect(timelineAt(h, entered - 1).grouping.observations).toEqual([])
  expect(timelineAt(h, entered).grouping.cycles).toHaveLength(2)
  expect(timelineAt(h, entered + 1).known.map((e) => e.id)).toEqual([reset.id])
  const timeline = timelineAt(h, entered + 2)
  expect(timeline.grouping.rebirthLevels.get(reset.id)?.id).toBe(
    parsed.observations[1].id,
  )
  expect(timeline.grouping.observations.map((o) => o.level)).toEqual([
    '12345',
    '1',
  ])
  expect(timeline.grouping.segments.every((s) => s.uncertain)).toBe(true)
  expect(estimateRate(h, entered + 2).rateAaPerDay).toBeUndefined()
})

it('RP-09 同刻确认的购买和删除可恢复，余额写到一半出错时父事件、草稿与修订一起回滚', async () => {
  await save(reset, 0)
  await database.workspace.put({ id: 'entry.note', value: '待提交' })
  const base = await exportBackup(database)
  const fail = () => {
    throw Error('模拟余额写入失败')
  }
  database.balances.hook('creating', fail)
  try {
    await expect(
      saveRecord(
        { ...reset, actualSettledPowerRaw: '100' },
        {
          mode: 'edit',
          expectedRevision: 1,
          position: 'keep',
          asOf: entered,
          balances: { beforeSettlement: '0', afterSettlement: '100' },
        },
        database,
      ),
    ).rejects.toThrow(/余额写入失败/)
  } finally {
    database.balances.hook('creating').unsubscribe(fail)
  }
  expect(await exportBackup(database)).toBe(base)
  await save(purchase, 1)
  await deleteRecord(purchase.id, 2, database, entered)
  await deleteRecord(reset.id, 3, database, entered)
  const target = new HistoryDatabase('rp09-same-tick')
  try {
    const json = await exportBackup(database)
    await restoreBackup(json, 'empty', target)
    expect(await exportBackup(target)).toBe(json)
  } finally {
    await target.delete()
  }
})

it('已核对的五项原值引用可追溯到实测旧版本，后续修改和删除不会改变购买回执', async () => {
  const input = {
    ...workbookExample,
    level: '2',
    rebirthAt: '2026-10-19T12:00',
    observedAt: '2026-10-19T12:05',
    current: ['11', '12', '13', '14', '15'],
    targets: ['999', '999', '999', '999'],
  }
  await saveCalculatorObservation(input, entered, database, { revision: 0 })
  const { events, observations } = await readHistory(database)
  const original = observations[0]
  const before = {
    exp: '11',
    attack: '12',
    bonus: '13',
    crit: '14',
    other: '15',
  }
  const sourced = {
    ...purchase,
    rebirthId: events[0].id,
    before,
    beforeMeasurement: { observationId: original.id, asOf: entered },
  }
  await expect(
    save({ ...sourced, before: { ...before, attack: '999' } }, 1, entered + 1),
  ).rejects.toThrow(/实测版本/)
  await save(sourced, 1, entered + 1)
  await saveRecord(
    { ...original, level: '3' },
    { mode: 'edit', expectedRevision: 2, position: 'keep', asOf: entered + 2 },
    database,
  )
  await deleteRecord(original.id, 3, database, entered + 3)
  const json = await exportBackup(database)
  const target = new HistoryDatabase('rp09-confirmed')
  try {
    const preview = await previewRestore(json, 'empty', target)
    await saveRecord(
      { ...reset, time: { ...time, timestamp: time.timestamp - 60000 } },
      { mode: 'create', expectedRevision: 0, position: 'last', asOf: entered },
      target,
    )
    await expect(
      restoreBackup(json, 'merge', target, preview.revision),
    ).rejects.toThrow(/刷新/)
    expect((await readHistory(target)).events).toHaveLength(1)
    await restoreBackup(json, 'merge', target)
    const result = await readHistory(target)
    expect(result.events.find((e) => e.type === 'upgrade')).toMatchObject({
      before,
      beforeMeasurement: sourced.beforeMeasurement,
    })
    expect(timelineAt(result, entered - 1).grouping.observations).toHaveLength(
      0,
    )
    expect(timelineAt(result, entered).obs[0]).toMatchObject({
      id: original.id,
      level: '2',
    })
  } finally {
    await target.delete()
  }
})

it('转生关联购买草稿在空档恢复后沿用所见版本，备份和重复恢复本身不提交购买', async () => {
  await save(reset, 0)
  await save({ ...purchase, rebirthId: undefined }, 1)
  await database.workspace.bulkPut([
    { id: 'entry.kind', value: 'upgrade' },
    { id: 'entry.rebirthId', value: reset.id },
    { id: 'entry.revision', value: '2' },
    { id: 'entry.id', value: 'new-purchase' },
    { id: 'entry.after.attack', value: '0' },
    { id: 'entry.afterPurchase', value: huge },
  ])
  const json = await exportBackup(database)
  const target = new HistoryDatabase('rp09-draft')
  try {
    await restoreBackup(json, 'empty', target)
    const h = await readHistory(target)
    expect(h.revision).toBe(1)
    expect(h.events).toHaveLength(2)
    expect(h.balances).toHaveLength(0)
    expect((await target.workspace.get('entry.revision'))?.value).toBe('1')
    expect((await target.workspace.get('entry.afterPurchase'))?.value).toBe(
      huge,
    )
    const once = await exportBackup(target)
    await restoreBackup(json, 'merge', target)
    expect(await exportBackup(target)).toBe(once)
  } finally {
    await target.delete()
  }
})

it('本轮到账只修订当前转生，接受零并拒绝覆盖或写到上一轮', async () => {
  const recorded = await save(reset, 0)
  // The later level-one starts a new round only once its observed time arrives.
  const next = { ...buyTime, timestamp: entered + 60000 }
  await saveRecord(
    { id: 'next-one', level: '1', time: next, source: 'manual', sequence: 0 },
    { mode: 'create', expectedRevision: 1, position: 'last', asOf: entered },
    database,
  )
  await expect(
    saveCurrentSettlement(reset.id, '11', 2, next.timestamp, database),
  ).rejects.toThrow(/本轮/)
  await saveCurrentSettlement(reset.id, '0', 2, entered + 1, database)
  await expect(
    saveCurrentSettlement(reset.id, '22', 3, entered + 2, database),
  ).rejects.toThrow(/已记录/)
  const history = await readHistory(database)
  expect(history.events).toHaveLength(1)
  expect(history.events[0]).toMatchObject({
    id: reset.id,
    time,
    sequence: recorded.sequence,
    actualSettledPowerRaw: '0',
  })
  expect(history.balances).toEqual([])
  expect(timelineAt(history, entered).known[0]).not.toHaveProperty(
    'actualSettledPowerRaw',
  )
})
