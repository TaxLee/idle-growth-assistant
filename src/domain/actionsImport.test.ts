import { expect, it } from 'vitest'
import fixture from '../../fixtures/level_history_2026.txt?raw'
import { combine, decodeBackup, encodeBackup } from './archive'
import { apply, preview } from './actions'
import { blank, type Observation } from './model'
import { parseText } from './text'
import { historyAt, timeline } from './timeline'

const zone = 'Asia/Shanghai'
const now = Date.parse('2026-12-12T12:00:00+08:00')
async function imported(text: string) {
  const { source, rows } = await parseText(text, 'txt', zone, '记录.txt')
  return { type: 'import' as const, source, rows, allowRisk: true }
}

it('整份历史只在确认时获知，重复粘贴或追加日期不覆盖修订和删除', async () => {
  const data = blank()
  const cmd = await imported(fixture)
  expect(preview(data, cmd, now).added).toBe(cmd.rows.length)
  expect(data).toEqual(blank())
  const result = apply(data, cmd, now)
  expect(result.added).toBe(341)
  expect(result.warnings.join()).toMatch(
    /等级下降.*2026-12-10 09:44.*14,289,405.*2026-12-10 10:22.*14,281,142/,
  )
  expect(data.sources).toEqual([cmd.source])
  expect(historyAt(data, now - 1).observations).toHaveLength(0)
  const view = timeline(data, Date.parse('2026-12-08T10:02:00+08:00'))
  expect(view.rounds).toHaveLength(17)
  expect(view.latest).toMatchObject({ level: '12904900', power: 2149136156304649000000n })
  const row = data.observations.find((r) => r.level === '12904900')!
  apply(
    data,
    { type: 'put', fact: { ...row, source: 'manual', level: '12904901' }, allowRisk: true },
    now + 1,
  )
  const changed = data.observations.find((r) => r.id === row.id)!
  expect(changed).toMatchObject({
    source: 'txt_import',
    sourceFileId: cmd.source.id,
    sourceLine: row.sourceLine,
    level: '12904901',
  })
  expect(changed.revisions?.[0].row).toEqual(row)
  const other = data.observations[1]
  apply(data, { type: 'delete', id: other.id }, now + 2)
  const before = structuredClone(data)
  expect(apply(data, cmd, now + 3)).toMatchObject({ added: 0, updated: 0, skipped: 341 })
  expect(data).toEqual(before)
  const extended = await imported('2026.12.11\n11:00 14900000\n' + fixture)
  expect(apply(data, extended, now + 4)).toMatchObject({ added: 1, skipped: 341 })
  expect(data.sources.map((s) => s.rawText)).toEqual([fixture, extended.source.rawText])
  expect(data.observations.find((r) => r.id === row.id)).toEqual(changed)
  expect(data.observations.some((r) => r.id === other.id)).toBe(false)
})

it('同刻有序组绝不拆散或反转，另一来源顺序不同则整批回滚', async () => {
  const data = blank()
  const first = await imported('2026.11.01\n12:00 1\n12:00 858\n12:00 1')
  apply(data, first, now)
  expect(data.observations.map((x) => x.sequence)).toEqual([2, 4, 6])
  expect(timeline(data, now).rounds).toHaveLength(2)
  const next = await imported('2026.10.31\n12:00 1\n2026.11.01\n12:00 858\n12:00 1')
  const before = structuredClone(data)
  expect(() => apply(data, next, now + 1)).toThrow(/同一时刻|行序/)
  expect(data).toEqual(before)
})

it('导入匹配按同刻原顺序插到已有记录两侧，改时后一个来源不能复用同一目标', async () => {
  const data = blank()
  const text = '2026.10.01\n12:00 90\n12:00 1\n12:00 100'
  const first = await imported(text)
  const row = first.rows[1]
  const manual: Observation = {
    id: 'manual',
    source: 'manual',
    sequence: 0,
    time: row.time,
    level: '1',
  }
  apply(data, { type: 'put', fact: manual }, now)
  expect(preview(data, first, now + 1).candidates).toMatchObject([
    { row: { id: row.id }, peers: [{ id: manual.id }] },
  ])
  apply(data, { ...first, matches: { [row.id]: manual.id } }, now + 1)
  expect(timeline(data, now + 2).points.map((p) => p.level)).toEqual(['90', '1', '100'])
  expect(data.sources[0].matches).toEqual([
    { line: 3, observationId: row.id, recordId: manual.id },
  ])
  const next = await imported(text + '\n13:00 1')
  const later = next.rows[3]
  const edited = { ...data.observations.find((x) => x.id === manual.id)!, time: later.time }
  apply(data, { type: 'put', fact: edited, allowRisk: true }, now + 3)
  const before = structuredClone(data)
  expect(() => apply(data, { ...next, matches: { [later.id]: manual.id } }, now + 4)).toThrow(
    /对应/,
  )
  expect(data).toEqual(before)
  apply(data, { ...next, matches: { [later.id]: null } }, now + 4)
  expect(data.observations).toHaveLength(4)
  apply(data, { type: 'delete', id: manual.id }, now + 5)
  expect(apply(data, first, now + 6)).toMatchObject({ added: 0, skipped: 3 })
  expect(data.observations).toHaveLength(3)
})

it('导入拒绝空批次、重复行号、伪造来源引用及与手填记录冲突的编号', async () => {
  const data = blank()
  const cmd = await imported('2026.11.01\n13:00 8\n14:00 9')
  const [a, b] = cmd.rows
  for (const rows of [
    [],
    [a, { ...b, sourceLine: a.sourceLine }],
    [a, { ...b, sourceFileId: 'other' }],
    [b, a],
  ]) {
    expect(() => apply(data, { ...cmd, rows }, now)).toThrow()
    expect(data).toEqual(blank())
  }
  apply(
    data,
    {
      type: 'put',
      fact: { source: 'manual', sequence: 0, id: a.id, time: b.time, level: '42' },
    },
    now + 1,
  )
  const before = structuredClone(data)
  expect(() => apply(data, cmd, now + 2)).toThrow(/冲突/)
  expect(data).toEqual(before)
})

it('对应和独立决定可安全重试，已通过其他来源占用的候选不能悄悄独立入库', async () => {
  const data = blank()
  const source = await imported('2026.10.10\n12:00 101\n13:00 102')
  const [a, b] = source.rows
  const manual: Observation = {
    level: '101',
    id: 'a',
    time: a.time,
    source: 'manual',
    sequence: 0,
  }
  apply(data, { type: 'put', fact: manual }, now)
  const decision = { ...source, matches: { [a.id]: manual.id, [b.id]: null } }
  apply(data, decision, now + 1)
  const done = structuredClone(data)
  expect(apply(data, decision, now + 2)).toMatchObject({ added: 0, updated: 0, skipped: 2 })
  expect(data).toEqual(done)
  const other = await imported(source.source.rawText + '\n14:00 101')
  apply(
    data,
    {
      type: 'put',
      fact: { ...data.observations[0], time: other.rows[2].time },
      allowRisk: true,
    },
    now + 3,
  )
  expect(preview(data, other, now + 4).candidates).toMatchObject([
    { row: { id: other.rows[2].id }, peers: [] },
  ])
  expect(() => apply(data, { ...other, allowRisk: false }, now + 4)).toThrow(/对应|同一时刻/)
})

it('同一文件的两个新对应不能颠倒现有先后，即使没有剩余行需要导入', async () => {
  const data = blank()
  const source = await imported('2026.10.10\n12:00 99\n12:00 10')
  const [a, b] = source.rows
  for (const row of [b, a]) {
    apply(
      data,
      {
        type: 'put',
        fact: {
          id: 'id' + row.level,
          source: 'manual',
          sequence: 0,
          time: row.time,
          level: row.level,
        },
      },
      now,
    )
  }
  expect(() =>
    apply(data, { ...source, matches: { [a.id]: 'id99', [b.id]: 'id10' } }, now + 1),
  ).toThrow(/行序/)
  expect(data.sources).toEqual([])
})

it('TXT 和 CSV 完整来源都保留，只对同一原始组记录一次，补记、删除后可恢复及再次合并', async () => {
  const data = blank()
  const first = await imported('2026.10.15\n11:00 42\n11:00 1\n11:00 7')
  apply(data, first, now)
  const { rows, source } = await parseText(
    'date,time,level,note\r\n2026-10-15,11:00,42,\r\n2026-10-15,11:00,1,\r\n2026-10-15,11:00,7,',
    'csv',
    zone,
  )
  const again = { type: 'import' as const, rows, source }
  expect(apply(data, again, now + 1)).toMatchObject({
    sourceChanged: true,
    added: 0,
    skipped: 3,
  })
  expect(data.sources).toEqual([first.source, source])
  expect(data.observations[0].firstKnownAt).toBe(now)
  apply(
    data,
    {
      type: 'put',
      beforeId: rows[1].id,
      afterId: rows[0].id,
      fact: {
        id: 'reset',
        source: 'manual',
        type: 'rebirth',
        sequence: 0,
        time: rows[1].time,
        actualSettledPowerRaw: '0',
      },
    },
    now + 2,
  )
  apply(
    data,
    { type: 'put', fact: { ...data.observations[1], confirmedFinalLevel: '42' } },
    now + 3,
  )
  apply(data, { type: 'delete', id: rows[1].id }, now + 4)
  for (const legacy of [false, true]) {
    const restored = await decodeBackup(encodeBackup(data, legacy))
    expect(restored.observations).toEqual(data.observations)
    expect(restored.deletions).toEqual(data.deletions)
    expect(restored.events).toEqual(data.events)
    expect(restored.sources).toEqual(data.sources)
    expect(timeline(restored, now + 5).rounds).toHaveLength(2)
    expect(apply(restored, again, now + 5)).toMatchObject({ added: 0, skipped: 3 })
    expect(combine(restored, data, 'merge').added).toBe(0)
  }
})
