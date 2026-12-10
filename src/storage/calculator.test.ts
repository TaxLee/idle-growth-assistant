import 'fake-indexeddb/auto'
import { afterEach, expect, it } from 'vitest'
import { HistoryDatabase } from './db'
import {
  readHistory,
  commitImport,
  saveRecord,
  planImport,
  deleteRecord,
} from './history'
import { CalculatorDeclineError, saveCalculatorObservation } from './calculator'
import { exportBackup, previewRestore, restoreBackup } from './backup'
import { nextCycleForecast } from '../forecast/nextCycle'
import { workbookExample } from '../domain/workbookScenario'
import { previewImport } from '../import/records'
import { estimateRate } from '../forecast/estimate'
import { parseInstant } from '../domain/historyTime'
import { integerCubeRoot } from '../domain/power'

const db = new HistoryDatabase('calculator-test:' + crypto.randomUUID())
const asOf = Date.parse('2026-12-08T10:02:00+08:00')
const point = (day: number, hour: string, level: string) => ({
  ...workbookExample,
  level,
  observedAt: '2026-10-' + day + 'T' + hour + ':00',
  rebirthAt: '2026-10-' + day + 'T00:00',
})
const save = (day: number, hour: string, level: string) =>
  saveCalculatorObservation(point(day, hour, level), asOf, db)
afterEach(async () => {
  await db.delete()
  await db.open()
})

it('同一实测并发保存只写一次，复用导入观测和重置，JSON 往返保留计算器输入', async () => {
  await commitImport(
    await previewImport('2026.10.10\n00:00 1\n06:00 1200000', {
      format: 'txt',
    }),
    { asOf },
    db,
  )
  const before = await readHistory(db)
  expect(
    (
      await Promise.all([save(10, '06', '1200000'), save(10, '06', '1200000')])
    ).sort(),
  ).toEqual([false, true])
  const after = await readHistory(db)
  expect(after.observations.map((o) => o.id)).toEqual(
    before.observations.map((o) => o.id),
  )
  expect(after.observations[1].source).toBe('txt_import')
  expect(after.events).toHaveLength(0)
  expect(estimateRate(after, asOf).lastObservedLevel).toBe('1200000')
  const backup = await exportBackup(db)
  expect(JSON.parse(backup).schemaVersion).toBe(8)
  await db.delete()
  await db.open()
  await restoreBackup(backup, 'empty', db)
  expect((await readHistory(db)).observations).toEqual(after.observations)
})

it('按转生后的相同时长跨轮估计，单轮、不同属性、越界和未来记录无法补足样本', async () => {
  for (const day of [10, 12]) {
    await save(day, '06', day === 10 ? '1000000' : '2000000')
    await save(day, '18', day === 10 ? '2000000' : '3000000')
  }
  const history = await readHistory(db)
  expect(history.events).toHaveLength(2)
  const results = nextCycleForecast(history, workbookExample.current, asOf)
  expect(results[0]).toMatchObject({
    count: 2,
    level: integerCubeRoot(4500000000000000000n),
  })
  expect(results[1]).toMatchObject({
    count: 2,
    level: integerCubeRoot(11000000000000000000n),
  })
  expect(results[2]).toEqual({ label: '24 小时', count: 0 })
  expect(
    nextCycleForecast(
      history,
      ['12', ...workbookExample.current.slice(1)],
      asOf,
    )[0].count,
  ).toBe(0)
  const cutoff = parseInstant('2026-10-12T06:00', 'Asia/Shanghai').timestamp
  expect(
    nextCycleForecast(history, workbookExample.current, cutoff)[0],
  ).toEqual({ label: '6 小时', count: 0 })
  const changed = {
    ...history,
    events: [
      ...history.events,
      {
        id: 'realm',
        source: 'manual' as const,
        type: 'realm_change' as const,
        sequence: 2,
        time: parseInstant('2026-10-11T10:00', 'Asia/Shanghai'),
        realmName: '混沌次元',
      },
    ],
  }
  expect(
    nextCycleForecast(changed, workbookExample.current, asOf)[0].count,
  ).toBe(1)
})

it('时间冲突、未来观测和导致相邻等级下降的输入不会留下部分写入', async () => {
  await save(10, '06', '1200000')
  const backup = await exportBackup(db)
  await expect(save(10, '06', '1300000')).rejects.toThrow(/同一时刻/)
  await expect(
    saveCalculatorObservation(
      { ...point(10, '12', '1800000'), rebirthAt: '2026-10-09T20:00' },
      asOf,
      db,
    ),
  ).rejects.toThrow(/周期冲突/)
  await expect(
    saveCalculatorObservation(point(12, '06', '1000000'), 0, db),
  ).rejects.toThrow(/晚于现在/)
  await expect(save(10, '18', '1000000')).rejects.toThrow(/下降/)
  await expect(
    saveCalculatorObservation(
      {
        ...point(10, '06', '1200000'),
        observedAt: '2026-10-10T04:00',
        rebirthAt: '2026-10-10T02:00',
      },
      asOf,
      db,
    ),
  ).rejects.toThrow(/改变/)
  expect(await exportBackup(db)).toBe(backup)
})

it('沿用同分钟已有的先高等级后转生顺序，把计算器实测归入结束的那轮', async () => {
  const original = await previewImport(
    '2026.10.10\n00:00 1\n06:00 1200000\n06:00 1',
    { format: 'txt' },
  )
  await commitImport(original, { asOf }, db)
  await save(10, '06', '1200000')
  const rows = (await readHistory(db)).observations
  expect(rows.map((row) => row.level)).toEqual(['1', '1200000', '1'])
  expect(rows[1].calculator?.level).toBe('1200000')
  expect(rows[2].calculator).toBeUndefined()
})

it.each([
  {},
  { levelOverride: '1000' },
  { experienceOverride: '23140' },
  { levelOverride: '1000', experienceOverride: '23140' },
])('原机 JSON 合并与明确目标缺省值一致 %j', async (overrides) => {
  const input = {
    ...point(10, '06', '1200000'),
    levelOverride: undefined,
    experienceOverride: undefined,
    ...overrides,
  }
  await saveCalculatorObservation(input, asOf, db)
  const json = await exportBackup(db)
  expect(await previewRestore(json, 'merge', db)).toMatchObject({
    conflicts: [],
    observations: 0,
    events: 0,
  })
  const legacy = JSON.parse(json)
  legacy.schemaVersion = 4
  delete legacy.planTrials
  delete legacy.balances
  for (const row of [...legacy.events, ...legacy.observations])
    delete row.firstKnownAt
  expect(
    await previewRestore(JSON.stringify(legacy), 'merge', db),
  ).toMatchObject({ conflicts: [], observations: 0, events: 0 })
  const changed = JSON.parse(json)
  changed.observations[0].calculator.current[0] = '1'
  expect(
    (await previewRestore(JSON.stringify(changed), 'merge', db)).conflicts,
  ).not.toHaveLength(0)
})

it('两机同一实测及起点只合并一次，可继续追加和重复恢复', async () => {
  const other = new HistoryDatabase('peer:' + crypto.randomUUID())
  try {
    await save(10, '06', '1200000')
    await saveCalculatorObservation(point(10, '06', '1200000'), asOf, other)
    const json = await exportBackup(other)
    expect(await previewRestore(json, 'merge', db)).toMatchObject({
      observations: 0,
      events: 0,
      conflicts: [],
    })
    await restoreBackup(json, 'merge', db)
    expect(await save(10, '18', '1900000')).toBe(true)
    const delta = await exportBackup(db)
    expect(await restoreBackup(delta, 'merge', other)).toMatchObject({
      observations: 1,
      events: 0,
    })
    expect(await restoreBackup(delta, 'merge', other)).toMatchObject({
      observations: 0,
      events: 0,
    })
    expect((await readHistory(other)).observations).toHaveLength(2)
  } finally {
    await other.delete()
  }
})

it('反向导入可核对转生及等级，保留原文、快照、行号；重复导入与空库恢复一致', async () => {
  await save(10, '06', '1200000')
  const parsed = await previewImport(
    '2026.10.10\n00:00 1\n06:00 1200000\n06:00 1',
    { format: 'txt' },
  )
  const before = await readHistory(db)
  const { candidates } = planImport(parsed, before)
  expect(candidates.map((c) => c.row.sourceLine)).toEqual([2, 3])
  await expect(commitImport(parsed, {}, db)).rejects.toThrow(/核对/)
  const matches = Object.fromEntries(
    candidates.map((c) => [c.row.id, c.peers[0].id]),
  )
  await commitImport(parsed, { matches, expectedRevision: before.revision }, db)
  const after = await readHistory(db)
  expect(after.observations.map((o) => o.level)).toEqual(['1200000', '1'])
  expect(after.observations[0].calculator).toBeDefined()
  expect(after.sources[0]).toMatchObject({
    rawText: parsed.source.rawText,
    matches: [{ line: 2 }, { line: 3 }],
  })
  const other = new HistoryDatabase('matched:' + crypto.randomUUID())
  try {
    await restoreBackup(await exportBackup(db), 'empty', other)
    expect(await commitImport(parsed, {}, other)).toMatchObject({
      addedObservations: 0,
    })
    expect((await readHistory(other)).observations).toEqual(after.observations)
  } finally {
    await other.delete()
  }
})

it('修订点重新确认时保留原快照，验证并发版本；失效的异属性快照不排除其他点', async () => {
  for (const day of [10, 12])
    for (const [hour, level] of [
      ['06', '1000000'],
      ['18', '2000000'],
    ])
      await save(day, hour, level)
  const input = {
    ...point(10, '09', '1300000'),
    current: ['1', ...workbookExample.current.slice(1)],
  }
  await saveCalculatorObservation(input, asOf, db)
  const before = await readHistory(db)
  const row = before.observations.find((o) => o.level === '1300000')!
  await saveRecord(
    { ...row, level: '1400000' },
    { mode: 'edit', expectedRevision: before.revision, position: 'keep', asOf },
    db,
  )
  const corrected = await readHistory(db)
  expect(
    nextCycleForecast(corrected, workbookExample.current, asOf)[0].count,
  ).toBe(2)
  const confirm = {
    ...input,
    level: '1400000',
    current: workbookExample.current,
  }
  await expect(
    saveCalculatorObservation(confirm, asOf, db, {
      recordId: row.id,
      revision: before.revision,
    }),
  ).rejects.toThrow(/刷新/)
  await saveCalculatorObservation(confirm, asOf, db, {
    recordId: row.id,
    revision: corrected.revision,
  })
  const after = await readHistory(db)
  expect(after.observations).toHaveLength(5)
  expect(after.events).toHaveLength(2)
  const saved = after.observations.find((o) => o.id === row.id)!
  expect(saved.calculator).toEqual(confirm)
  expect(saved.revisions?.at(-1)?.row).toMatchObject({ calculator: input })
  expect(nextCycleForecast(after, workbookExample.current, asOf)[0].count).toBe(
    2,
  )
})

it('非法预算可保留为草稿，合法实测独立保存并通过备份校验', async () => {
  const input = {
    ...point(10, '06', '1000'),
    targets: ['10', '', '', ''],
    levelOverride: '',
  }
  await saveCalculatorObservation(input, asOf, db)
  const json = await exportBackup(db)
  await db.delete()
  await db.open()
  await restoreBackup(json, 'empty', db)
  expect((await readHistory(db)).observations[0].calculator).toEqual(input)
  for (const invalid of [
    { current: ['-1', '0', '0', '0', '0'] },
    { experiencePerMinute: '0' },
    { level: '-1' },
    { rebirthAt: '2026-10-11T00:00' },
  ])
    await expect(
      saveCalculatorObservation({ ...input, ...invalid }, asOf, db),
    ).rejects.toThrow()
  expect(await exportBackup(db)).toBe(json)
})

it('合并已确认的两机编号在往返后继续尊重删除和真实内容冲突', async () => {
  const peer = new HistoryDatabase('delete-peer:' + crypto.randomUUID())
  try {
    await save(10, '06', '1200000')
    await saveCalculatorObservation(point(10, '06', '1200000'), asOf, peer)
    const remote = await exportBackup(peer)
    await restoreBackup(remote, 'merge', db)
    await restoreBackup(await exportBackup(db), 'merge', peer)
    const h = await readHistory(db)
    await deleteRecord(h.observations[0].id, h.revision, db)
    expect(
      (await previewRestore(remote, 'merge', db)).conflicts.length,
    ).toBeGreaterThan(0)
    expect(
      (await previewRestore(await exportBackup(db), 'merge', peer)).conflicts
        .length,
    ).toBeGreaterThan(0)
    expect((await readHistory(db)).observations).toHaveLength(0)
  } finally {
    await peer.delete()
  }
})

it('原库已过期的草稿在空库恢复时保留输入并保持待核对', async () => {
  await save(10, '06', '1200000')
  const h = await readHistory(db)
  const target = h.observations[0]
  await db.workspace.bulkPut([
    { id: 'entry.existing', value: target.id },
    { id: 'entry.revision', value: String(h.revision) },
    { id: 'entry.note', value: '尚未提交' },
  ])
  await save(10, '18', '1900000')
  const backup = await exportBackup(db)
  await db.delete()
  await db.open()
  await restoreBackup(backup, 'empty', db)
  expect((await db.workspace.get('entry.note'))?.value).toBe('尚未提交')
  expect(Number((await db.workspace.get('entry.revision'))?.value)).not.toBe(
    (await readHistory(db)).revision,
  )
})

it('导入时可明确保留独立的同刻等级，重试不会重复询问', async () => {
  const input = point(10, '06', '1200000')
  await saveCalculatorObservation(input, asOf, db)
  const parsed = await previewImport('2026.10.10\n06:00 1200000', {
    format: 'txt',
  })
  const h = await readHistory(db)
  await commitImport(
    parsed,
    {
      matches: { [parsed.observations[0].id]: null },
      expectedRevision: h.revision,
    },
    db,
  )
  expect((await readHistory(db)).observations.map((o) => o.source)).toEqual([
    'manual',
    'txt_import',
  ])
  expect(await commitImport(parsed, {}, db)).toMatchObject({
    addedObservations: 0,
  })
})
it('真实属性切换分开覆盖区间，未确认下降整轮排除', async () => {
  for (const day of [10, 12]) {
    await save(day, '06', '1000000')
    await save(day, '12', '1500000')
    await save(day, '18', '2000000')
  }
  const good = await readHistory(db)
  const attributed = {
    ...good,
    observations: good.observations.map((o, i) =>
      i === 2
        ? {
            ...o,
            calculator: {
              ...o.calculator!,
              current: ['1', ...workbookExample.current.slice(1)],
            },
          }
        : o,
    ),
  }
  expect(
    nextCycleForecast(attributed, workbookExample.current, asOf)
      .slice(0, 2)
      .map((r) => r.count),
  ).toEqual([2, 2])
  const between = {
    ...good,
    observations: good.observations.map((o, i) =>
      i === 1
        ? {
            ...o,
            calculator: {
              ...o.calculator!,
              current: ['1', ...workbookExample.current.slice(1)],
            },
          }
        : o,
    ),
  }
  expect(
    nextCycleForecast(between, workbookExample.current, asOf)[1].count,
  ).toBe(1)
  const decline = {
    ...good,
    observations: good.observations.map((o, i) =>
      i === 1 ? { ...o, level: '900000' } : o,
    ),
  }
  expect(
    nextCycleForecast(decline, workbookExample.current, asOf)[0].count,
  ).toBe(1)
})

it('不同等级与独立手动转生遇到同刻需核对，合并失败不改变本机顺序', async () => {
  const peer = new HistoryDatabase('ambiguous-peer:' + crypto.randomUUID())
  try {
    await save(10, '06', '1200000')
    await saveCalculatorObservation(point(10, '06', '1300000'), asOf, peer)
    const remote = await exportBackup(peer)
    const before = await exportBackup(db)
    const plan = await previewRestore(remote, 'merge', db)
    expect(plan.conflicts.join(' ')).toMatch(/1300000 级.*1200000 级/)
    await expect(restoreBackup(remote, 'merge', db)).rejects.toThrow(/同刻/)
    expect(await exportBackup(db)).toBe(before)
    // Restore two distinct recorded resets without coalescing their original positions.
    const original = JSON.parse(before)
    original.events.push({
      ...original.events[0],
      id: 'another-reset',
      sequence: 3,
      note: '人工确认的第二次转生',
    })
    await db.delete()
    await db.open()
    await restoreBackup(JSON.stringify(original), 'empty', db)
    expect(
      (await readHistory(db)).events.map((r) => r.sequence).sort(),
    ).toEqual([2, 3])
    expect(
      (await previewRestore(remote, 'merge', db)).conflicts.length,
    ).toBeGreaterThan(0)
  } finally {
    await peer.delete()
  }
})

it('只保留已填的实测，不推断转生；不同目标重复保存不新增版本', async () => {
  const input = {
    ...point(10, '06', '1200000'),
    current: ['', '12', '', '', ''],
    experiencePerMinute: '0.75',
    rebirthAt: '',
  }
  await saveCalculatorObservation(input, asOf, db)
  const history = await readHistory(db)
  expect(history.observations[0]).toMatchObject({
    level: '1200000',
    observedPanel: { attack: '12' },
    calculatorReading: { experiencePerMinute: '0.75', experienceUnit: 'CC' },
  })
  expect(history.observations[0].calculator).toBeUndefined()
  expect(history.events).toHaveLength(0)
  expect(
    await saveCalculatorObservation({ ...input, levelOverride: '9' }, asOf, db),
  ).toBe(false)
  expect((await readHistory(db)).revision).toBe(history.revision)
  const json = await exportBackup(db)
  expect(JSON.parse(json).schemaVersion).toBe(10)
  await db.delete()
  await db.open()
  await restoreBackup(json, 'empty', db)
  expect((await readHistory(db)).observations).toEqual(history.observations)
})

it('完整快照重试忽略目标和缺省的可选测量值', async () => {
  const input = point(10, '06', '1200000')
  await saveCalculatorObservation(input, asOf, db)
  for (const different of [
    { ...input, targets: ['10', '20', '30', '40'] },
    {
      ...input,
      rebirthAt: '',
      current: ['', '', '', '', ''],
      experiencePerMinute: '',
    },
  ])
    expect(await saveCalculatorObservation(different, asOf, db)).toBe(false)
  expect((await readHistory(db)).observations[0].revisions).toBeUndefined()
})

it('下降只确认同一份实测及最新版本，保留实际等级且不新增重置', async () => {
  await save(10, '06', '1200')
  const lower = {
    ...point(10, '18', '1000'),
    current: ['', '', '', '', ''],
    rebirthAt: '',
  }
  const history = await readHistory(db)
  const before = await exportBackup(db)
  const decline = await saveCalculatorObservation(lower, asOf, db).catch(
    (error: unknown) => error,
  )
  expect(decline).toBeInstanceOf(CalculatorDeclineError)
  if (!(decline instanceof CalculatorDeclineError)) throw Error('缺少下降确认')
  const confirmation = {
    revision: decline.revision,
    declineMeasurement: decline.measurement,
  }
  expect(confirmation.revision).toBe(history.revision)
  expect(await exportBackup(db)).toBe(before)
  await expect(
    saveCalculatorObservation(
      { ...lower, level: '900' },
      asOf,
      db,
      confirmation,
    ),
  ).rejects.toBeInstanceOf(CalculatorDeclineError)
  await save(10, '07', '1250')
  await expect(
    saveCalculatorObservation(lower, asOf, db, confirmation),
  ).rejects.toThrow(/刷新/)
  const fresh = await saveCalculatorObservation(lower, asOf, db).catch(
    (error: unknown) => error,
  )
  expect(fresh).toBeInstanceOf(CalculatorDeclineError)
  if (!(fresh instanceof CalculatorDeclineError))
    throw Error('缺少最新下降确认')
  await saveCalculatorObservation(lower, asOf, db, {
    revision: fresh.revision,
    declineMeasurement: fresh.measurement,
  })
  const final = await readHistory(db)
  expect(final.observations.map((o) => o.level)).toEqual([
    '1200',
    '1250',
    '1000',
  ])
  expect(final.events).toHaveLength(1)
  await saveCalculatorObservation(
    { ...lower, level: '1', observedAt: '2026-10-10T19:00' },
    asOf,
    db,
  )
  expect((await readHistory(db)).events).toHaveLength(1)
})

it('分次补录实测保留部分面板、真实经验和原始导入来源；备份保留修订及删除镜像', async () => {
  await commitImport(
    await previewImport('2026.10.10\n06:00 1200000', { format: 'txt' }),
    { asOf },
    db,
  )
  const raw = point(10, '06', '1200000')
  const input = {
    ...raw,
    rebirthAt: '',
    experiencePerMinute: '',
    current: ['', '', '', '', ''],
  }
  await saveCalculatorObservation(input, asOf, db)
  const base = (await readHistory(db)).observations[0]
  expect(base.calculatorReading).toEqual({})
  expect(base.observedPanel).toBeUndefined()
  expect(base.source).toBe('txt_import')
  await saveCalculatorObservation(
    {
      ...input,
      current: [raw.current[0], '', '', '', ''],
      experiencePerMinute: '57.43',
    },
    asOf,
    db,
  )
  await saveCalculatorObservation(
    { ...input, current: ['', raw.current[1], '', '', ''] },
    asOf,
    db,
  )
  const part = (await readHistory(db)).observations[0]
  expect(part.observedPanel).toEqual({
    exp: raw.current[0],
    attack: raw.current[1],
  })
  expect(part.calculatorReading).toEqual({
    experiencePerMinute: '57.43',
    experienceUnit: 'CC',
  })
  const rest = {
    ...input,
    rebirthAt: raw.rebirthAt,
    current: ['', '', ...raw.current.slice(2)],
  }
  await saveCalculatorObservation(rest, asOf, db)
  expect(
    await saveCalculatorObservation(
      { ...rest, targets: ['1', '2', '3', '4'] },
      asOf,
      db,
    ),
  ).toBe(false)
  const completed = await readHistory(db)
  expect(completed.observations[0].calculator).toEqual(raw)
  expect(completed.observations[0]).toMatchObject({
    id: base.id,
    source: 'txt_import',
    sourceFileId: base.sourceFileId,
    sourceLine: 2,
  })
  expect(completed.sources[0].rawText).toBe('2026.10.10\n06:00 1200000')
  expect(completed.observations[0].calculatorReading).toBeUndefined()
  expect(completed.observations[0].revisions?.at(-1)?.row).toMatchObject({
    calculatorReading: part.calculatorReading,
  })
  await deleteRecord(base.id, completed.revision, db, asOf)
  const archive = await exportBackup(db)
  expect(JSON.parse(archive).schemaVersion).toBe(10)
  await db.delete()
  await db.open()
  await restoreBackup(archive, 'empty', db)
  expect(await exportBackup(db)).toBe(archive)
})

it('截图仅为相符属性提供来源，补全、重试、编辑及备份保留各版本的原文', async () => {
  const base = point(10, '06', '1200000')
  const partial = {
    ...base,
    current: ['', '16200', '16200', '', ''],
    rebirthAt: '',
    experiencePerMinute: '',
  }
  const attributeOcr = {
    attack: { value: '16200', text: '截图 A：攻击力 16200.00%' },
    bonus: { value: '16200', text: '截图 A：物理加成 20250.00% / 1.25' },
    crit: { value: '100', text: '截图 A：物理暴击伤害 100.00%' },
  }
  await saveCalculatorObservation(partial, asOf, db, {
    revision: 0,
    attributeOcr,
  })
  const h = await readHistory(db)
  const original = h.observations[0]
  expect(original.source).toBe('manual')
  expect(original.screenshotText).toBeUndefined()
  expect(original.attributeOcr).toEqual({
    attack: attributeOcr.attack,
    bonus: attributeOcr.bonus,
  })
  await saveCalculatorObservation(base, asOf, db, {
    revision: h.revision,
    attributeOcr,
  })
  const full = await readHistory(db)
  expect(full.observations[0].calculator).toEqual(base)
  expect(full.observations[0].attributeOcr).toEqual(original.attributeOcr)
  expect(
    await saveCalculatorObservation({ ...base, targets: [] }, asOf, db, {
      revision: full.revision,
      attributeOcr,
    }),
  ).toBe(false)
  // An ordinary records editor may omit all OCR fields and change only one attribute.
  const row = {
    ...full.observations[0],
    observedPanel: { ...original.observedPanel, attack: '16201' },
  }
  delete row.attributeOcr
  await saveRecord(
    row,
    { mode: 'edit', expectedRevision: full.revision, position: 'keep', asOf },
    db,
  )
  const archive = await exportBackup(db)
  expect(JSON.parse(archive).schemaVersion).toBe(10)
  await db.delete()
  await db.open()
  await restoreBackup(archive, 'empty', db)
  const latest = (await readHistory(db)).observations[0]
  expect(latest.attributeOcr).toEqual({ bonus: attributeOcr.bonus })
  expect(latest.revisions?.at(-1)?.row).toMatchObject({
    attributeOcr: original.attributeOcr,
  })
  const damaged = JSON.parse(archive)
  damaged.observations[0].attributeOcr.bonus.value = '1'
  await expect(
    previewRestore(JSON.stringify(damaged), 'merge', db),
  ).rejects.toThrow(/属性截图来源/)
  expect(await exportBackup(db)).toBe(archive)
})

it('战斗截图的实测值与原文一起保存，重试和恢复维持一条记录', async () => {
  const input = {
    ...point(10, '10', '330'),
    rebirthAt: '',
    current: ['', '', '', '', ''],
    experiencePerMinute: '92.62',
    experienceUnit: 'M' as const,
  }
  const screenshot = {
    at: input.observedAt,
    text: '战斗.png\n等级 330\n经验 92.62M/分钟',
  }
  const saveScreenshot = async () =>
    saveCalculatorObservation(input, asOf, db, {
      revision: (await readHistory(db)).revision,
      screenshot,
    })
  expect(await saveScreenshot()).toBe(true)
  expect(await saveScreenshot()).toBe(false)
  const json = await exportBackup(db)
  const restored = new HistoryDatabase(
    'observation-ocr-restore:' + crypto.randomUUID(),
  )
  try {
    await restoreBackup(
      json,
      'empty',
      restored,
      (await readHistory(restored)).revision,
    )
    expect((await readHistory(restored)).observations).toEqual([
      expect.objectContaining({
        level: '330',
        source: 'screenshot',
        screenshotText: screenshot.text,
        calculatorReading: {
          experiencePerMinute: '92.62',
          experienceUnit: 'M',
        },
      }),
    ])
  } finally {
    await restored.delete()
  }
  const later = { ...input, observedAt: '2026-10-11T10:00:00' }
  await saveCalculatorObservation(later, asOf, db, {
    revision: (await readHistory(db)).revision,
    screenshot,
  })
  const history = await readHistory(db)
  const manual = history.observations.find(
    (o) => o.time.timestamp === Date.parse(later.observedAt + '+08:00'),
  )
  expect(manual?.source).toBe('manual')
  expect(manual?.screenshotText).toBeUndefined()
})
