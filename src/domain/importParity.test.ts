import { expect, it } from 'vitest'
import { apply, preview } from './actions'
import { combine, decodeBackup, encodeBackup } from './archive'
import { blank, type Observation } from './model'
import { parseText } from './text'
import { historyAt, timeline } from './timeline'

const now = Date.parse('2026-12-10T12:00:00+08:00')
const manual = (id: string, { time }: Observation, level = '1'): Observation => ({
  id,
  level,
  time,
  sequence: 0,
  source: 'manual',
})

it('同刻手填曾调整顺序，按调整后顺序提供候选并插入新读数', async () => {
  const { source, rows } = await parseText('2026.10.19\n12:00 9\n12:00 1', 'txt')
  const data = blank()
  for (const id of ['A', 'B'])
    apply(data, { type: 'put', fact: manual(id, rows[0]), matchId: null }, now)
  apply(data, { type: 'move', id: 'B', direction: -1 }, now + 1)
  const cmd = { type: 'import' as const, source, rows }
  const peers = preview(data, cmd, now + 2).candidates![0].peers
  expect(peers.map((p) => [p.id, p.sequence])).toEqual([
    ['B', 2],
    ['A', 4],
  ])
  apply(data, { ...cmd, matches: { [rows[1].id]: peers[0].id } }, now + 2)
  expect(timeline(data, now + 2).rounds.map((r) => r.points.map((p) => p.level))).toEqual([
    ['9'],
    ['1'],
    ['1'],
  ])
})

it('重导时区分仍在档中的记录、已删除的来源记录与已删除的对应目标', async () => {
  const { source, rows } = await parseText('2026.10.19\n12:00 1\n12:05 10\n12:10 11', 'txt')
  const data = blank()
  apply(
    data,
    {
      type: 'put',
      fact: {
        id: 'rebirth',
        type: 'rebirth',
        source: 'manual',
        sequence: 0,
        time: rows[0].time,
      },
    },
    now,
  )
  const cmd = { type: 'import' as const, source, rows }
  apply(data, { ...cmd, matches: { [rows[0].id]: 'rebirth' } }, now + 1)
  for (const id of ['rebirth', rows[1].id]) apply(data, { type: 'delete', id }, now + 2)
  const before = structuredClone(data)
  expect(preview(data, cmd, now + 3)).toMatchObject({ skipped: 3, skippedDeleted: 2, added: 0 })
  expect(apply(data, cmd, now + 3)).toMatchObject({ skipped: 3, skippedDeleted: 2, added: 0 })
  expect(data).toEqual(before)
})

it('保留带书名号的记录标题和物理行号，逐条预警跨行的等级下降', async () => {
  const text =
    '《无限升级》·成长记录\n2026.10.19\n12:00 10\n2026.10.23\n12:00 20\n13:00 18\n14:00 16'
  const { rows, source, issues } = await parseText(text, 'txt')
  expect.soft(issues).toEqual([])
  expect(rows.map((r) => r.sourceLine)).toEqual([3, 5, 6, 7])
  const data = blank()
  const cmd = { type: 'import' as const, rows, source }
  const result = preview(data, cmd, now)
  expect(result.warnings).toEqual([
    expect.stringMatching(/第 6 行.*等级下降.*20 级.*18 级/),
    expect.stringMatching(/第 7 行.*等级下降.*18 级.*16 级/),
  ])
  expect(() => apply(data, cmd, now)).toThrow(/等级下降/)
  expect(data).toEqual(blank())
  apply(data, { ...cmd, allowRisk: true }, now)
  expect(data.sources[0].rawText).toBe(text)
})

it.each(['txt', 'csv'] as const)(
  '补导 %s 缺行时同刻重新排号，旧版本与两种备份均能复核，仍拒绝同批错序',
  async (format) => {
    const { source, rows } = await parseText(
      format === 'txt'
        ? '2026.10.19\n12:00 100\n12:00 200\n12:00 300'
        : 'observedAt,level\r\n2026-10-19T12:00,100\r\n2026-10-19T12:00,200\r\n2026-10-19T12:00,300',
      format,
    )
    const data = await decodeBackup(
      encodeBackup(
        {
          ...blank(),
          sources: [source],
          observations: [{ ...rows[2], firstKnownAt: now - 500 }],
        },
        true,
      ),
    )
    for (const level of ['9', '10'])
      apply(
        data,
        { type: 'put', fact: manual(level, rows[0], level), beforeId: rows[2].id },
        now - 1,
      )
    expect(await decodeBackup(encodeBackup(data))).toEqual(data)
    expect(apply(data, { type: 'import', source, rows }, now)).toMatchObject({
      added: 2,
      skipped: 1,
      updated: 1,
    })
    expect(historyAt(data, now - 1).observations.find((r) => r.level === '300')?.sequence).toBe(
      6,
    )
    expect(data.observations.find((r) => r.level === '300')?.sequence).toBe(10)
    for (const legacy of [false, true]) {
      const copy = await decodeBackup(encodeBackup(data, legacy))
      expect(copy).toEqual(data)
      expect(combine(copy, data, 'merge').added).toBe(0)
    }
    // A different acquisition in the middle may not mask a reversal across
    // two surviving rows from the same batch.
    const tampered = {
      ...blank(),
      sources: [source],
      observations: rows.map((r, i) => ({
        ...r,
        sequence: [6, 4, 2][i],
        firstKnownAt: i === 1 ? now - 100 : now,
      })),
    }
    expect(() => encodeBackup(tampered)).toThrow(/顺序/)
  },
)

it.each(['txt', 'csv'] as const)(
  '旧版 %s 在同毫秒给已插入的行重新排号，保留可证明的同批顺序',
  async (format) => {
    const { source, rows } = await parseText(
      format === 'txt'
        ? '2026.10.19\n12:00 100\n12:00 200\n12:00 300'
        : 'observedAt,level\r\n2026-10-19T12:00,100\r\n2026-10-19T12:00,200\r\n2026-10-19T12:00,300',
      format,
    )
    const data = blank()
    data.sources = [
      { ...source, matches: [{ line: 4, observationId: rows[2].id, recordId: 'manual' }] },
    ]
    const first = { ...rows[0], sequence: 5, firstKnownAt: now }
    data.observations = [
      { ...first, sequence: 2, editedAt: now, revisions: [{ until: now, row: first }] },
      { ...rows[1], firstKnownAt: now },
      { ...manual('manual', rows[2], '300'), sequence: 6, firstKnownAt: now - 1 },
    ]
    const { entries: _, drafts: __, ...archive } = data
    const stored = JSON.stringify({ ...archive, schemaVersion: 14 })
    expect(await decodeBackup(stored)).toEqual(data)
    for (const legacy of [false, true])
      expect(await decodeBackup(encodeBackup(data, legacy))).toEqual(data)
    const wrong = structuredClone(data)
    wrong.observations[0].revisions![0].until = now + 1
    wrong.observations[0].editedAt = now + 1
    expect(() => encodeBackup(wrong)).toThrow(/顺序/)
  },
)
