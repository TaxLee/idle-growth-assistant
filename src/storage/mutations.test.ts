import 'fake-indexeddb/auto'
import { afterEach, expect, it } from 'vitest'
import Dexie from 'dexie'
import {
  compareTimed,
  type HistoryEvent,
  type Observation,
} from '../domain/history'
import { segmentCycles } from '../domain/cycles'
import { parseInstant } from '../domain/historyTime'
import { previewImport } from '../import/records'
import { HistoryDatabase } from './db'
import {
  commitImport,
  deleteRecord,
  planImport,
  readHistory,
  saveRecord,
  saveScreenshotObservation,
} from './history'
import { exportBackup, previewRestore, restoreBackup } from './backup'

const databases: HistoryDatabase[] = []
function create(name = 'm2:' + crypto.randomUUID()) {
  const db = new HistoryDatabase(name)
  databases.push(db)
  return db
}
afterEach(async () => {
  for (const db of databases.splice(0)) await db.delete()
})
const time = parseInstant('2026-08-24 02:33', 'Asia/Shanghai')
const asOf = time.timestamp + 86400000
const text = '2026.08.24\n02:33 4517809\n02:33 1'
const parse = (s: string, includeKnownRealmChange = false) =>
  previewImport(s, { format: 'txt', includeKnownRealmChange })
const observation: Observation = {
  id: 'manual-level',
  source: 'manual',
  sequence: 0,
  time,
  level: '2',
}

it('新增、并发修订与删除都检查快照版本，失败不会覆盖原等级', async () => {
  const a = create()
  await saveRecord(
    observation,
    { mode: 'create', expectedRevision: 0, position: 'last', asOf },
    a,
  )
  const snapshot = await readHistory(a),
    row = snapshot.observations[0]
  await expect(
    saveRecord(
      row,
      { mode: 'create', expectedRevision: 1, position: 'last', asOf },
      a,
    ),
  ).rejects.toThrow(/已存在/)
  const b = new HistoryDatabase(a.name)
  try {
    const edit = (level: string, db: HistoryDatabase) =>
      saveRecord(
        { ...row, level },
        { mode: 'edit', expectedRevision: 1, position: 'keep', asOf },
        db,
      )
    const result = await Promise.allSettled([edit('42', a), edit('43', b)])
    expect(result.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const snap = await readHistory(a)
    expect(snap.revision).toBe(2)
    expect(snap.observations[0].editedAt).toBe(asOf)
    await expect(deleteRecord(row.id, 1, b)).rejects.toThrow(/刷新/)
    expect(await readHistory(a)).toEqual(snap)
    await deleteRecord(row.id, snap.revision, a)
    await expect(
      saveRecord(
        row,
        { mode: 'edit', expectedRevision: 3, position: 'keep', asOf },
        b,
      ),
    ).rejects.toThrow(/删除/)
  } finally {
    b.close()
  }
})

it('编辑导入观测保留来源与原文，删除修订和日期级事件在重复导入及备份恢复后均保持', async () => {
  const a = create(),
    b = create(),
    p = await parse(text, true)
  await commitImport(p, { asOf }, a)
  const [high, reset] = p.observations
  await expect(
    saveRecord(
      { ...high, sourceLine: 3 },
      { mode: 'edit', expectedRevision: 1, position: 'keep', asOf },
      a,
    ),
  ).rejects.toThrow(/保留原始来源/)
  await saveRecord(
    { ...high, level: '4500000', note: '检查后修订' },
    { mode: 'edit', expectedRevision: 1, position: 'keep', asOf },
    a,
  )
  const edited = await readHistory(a)
  expect(edited.observations[0]).toMatchObject({
    sourceFileId: p.source.id,
    sourceLine: 2,
    level: '4500000',
    editedAt: asOf,
  })
  expect(edited.sources[0].rawText).toBe(text)
  await deleteRecord(reset.id, 2, a)
  await deleteRecord(p.events[0].id, 3, a)
  expect(planImport(p, await readHistory(a)).deletedObservations).toBe(1)
  expect(await commitImport(p, { asOf }, a)).toEqual({
    addedObservations: 0,
    addedEvents: 0,
    addedSources: 0,
  })
  const json = await exportBackup(a),
    backup = JSON.parse(json)
  expect(backup.schemaVersion).toBe(8)
  expect(backup.deletions).toHaveLength(2)
  expect((await previewRestore(json, 'empty', b)).deletions).toBe(2)
  await restoreBackup(json, 'empty', b)
  await commitImport(p, {}, b)
  expect(await exportBackup(b)).toBe(json)
  expect((await readHistory(b)).observations).toHaveLength(1)
  expect((await readHistory(b)).events).toHaveLength(0)
  const different = await parse('2026.08.24\n02:33 4517809\n02:33 2')
  await expect(commitImport(different, {}, b)).rejects.toThrow(/行序/)
})

it('删除标记与另一备份中的活动记录冲突，两个合并方向均整批拒绝', async () => {
  const a = create(),
    b = create(),
    fresh = create()
  const p = await parse(text)
  await commitImport(p, { asOf }, a)
  await commitImport(p, {}, b)
  await deleteRecord(p.observations[0].id, 1, a)
  const active = await exportBackup(b),
    deleted = await exportBackup(a)
  for (const [target, source] of [
    [b, deleted],
    [a, active],
  ] as const) {
    const initial = await exportBackup(target)
    expect(
      (await previewRestore(source, 'merge', target)).conflicts.length,
    ).toBeGreaterThan(0)
    await expect(restoreBackup(source, 'merge', target)).rejects.toThrow(/冲突/)
    expect(await exportBackup(target)).toBe(initial)
  }
  const invalid = JSON.parse(deleted)
  invalid.deletions[0].sourceLine = 3
  await expect(
    restoreBackup(JSON.stringify(invalid), 'empty', fresh),
  ).rejects.toThrow(/原始行/)
  expect((await readHistory(fresh)).revision).toBe(0)
})

it('插入同刻转生可安放在两条观测之间，挤满时仅重排同刻且保持旧行的相对顺序', async () => {
  const a = create(),
    p = await parse(text)
  await commitImport(p, { asOf }, a)
  const [high, reset] = p.observations
  const event: HistoryEvent = {
    id: 'manual-rebirth',
    source: 'manual',
    sequence: 0,
    time,
    type: 'rebirth',
    actualSettledPowerRaw: '2',
  }
  await saveRecord(
    event,
    {
      mode: 'create',
      position: { beforeId: reset.id },
      expectedRevision: 1,
      asOf,
    },
    a,
  )
  await expect(
    saveRecord(
      {
        ...event,
        id: 'manual-upgrade',
        type: 'upgrade',
        upgradeName: '升级',
        actualSettledPowerRaw: undefined,
      } as HistoryEvent,
      {
        mode: 'create',
        position: { beforeId: event.id },
        expectedRevision: 2,
        asOf,
      },
      a,
    ),
  ).rejects.toThrow(/无法识别字段/)
  await saveRecord(
    {
      id: 'upgrade',
      type: 'upgrade',
      source: 'manual',
      time,
      sequence: 0,
      upgradeName: '升级',
    },
    {
      mode: 'create',
      position: { beforeId: event.id },
      expectedRevision: 2,
      asOf,
    },
    a,
  )
  const saved = await readHistory(a)
  const rows = [...saved.observations, ...saved.events]
    .filter((r) => r.time.precision !== 'date')
    .map((r) => ({ ...r, time: r.time as typeof time }))
    .sort(compareTimed)
  expect(rows.map((r) => r.id)).toEqual([
    high.id,
    'upgrade',
    event.id,
    reset.id,
  ])
  expect(
    segmentCycles(saved.observations, saved.events).cycles.map((c) =>
      c.observations.map((o) => o.level),
    ),
  ).toEqual([['4517809'], ['1']])
})

it('删除后段发生写入失败时原行、删除标记及版本一起回滚', async () => {
  const a = create()
  await commitImport(await parse(text), {}, a)
  const old = await readHistory(a)
  const fail = () => {
    throw Error('模拟存储配额失败')
  }
  a.metadata.hook('updating', fail)
  await expect(
    deleteRecord(old.observations[0].id, old.revision, a),
  ).rejects.toThrow(/配额/)
  a.metadata.hook('updating').unsubscribe(fail)
  expect(await readHistory(a)).toEqual(old)
})

it('现有 Dexie v1 与 JSON v1 均无损迁移，删除表从空集开始', async () => {
  const name = 'm2-legacy:' + crypto.randomUUID()
  const old = new Dexie(name)
  old.version(1).stores({
    observations: 'id, sourceFileId, time.timestamp',
    events: 'id, type',
    sources: 'id',
    metadata: 'id',
  })
  await old.table('observations').add(observation)
  await old
    .table('metadata')
    .put({ id: 'state', revision: 9, settings: { timeZone: 'UTC' } })
  old.close()
  const a = create(name),
    b = create()
  const snap = await readHistory(a)
  expect(snap).toMatchObject({
    observations: [observation],
    deletions: [],
    revision: 9,
    settings: { timeZone: 'UTC' },
  })
  const backup = JSON.stringify({
    schemaVersion: 1,
    observations: [observation],
    events: [],
    sources: [],
    settings: snap.settings,
  })
  await restoreBackup(backup, 'empty', b)
  expect(await exportBackup(a)).toBe(await exportBackup(b))
})

it('同一截图重试只写一次，另一张同刻的 1 级截图仍是独立源记录', async () => {
  const database = create()
  const row = {
    ...observation,
    source: 'screenshot' as const,
    screenshotText: '原图',
    level: '1',
  }
  const options = { asOf, expectedRevision: 0 }
  const results = await Promise.all([
    saveScreenshotObservation(
      { ...row, id: 'screenshot:sha-a:time:1' },
      options,
      database,
    ),
    saveScreenshotObservation(
      { ...row, id: 'screenshot:sha-a:time:1' },
      options,
      database,
    ),
  ])
  expect(results.map((x) => x.created).sort()).toEqual([false, true])
  await saveScreenshotObservation(
    { ...row, id: 'screenshot:sha-b:time:1' },
    { ...options, expectedRevision: 1 },
    database,
  )
  const snapshot = await readHistory(database)
  expect(snapshot.observations).toHaveLength(2)
  expect(segmentCycles(snapshot.observations).cycles).toHaveLength(2)
})

it('同刻配对的一次补记在旧转生事件上保存，删除显式 1 级后仍能读取原实收和转生前等级', async () => {
  const database = create(),
    save = { asOf, mode: 'create' as const, position: 'last' as const }
  const event = {
    id: 'r',
    sequence: 0,
    type: 'rebirth' as const,
    source: 'manual' as const,
    time,
    actualSettledPowerRaw: '0',
    confirmedFinalLevel: '55',
  }
  await saveRecord(event, { ...save, expectedRevision: 0 }, database)
  const row = await saveRecord(
    { ...observation, level: '1' },
    { ...save, expectedRevision: 1 },
    database,
  )
  if (!('level' in row)) throw Error('等级未保存')
  await saveRecord(
    { ...row, confirmedFinalLevel: '99' },
    { asOf: asOf + 1, expectedRevision: 2, mode: 'edit', position: 'keep' },
    database,
  )
  await deleteRecord(row.id, 3, database, asOf + 2)
  const snapshot = await readHistory(database)
  expect(snapshot.events).toMatchObject([
    {
      id: 'r',
      actualSettledPowerRaw: '0',
      confirmedFinalLevel: '99',
      revisions: [{ row: { confirmedFinalLevel: '55' } }],
    },
  ])
  expect(
    segmentCycles(snapshot.observations, snapshot.events).cycles,
  ).toHaveLength(1)
})
