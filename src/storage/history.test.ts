import 'fake-indexeddb/auto'
import raw from '../../fixtures/level_history_2026.txt?raw'
import Dexie from 'dexie'
import { afterEach, describe, expect, it } from 'vitest'
import { segmentCycles } from '../domain/cycles'
import {
  knownRealmChange,
  type HistoryEvent,
  type Observation,
} from '../domain/history'
import { parseInstant } from '../domain/historyTime'
import { previewImport } from '../import/records'
import { exportBackup, previewRestore, restoreBackup } from './backup'
import { HistoryDatabase } from './db'
import { commitImport, readHistory, saveEvent, saveSettings } from './history'
import type { BackupV1, BackupV8 } from './validation'

const databases: HistoryDatabase[] = []
function database() {
  const database = new HistoryDatabase('test:' + crypto.randomUUID())
  databases.push(database)
  return database
}
afterEach(async () => {
  for (const db of databases.splice(0)) await db.delete()
})
const baseline = raw.slice(raw.indexOf('2026.12.07'))
const edition = '2026.12.08\n00:32 12599390\n10:02 12904900\n' + baseline
const parse = (text: string, known = false) =>
  previewImport(text, { format: 'txt', includeKnownRealmChange: known })
const payload = async (db: HistoryDatabase): Promise<BackupV8> =>
  JSON.parse(await exportBackup(db))
const ordered = '2026.01.01\n12:00 1\n12:00 858\n12:00 1\n12:00 1'
const fixedImportTime = Date.parse('2026-12-09T18:00:00+08:00')
const early = '2026.01.01\n10:00 42'
const later = '2026.01.02\n10:00 57'

describe('事务导入、来源和周期缓存版本', () => {
  it('DATA-05 同分钟重复等级保留序列，多连接并发重试只有一次写入，备份恢复后顺序一致', async () => {
    const a = database(),
      other = new HistoryDatabase(a.name)
    const p = await parse(ordered)
    try {
      const commits = await Promise.all([
        commitImport(p, {}, a),
        commitImport(p, {}, other),
      ])
      expect(commits.map((c) => c.addedObservations).sort()).toEqual([0, 3])
      const saved = await readHistory(a)
      expect(saved.revision).toBe(1)
      expect(saved.sources).toEqual([p.source])
      expect(saved.observations.map((o) => [o.level, o.sourceLine])).toEqual([
        ['1', 2],
        ['858', 3],
        ['1', 4],
      ])
      const recovered = database()
      const backup = await exportBackup(a)
      await restoreBackup(backup, 'empty', recovered)
      expect(await exportBackup(recovered)).toBe(backup)
    } finally {
      other.close()
    }
  })
  it('DATA-06 坏行、取消和全无效输入不写库，选有效行仍保存整份原文', async () => {
    const a = database()
    const p = await parse(early + '\n坏行')
    expect((await readHistory(a)).revision).toBe(0)
    await expect(commitImport(p, {}, a)).rejects.toThrow(/无效行/)
    await expect(
      commitImport(await parse('坏行', true), { validRowsOnly: true }, a),
    ).rejects.toThrow(/有效观测/)
    expect((await readHistory(a)).sources).toHaveLength(0)
    expect(await commitImport(p, { validRowsOnly: true }, a)).toEqual({
      addedObservations: 1,
      addedSources: 1,
      addedEvents: 0,
    })
    expect((await readHistory(a)).sources[0].rawText).toBe(early + '\n坏行')
  })
  it('DATA-06 最后写入元数据时注入异常，已写入的来源、观测和事件全部回滚', async () => {
    const a = database()
    await commitImport(await parse(early), {}, a)
    const snapshot = await readHistory(a)
    const fail = () => {
      throw new Error('模拟磁盘写入失败')
    }
    a.metadata.hook('updating', fail)
    await expect(commitImport(await parse(later, true), {}, a)).rejects.toThrow(
      /模拟磁盘/,
    )
    a.metadata.hook('updating').unsubscribe(fail)
    expect(await readHistory(a)).toEqual(snapshot)
    expect(
      (await commitImport(await parse(later, true), {}, a)).addedEvents,
    ).toBe(1)
  })
  it('DATA-09 编辑明确转生重划周期，版本失效与乐观并发检查在同一事务内生效', async () => {
    const a = database()
    await commitImport(await parse(early + '\n11:00 50\n12:00 60'), {}, a)
    const first = await readHistory(a)
    const [, middle, last] = first.observations
    const event: HistoryEvent = {
      id: 'manual:rebirth',
      source: 'manual',
      type: 'rebirth',
      time: middle.time,
      sequence: 0,
      actualSettledPowerRaw: '9007199254740993000000001',
    }
    await saveEvent(event, first.revision, a)
    const second = await readHistory(a)
    expect(
      segmentCycles(second.observations, second.events).cycles.map(
        (c) => c.observations.length,
      ),
    ).toEqual([1, 3])
    await expect(
      saveEvent({ ...event, time: last.time }, first.revision, a),
    ).rejects.toThrow(/刷新/)
    await saveEvent({ ...event, time: last.time }, second.revision, a)
    const third = await readHistory(a)
    expect(third.revision).toBe(first.revision + 2)
    expect(
      segmentCycles(third.observations, third.events).cycles.map(
        (c) => c.observations.length,
      ),
    ).toEqual([2, 2])
    expect(
      (await commitImport(await parse(early + '\n11:00 50\n12:00 60'), {}, a))
        .addedEvents,
    ).toBe(0)
    expect((await readHistory(a)).revision).toBe(third.revision)
  })
  it('同编号的已恢复手动记录或其他表的数据不能被单次导入遮蔽', async () => {
    const p = await parse(early, true)
    for (const id of [p.observations[0].id, p.source.id, p.events[0].id]) {
      const a = database()
      const o: Observation = {
        id,
        source: 'manual',
        sequence: 0,
        time: p.observations[0].time,
        level: '777',
      }
      const backup: BackupV1 = {
        schemaVersion: 1,
        observations: [o],
        events: [],
        sources: [],
        settings: { timeZone: 'Asia/Shanghai' },
      }
      await restoreBackup(JSON.stringify(backup), 'empty', a)
      await expect(commitImport(p, {}, a)).rejects.toThrow(/冲突/)
      expect(await payload(a)).toEqual({
        ...backup,
        schemaVersion: 8,
        planTrials: [],
        balances: [],
        workspace: [],
        deletions: [],
      })
    }
  })
  it('相同观测时刻但无法核对的跨文件行序阻止整批写入', async () => {
    const a = database()
    await commitImport(await parse(ordered), {}, a)
    const previous = await exportBackup(a)
    await expect(
      commitImport(
        await parse(later + '\n2026.01.01\n12:00 858\n12:00 1'),
        {},
        a,
      ),
    ).rejects.toThrow(/行序/)
    expect(await exportBackup(a)).toBe(previous)
  })
})

describe('版本化备份、原子恢复和迁移', () => {
  it('跨设备合并不能用随机编号决定同刻等级和转生的先后', async () => {
    const local = database(),
      remote = database()
    const time = parseInstant('2026-11-01 12:00', 'Asia/Shanghai')
    const base = { time, source: 'manual' as const, sequence: 2 }
    await local.observations.add({ ...base, level: '8000000', id: 'z-level' })
    await saveEvent({ ...base, type: 'rebirth', id: 'a-rebirth' }, 0, remote)
    for (const [from, into] of [
      [local, remote],
      [remote, local],
    ]) {
      const before = await exportBackup(into)
      const json = await exportBackup(from)
      expect(
        (await previewRestore(json, 'merge', into)).conflicts.join(' '),
      ).toMatch(/同刻/)
      await expect(restoreBackup(json, 'merge', into)).rejects.toThrow(/同刻/)
      expect(await exportBackup(into)).toBe(before)
    }
  })
  it('未选名称的秘境变化可备份恢复，分段后不继承上一段秘境', async () => {
    const a = database(),
      b = database()
    await commitImport(await parse(early + '\n' + later), {}, a)
    const event = {
      id: 'old',
      type: 'realm_change',
      source: 'manual',
      sequence: 0,
      time: parseInstant('2026-01-01 09:00', 'Asia/Shanghai'),
    } as const
    await saveEvent({ ...event, realmName: '未知次元' }, 1, a)
    await saveEvent(
      {
        ...event,
        id: 'new',
        time: parseInstant('2026-01-02 09:00', 'Asia/Shanghai'),
      },
      2,
      a,
    )
    const json = await exportBackup(a)
    await restoreBackup(json, 'empty', b)
    expect(await exportBackup(b)).toBe(json)
    const { observations, events } = await readHistory(b)
    expect(events.find((row) => row.id === 'old')).toHaveProperty(
      'realmName',
      '未知次元',
    )
    expect(events.find((row) => row.id === 'new')).not.toHaveProperty(
      'realmName',
    )
    expect(
      segmentCycles(observations, events).segments.map(
        (s) => s.state.realmName,
      ),
    ).toEqual(['湮灭次元', undefined])
  })

  it('真实历史新版在顶部增加一天，导入和独立备份合并均仅新增两条，保留两份原文和同刻重置', async () => {
    const a = database(),
      b = database(),
      merged = database()
    const old = await parse(baseline, true),
      next = await parse(edition, true)
    await commitImport(old, {}, a)
    const previous = await exportBackup(a)
    await commitImport(next, { asOf: fixedImportTime }, b)
    expect(await commitImport(next, { asOf: fixedImportTime }, a)).toEqual({
      addedObservations: 2,
      addedEvents: 0,
      addedSources: 1,
    })
    const upgraded = await readHistory(a)
    expect(upgraded.observations).toHaveLength(335)
    expect(upgraded.sources.map((s) => s.rawText).sort()).toEqual(
      [baseline, edition].sort(),
    )
    expect(
      segmentCycles(upgraded.observations, upgraded.events).cycles,
    ).toHaveLength(17)
    await restoreBackup(previous, 'empty', merged)
    const newest = await exportBackup(b)
    expect(await previewRestore(newest, 'merge', merged)).toEqual({
      observations: 2,
      events: 0,
      sources: 1,
      deletions: 0,
      balances: 0,
      planTrials: 0,
      forecastChecks: 0,
      revision: 1,
      workspace: 0,
      conflicts: [],
    })
    await restoreBackup(newest, 'merge', merged)
    expect(await exportBackup(merged)).toBe(await exportBackup(a))
    const snap = await exportBackup(merged)
    await restoreBackup(snap, 'merge', merged)
    expect(await exportBackup(merged)).toBe(snap)
  })
  it('跨版本相同原始行保留手动修订；恢复不同内容的独立副本返回冲突，整批回滚', async () => {
    const a = database(),
      b = database(),
      c = database()
    await commitImport(await parse(early), {}, a)
    const edited = await payload(a)
    edited.observations[0].level = '41'
    await restoreBackup(JSON.stringify(edited), 'empty', b)
    const next = await parse(later + '\n' + early)
    await commitImport(next, {}, c)
    const json = await exportBackup(c)
    expect((await previewRestore(json, 'merge', b)).conflicts).toHaveLength(1)
    await expect(restoreBackup(json, 'merge', b)).rejects.toThrow(/冲突/)
    expect(await payload(b)).toEqual(edited)
    await commitImport(next, { asOf: fixedImportTime }, b)
    expect((await readHistory(b)).observations.map((o) => o.level)).toEqual([
      '41',
      '57',
    ])
  })
  it('UNIT-05 超出安全整数的等级、实结神力、强化成本以及日期、来源、设置完整往返', async () => {
    const a = database(),
      b = database()
    await commitImport(
      await parse('2026.10.19\n12:00 9007199254740993123423', true),
      {},
      a,
    )
    const { time } = (await readHistory(a)).observations[0]
    const amount =
      '7349686706686470277744094220392482617769574815460036755252343567'
    await saveEvent(
      {
        id: 'r',
        sequence: 3,
        time,
        type: 'rebirth',
        source: 'manual',
        actualSettledPowerRaw: amount,
      },
      1,
      a,
    )
    await saveEvent(
      {
        id: 'u',
        sequence: 4,
        time,
        type: 'upgrade',
        source: 'manual',
        upgradeName: '说明',
        costPowerRaw: amount,
      },
      2,
      a,
    )
    await saveSettings({ timeZone: 'Pacific/Auckland' }, 3, a)
    const json = await exportBackup(a)
    await restoreBackup(json, 'empty', b)
    expect(await exportBackup(b)).toBe(json)
    expect((await readHistory(b)).events).toContainEqual(
      expect.objectContaining(knownRealmChange()),
    )
    expect((await readHistory(b)).observations[0].level).toBe(
      '9007199254740993123423',
    )
    await expect(restoreBackup(json, 'empty', b)).rejects.toThrow(
      /当前档已有记录或设置/,
    )
  })
  it('恢复预检后库状态改变会重新检查，写入后段失败仍恢复事务前全部表', async () => {
    const a = database(),
      target = database()
    await commitImport(await parse(later, true), {}, a)
    const json = await exportBackup(a)
    expect((await previewRestore(json, 'empty', target)).conflicts).toEqual([])
    await commitImport(await parse(early), {}, target)
    const snapshot = await readHistory(target)
    await expect(restoreBackup(json, 'empty', target)).rejects.toThrow(
      /当前档已有记录或设置/,
    )
    const fail = () => {
      throw new Error('模拟写事件失败')
    }
    target.events.hook('creating', fail)
    await expect(restoreBackup(json, 'merge', target)).rejects.toThrow(
      /模拟写事件/,
    )
    target.events.hook('creating').unsubscribe(fail)
    expect(await readHistory(target)).toEqual(snapshot)
  })
  it('坏 JSON、版本、类型、来源摘要、行号、枚举和精度在写入前拒绝', async () => {
    const a = database(),
      b = database()
    await commitImport(await parse(early, true), {}, a)
    const backup = await payload(a)
    const obs = backup.observations[0]
    const invalid = [
      'bad',
      JSON.stringify({ ...backup, schemaVersion: 99 }),
      JSON.stringify({
        ...backup,
        events: [
          {
            ...backup.events[0],
            time: { ...backup.events[0].time, timestamp: 0 },
          },
        ],
      }),
      JSON.stringify({
        ...backup,
        events: [{ ...backup.events[0], type: 'unknown' }],
      }),
      JSON.stringify({
        ...backup,
        sources: [{ ...backup.sources[0], rawText: '替换' }],
      }),
      JSON.stringify({ ...backup, observations: [{ ...obs, sourceLine: 99 }] }),
      JSON.stringify({
        ...backup,
        observations: [{ ...obs, level: 9007199254740991 }],
      }),
      JSON.stringify({
        ...backup,
        observations: [
          {
            ...obs,
            time: { ...obs.time, timestamp: obs.time.timestamp + 57000 },
          },
        ],
      }),
      JSON.stringify({ ...backup, observations: [{ ...obs, id: '伪造源行' }] }),
      JSON.stringify({
        ...backup,
        events: [{ ...knownRealmChange(), id: obs.id }],
      }),
      JSON.stringify({ ...backup, settings: { timeZone: 'invalid-zone' } }),
    ]
    for (const json of invalid)
      await expect(restoreBackup(json, 'empty', b)).rejects.toThrow()
    expect((await readHistory(b)).revision).toBe(0)
  })
  it('Dexie 升级失败后原版本仍可打开，来源、设置、观测和事件完整', async () => {
    const a = database()
    await commitImport(await parse(early, true), {}, a)
    const snapshot = await exportBackup(a)
    a.close()
    const next = new Dexie(a.name)
    next
      .version(a.verno + 1)
      .stores({ metadata: 'id,revision' })
      .upgrade(async (tx) => {
        await tx.table('observations').clear()
        throw new Error('模拟迁移失败')
      })
    await expect(next.open()).rejects.toThrow(/模拟迁移/)
    next.close()
    await a.open()
    expect(await exportBackup(a)).toBe(snapshot)
  })
})

it('不同版本源行前移：合并手动转生仍位于同刻高等级和 1 之间，手动修改顺序会提示冲突', async () => {
  const a = database(),
    b = database(),
    c = database()
  const raw = '2026.08.24\n02:33 4517809\n02:33 1'
  await commitImport(await parse(raw), {}, a)
  await commitImport(await parse('\n\n\n\n' + raw), {}, b)
  const shifted = await readHistory(b)
  expect(shifted.observations.map((o) => o.sourceLine)).toEqual([6, 7])
  const high = shifted.observations[0]
  await saveEvent(
    {
      id: 'explicit',
      type: 'rebirth',
      source: 'manual',
      time: high.time,
      sequence: high.sequence + 1,
    },
    shifted.revision,
    b,
  )
  const incoming = await exportBackup(b)
  expect((await previewRestore(incoming, 'merge', a)).conflicts).toEqual([])
  await restoreBackup(incoming, 'merge', a)
  const merged = await readHistory(a)
  expect(merged.observations.map((o) => o.sourceLine)).toEqual([2, 3])
  const result = segmentCycles(merged.observations, merged.events)
  expect(
    result.cycles.map((c) => [c.status, c.observations.map((o) => o.level)]),
  ).toEqual([
    ['completed', ['4517809']],
    ['active', ['1']],
  ])
  expect(result.suggestions).toEqual([])
  const modified = await payload(b)
  modified.observations[0].sequence = 99
  await restoreBackup(JSON.stringify(modified), 'empty', c)
  expect(
    (await previewRestore(await exportBackup(c), 'merge', a)).conflicts,
  ).toHaveLength(1)
})

it('v3 保存未填完的预测输入，合并时以整组保留本机情景和导入草稿', async () => {
  const a = database(),
    b = database()
  await a.workspace.bulkPut([
    { id: 'target.exp', value: '' },
    { id: 'levelOverride', value: '20000000' },
    { id: 'import.raw', value: '未完成' },
    { id: 'guides.query', value: '三维' },
  ])
  const json = await exportBackup(a)
  await b.workspace.put({ id: 'target.crit', value: '17500' })
  await expect(restoreBackup(json, 'empty', b)).rejects.toThrow(
    /当前档已有记录或设置/,
  )
  await restoreBackup(json, 'merge', b)
  expect(await b.workspace.toArray()).toEqual([
    { id: 'guides.query', value: '三维' },
    { id: 'import.raw', value: '未完成' },
    { id: 'target.crit', value: '17500' },
  ])
  const empty = database()
  await restoreBackup(json, 'empty', empty)
  expect(await exportBackup(empty)).toBe(json)
  const old = await payload(a)
  const v2 = {
    schemaVersion: 2,
    observations: old.observations,
    events: old.events,
    sources: old.sources,
    settings: old.settings,
    deletions: old.deletions,
  }
  await restoreBackup(JSON.stringify(v2), 'merge', empty)
  expect(await exportBackup(empty)).toBe(json)
  const before = await exportBackup(b)
  await expect(
    restoreBackup(
      JSON.stringify({
        ...old,
        workspace: [{ id: 'entry.zone', value: 'invalid-zone' }],
      }),
      'merge',
      b,
    ),
  ).rejects.toThrow()
  expect(await exportBackup(b)).toBe(before)
})

it('日程与三维目标按组恢复，保留未填完的间隔，拒绝未知字段和无效选项', async () => {
  const source = database(),
    destination = database()
  await source.workspace.bulkPut([
    { id: 'plan.objective', value: 'target' },
    { id: 'plan.common', value: '3' },
    { id: 'plan.intervals', value: '3+' },
  ])
  const backup = await payload(source)
  for (const invalid of [
    { id: 'plan.searchResult', value: '1' },
    { id: 'plan.objective', value: 'unknown' },
    { id: 'plan.horizonPreset', value: '14' },
    { id: 'plan.limited', value: 'true' },
  ]) {
    const json = JSON.stringify({
      ...backup,
      workspace: [...backup.workspace, invalid],
    })
    await expect(restoreBackup(json, 'empty', destination)).rejects.toThrow(
      /页面/,
    )
    expect(await destination.workspace.count()).toBe(0)
  }
  await restoreBackup(JSON.stringify(backup), 'merge', destination)
  expect((await payload(destination)).workspace).toEqual(backup.workspace)
  await destination.workspace.put({ id: 'plan.common', value: '9' })
  await source.workspace.put({ id: 'plan.customDays', value: '14' })
  await restoreBackup(await exportBackup(source), 'merge', destination)
  expect((await destination.workspace.get('plan.common'))?.value).toBe('9')
  expect(await destination.workspace.get('plan.customDays')).toBeUndefined()
})
