import { describe, expect, it } from 'vitest'
import { apply } from './actions'
import { check } from './checks'
import { timeline } from './timeline'
import { combine, decodeBackup, encodeBackup } from './archive'
import { blank, type Journal, type Observation } from './model'
import { parseText } from './text'
import { freeze, receipt } from './validation'

const at = Date.UTC(2026, 0, 1)
const timeZone = 'Asia/Shanghai'
function save(data: Journal, id: string, level = '500', hour = 0, goal?: string) {
  const time = { timestamp: at + hour * 3600000, timeZone, precision: 'minute' as const }
  const row: Observation = {
    id,
    time,
    source: 'manual',
    sequence: 2,
    level,
    calculatorReading: { experiencePerMinute: '4', experienceUnit: 'AA' },
  }
  const issued = time.timestamp + 1
  apply(data, { type: 'put', fact: row, allowRisk: true }, issued)
  const entry = freeze(data, issued, goal, data.entries)
  if (!entry) throw Error('测试所需的计算器实测未签发验证。')
  data.entries.push(entry)
}
describe('自动保存的跨设备验证', () => {
  function withCheck(id: string, level = '701', savedAt = at + 1) {
    const data = blank()
    save(data, id)
    data.entries.push(
      check(
        timeline(data, at + 1),
        { model: 'segment_average_v1', level, at: at + 86400000 },
        'forecast',
        savedAt,
      ),
    )
    return data
  }
  it('个人对账和自动验证共用已核对的别名，签发时间与正式目标保持不变', async () => {
    const local = withCheck('local')
    const remote = withCheck('remote')
    const original = structuredClone(remote)
    for (const left of [local, { ...local, entries: [] }]) {
      const { data } = combine(left, remote, 'merge')
      expect(data.entries).toEqual(local.entries)
      expect(combine(data, remote, 'merge').data).toEqual(data)
      expect(await decodeBackup(encodeBackup(data))).toEqual(data)
    }
    expect(remote).toEqual(original)
    const alternative = combine(local, withCheck('remote', '702'), 'merge')
    expect(alternative.data.entries.filter((row) => row.kind === 'check')).toEqual([
      local.entries[1],
      withCheck('local', '702').entries[1],
    ])
    expect(() => combine(local, withCheck('remote', '701', at + 2), 'merge')).toThrow(/冲突/)
  })
  it('两份等值凭据的属性插入顺序不影响去重，保留本机签发原文', () => {
    const local = withCheck('local'),
      remote = withCheck('peer')
    for (const entry of remote.entries) {
      const value: unknown = JSON.parse(entry.payload)
      if (!value || typeof value !== 'object') throw new Error('测试凭据不完整。')
      entry.payload = JSON.stringify(Object.fromEntries(Object.entries(value).reverse()))
    }
    expect(combine(local, remote, 'merge').data.entries).toEqual(local.entries)
  })
  it.each([true, false])(
    '两机同一笔，恢复到本机是否已有凭据为 %s 的档位',
    async (hasReceipt) => {
      const left = blank(),
        right = blank()
      save(left, 'local')
      save(right, 'remote')
      const evidence = structuredClone(left.entries)
      if (!hasReceipt) left.entries = []
      const originals = structuredClone([left, right])
      const merged = combine(left, right, 'merge')
      expect(merged).toMatchObject({ added: 0, skipped: 1 })
      expect(merged.data.aliases).toEqual([{ id: 'remote', recordId: 'local' }])
      expect(merged.data.entries).toEqual(evidence)
      expect(receipt(merged.data.entries[0])).toMatchObject({
        origin: 'local',
        cycle: 'local',
        inputs: [['local', 0, at + 1]],
      })
      const reload = await decodeBackup(encodeBackup(merged.data))
      expect(combine(reload, right, 'merge').data).toEqual(reload)
      expect(combine(right, reload, 'merge').data.entries).toEqual(right.entries)
      expect([left, right]).toEqual(originals)
    },
  )
  it('后续实测、学习边和拟合输入指向合并后的原始实测，保留每个签发目标', async () => {
    const left = blank(),
      right = blank()
    save(left, 'local', '1000000', 0, '4000000')
    save(right, 'remote', '1000000', 0, '4000000')
    save(right, 'second', '2000000', 4, '4100000')
    save(right, 'third', '3000000', 8, '4200000')
    const expected = structuredClone(left)
    save(expected, 'second', '2000000', 4, '4100000')
    save(expected, 'third', '3000000', 8, '4200000')
    const { data } = combine(left, right, 'merge')
    expect(data.entries).toEqual(expected.entries)
    expect(receipt(data.entries[2]).inputs[0][0]).toBe('local')
    expect(await decodeBackup(encodeBackup(data))).toEqual(data)
  })
  it('两机已有不同签发目标时整批拒绝，不舍弃任一凭据', () => {
    const a = blank(),
      b = blank()
    save(a, 'local', '500', 0, '1000000')
    save(b, 'remote', '500', 0, '2000000')
    const originals = structuredClone([a, b])
    expect(() => combine(a, b, 'merge')).toThrow(/冲突/)
    expect(() => combine(b, a, 'merge')).toThrow(/冲突/)
    expect([a, b]).toEqual(originals)
  })
})

function v14(data: Journal) {
  const { entries: _, drafts: __, ...archive } = data
  return JSON.stringify({ schemaVersion: 14, ...archive })
}

describe('旧版原始文件的同刻组', () => {
  async function linkedSource(level: string) {
    const { source, rows } = await parseText('2026.01.01\n08:00 ' + level, 'txt', timeZone)
    source.matches = [{ observationId: rows[0].id, recordId: 'peer', line: 2 }]
    const data = blank()
    data.sources = [source]
    return { data, time: rows[0].time }
  }
  it.each(['active', 'deleted'])(
    '没有首次获知时间的转生也只能对应 1 级（%s）',
    async (mode) => {
      for (const level of ['1', '500']) {
        const { data, time } = await linkedSource(level)
        if (mode === 'active')
          data.events = [{ id: 'peer', source: 'manual', time, type: 'rebirth', sequence: 2 }]
        else data.deletions = [{ id: 'peer', kind: 'event', source: 'manual' }]
        if (level === '1') expect(await decodeBackup(v14(data))).toEqual(data)
        else {
          await expect(decodeBackup(v14(data))).rejects.toThrow(/原文/)
          expect(() => combine(blank(), data, 'empty')).toThrow(/原文/)
        }
      }
    },
  )
  it.each(['txt', 'csv'] as const)(
    '档案单独可读，合并后取得更完整的历史版本时须重核手工对应（%s）',
    async (format) => {
      for (const level of ['500', '600']) {
        const { data, time } = await linkedSource(level)
        if (format === 'csv') {
          const { source, rows } = await parseText(
            'date,time,level,note\n2026-01-01,08:00,' + level + ',"含有\n换行"',
            'csv',
            timeZone,
          )
          source.matches = [{ line: 2, observationId: rows[0].id, recordId: 'peer' }]
          data.sources = [source]
        }
        const known = blank()
        const row: Observation = {
          id: 'peer',
          source: 'manual',
          level: '600',
          sequence: 2,
          time,
        }
        known.observations = [{ ...row, firstKnownAt: at + 1 }]
        data.observations = [row]
        const old = await decodeBackup(v14(data))
        expect(combine(blank(), old, 'empty').data).toEqual(data)
        if (level === '500') expect(() => combine(known, old, 'merge')).toThrow(/原文/)
        else {
          const merged = combine(known, old, 'merge')
          expect(merged.data.observations[0].firstKnownAt).toBe(at + 1)
          expect(await decodeBackup(encodeBackup(merged.data))).toEqual(merged.data)
        }
      }
    },
  )
  it.each(['观测', '删除标记', '已对应记录'])(
    '单份 v14 内，%s 仍占据原来源组',
    async (kind) => {
      const a = await parseText('2026.01.01\n08:00 500', 'txt', timeZone)
      const b = await parseText('2026.01.01\n08:00 1', 'txt', timeZone)
      const first = a.rows[0]
      const data = blank()
      data.sources = [a.source, b.source]
      data.observations = [{ ...b.rows[0], sequence: 4 }]
      if (kind === '观测') data.observations.push(first)
      if (kind === '删除标记')
        data.deletions.push({
          id: first.id,
          kind: 'observation',
          source: first.source,
          sourceFileId: first.sourceFileId,
          sourceLine: first.sourceLine,
        })
      if (kind === '已对应记录') {
        data.observations.push({
          id: 'manual',
          source: 'manual',
          sequence: 2,
          time: first.time,
          level: first.level,
        })
        a.source.matches = [{ observationId: first.id, recordId: 'manual', line: 2 }]
      }
      await expect(decodeBackup(v14(data))).rejects.toThrow(/同一时刻|行序/)
      expect(() => combine(blank(), data, 'empty')).toThrow(/同一时刻|行序/)
      expect(() => combine(data, data, 'merge')).toThrow(/同一时刻|行序/)
    },
  )
  it.each([false, true])(
    '两份各有一行的备份合并后仍须保持可核实的原始次序，第一行已删 %s',
    async (deleted) => {
      const { source, rows } = await parseText(
        '2026.01.01\n08:00 500\n08:00 1',
        'txt',
        timeZone,
      )
      const a = blank(),
        b = blank()
      a.sources = [source]
      b.sources = [source]
      const first = { ...rows[0], sequence: 4, firstKnownAt: at + 1 }
      if (deleted)
        a.deletions.push({
          id: first.id,
          source: first.source,
          kind: 'observation',
          sourceFileId: first.sourceFileId,
          sourceLine: first.sourceLine,
          row: first,
          deletedAt: at + 2,
        })
      else a.observations.push(first)
      b.observations.push({ ...rows[1], sequence: 2, firstKnownAt: at + 1 })
      const left = await decodeBackup(v14(a))
      const right = await decodeBackup(v14(b))
      expect(() => combine(left, right, 'merge')).toThrow(/顺序/)
      expect(() => combine(right, left, 'merge')).toThrow(/顺序/)
      b.observations[0].sequence = 6
      const { data } = combine(b, a, 'merge')
      expect(await decodeBackup(encodeBackup(data))).toEqual(data)
    },
  )
  it('旧档不曾记录首次获知时间，允许原行重排，仍核对原文编号与实际行号', async () => {
    const parsed = await parseText('2026.01.01\n08:00 500\n08:00 1', 'txt', timeZone)
    const data = blank()
    data.sources = [parsed.source]
    data.observations = parsed.rows.map((row, index) => ({
      ...row,
      sequence: index === 0 ? 4 : 2,
    }))
    const restored = await decodeBackup(v14(data))
    expect(restored.observations).toEqual(data.observations)
    expect(await decodeBackup(encodeBackup(restored))).toEqual(restored)
    const changed = structuredClone(data)
    changed.observations[0].sourceLine = 3
    await expect(decodeBackup(v14(changed))).rejects.toThrow(/原文/)
    for (const row of data.observations) row.firstKnownAt = at + 1
    await expect(decodeBackup(v14(data))).rejects.toThrow(/顺序/)
  })
})
