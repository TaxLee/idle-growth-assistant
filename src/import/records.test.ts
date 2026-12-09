import raw from '../../fixtures/level_history_2026.txt?raw'
import { describe, expect, it } from 'vitest'
import { canCompare, segmentCycles } from '../domain/cycles'
import { knownRealmChange, type HistoryEvent } from '../domain/history'
import { parseInstant } from '../domain/historyTime'
import { previewImport } from './records'

const history = previewImport(raw, {
  format: 'txt',
  includeKnownRealmChange: true,
})
const zone = 'Asia/Shanghai'
const at = (value: string) => parseInstant(value, zone).timestamp
const before = async (cutoff: string) =>
  (await history).observations.filter((o) => o.time.timestamp <= at(cutoff))

describe('真实历史的时间、来源与分段', () => {
  it('DATA-01 全文件无解析错误，保留原文和源行号；截至 12 月 8 日共有 335 条观测与 17 个周期', async () => {
    const { issues, source, observations } = await history
    expect(issues.filter((i) => i.severity === 'error')).toEqual([])
    expect(source.rawText).toBe(raw)
    expect(
      observations.every((o) =>
        raw.split('\n')[o.sourceLine! - 1].includes(o.level),
      ),
    ).toBe(true)
    const prefix = await before('2026-12-08 10:02')
    expect(prefix).toHaveLength(335)
    expect(prefix[0].level).toBe('1')
    expect(prefix.at(-1)?.level).toBe('12904900')
    const { cycles, suggestions } = segmentCycles(prefix)
    expect(cycles.map((c) => c.observations.length)).toEqual([
      40, 27, 41, 24, 17, 29, 15, 13, 9, 8, 6, 15, 16, 19, 24, 18, 14,
    ])
    expect(suggestions).toEqual([])
    expect(cycles.filter((c) => c.status === 'completed')).toHaveLength(16)
    expect(cycles.at(-1)?.status).toBe('active')
    expect(cycles.at(-1)?.observations[0].time.timestamp).toBe(
      at('2026-12-02 09:27'),
    )
  })
  it.each([
    ['2026-08-24 02:33', '4517809'],
    ['2026-09-14 11:54', '6436261'],
  ])('DATA-02/03 保留 %s 的两条记录及源内顺序', async (value, high) => {
    const {
      observations,
      cycles: { segments, cycles },
    } = await history
    const pair = observations.filter((o) => o.time.timestamp === at(value))
    expect(pair.map((o) => o.level)).toEqual([high, '1'])
    expect(pair[0].sequence).toBeLessThan(pair[1].sequence)
    expect(
      cycles.some(
        (c) =>
          c.observations.includes(pair[0]) && c.observations.includes(pair[1]),
      ),
    ).toBe(false)
    expect(segments.some((s) => canCompare(s, pair[0], pair[1]))).toBe(false)
  })
  it('DATA-04/07 10 月 19 日有待确认边界，当天两条观测的环境均不确定', async () => {
    const {
      events,
      observations,
      cycles: { segments },
    } = await history
    expect(events[0].time).toEqual({
      precision: 'date',
      date: '2026-10-19',
      timeZone: zone,
    })
    const [a, b] = observations.filter((o) =>
      [at('2026-10-19 12:00'), at('2026-10-19 12:44')].includes(
        o.time.timestamp,
      ),
    )
    expect([a.level, b.level]).toEqual(['8939000', '1'])
    for (const obs of [a, b]) {
      const segment = segments.find((s) => s.observations.includes(obs))!
      expect(segment.uncertain).toBe(true)
      expect(segment.state.realmName).toBeUndefined()
      expect(canCompare(segment, a, b)).toBe(false)
    }
    const next = segments.find((s) =>
      s.observations.some((o) => o.time.timestamp === at('2026-10-20 12:46')),
    )!
    expect(next.state).toEqual({ realmName: '遗忘 IV' })
    expect(next.uncertain).toBe(false)
    const old = await before('2026-10-18 23:59')
    expect(segmentCycles(old, [knownRealmChange()])).toEqual(
      segmentCycles(old, []),
    )
  })
  it('DATA-08 截至 11 月 3 日 13:50 未完成轮仅保留 40 小时 1 分钟的实测窗口', async () => {
    const prefix = await before('2026-11-03 13:50')
    expect(prefix).toHaveLength(250)
    const cycle = segmentCycles(prefix).cycles.at(-1)!
    expect(cycle.status).toBe('active')
    expect(cycle.startTime).toBe(cycle.observations[0].time.timestamp)
    expect(cycle.endEventId).toBeUndefined()
    const last = cycle.observations.at(-1)!
    expect(last.level).toBe('5654365')
    expect(last.time.timestamp - cycle.observations[0].time.timestamp).toBe(
      (40 * 60 + 1) * 60000,
    )
    expect((await history).events.filter((e) => e.type === 'rebirth')).toEqual(
      [],
    )
  })
})

describe('导入边界', () => {
  it('BOM、回车、逗号、级后缀和带引号的多行 CSV 保留行号及备注', async () => {
    const p = await previewImport(
      '\ufefftimestamp,level,note\r\n2026-12-08T10:02:00+08:00,"12,904,900级","第一行,\r\n第二行 ""好"""\r\nbad,2,\r\n',
      { format: 'csv' },
    )
    expect(p.observations[0]).toMatchObject({
      level: '12904900',
      sequence: 2,
      note: '第一行,\r\n第二行 "好"',
      time: { timestamp: at('2026-12-08 10:02'), precision: 'second' },
    })
    expect(p.issues.filter((i) => i.severity === 'error')).toMatchObject([
      { lineNumber: 4, rawText: 'bad,2,' },
    ])
    expect(
      (
        await previewImport('date,time,level\n2026-12-08,10:02,2', {
          format: 'csv',
        })
      ).observations[0].time.timestamp,
    ).toBe(at('2026-12-08 10:02'))
  })
  it('DATA-06 无效日期清空日期上下文，行号和原文可追溯', async () => {
    const p = await previewImport(
      '\ufeff等级记录\r\n2026.02.28\r\n12:13 2级\r\n2026.02.30\r\n12:14 3\r\n2026.03.01\r\n12:00 -1\r\n24:00 4',
      { format: 'txt' },
    )
    expect(p.observations.map((o) => o.level)).toEqual(['2'])
    expect(
      p.issues.filter((i) => i.severity === 'error').map((i) => i.lineNumber),
    ).toEqual([4, 5, 7, 8])
    expect(p.events).toEqual([])
  })
  it('坏 CSV 表头、坏引号和多余列会产生明确错误', async () => {
    for (const raw of [
      'level,note\n1,x',
      'timestamp,level\n2026-12-08 12:00,"9',
      'timestamp,level\n2026-12-08 12:00,"9"x',
      'timestamp,level\n2026-12-08 12:00,1,wrong',
    ]) {
      expect(
        (await previewImport(raw, { format: 'csv' })).issues,
      ).toMatchObject([{ severity: 'error' }])
    }
  })
  it('同刻 1 → 858 → 1 保留三条，仅消去连续相同的第四条', async () => {
    const p = await previewImport(
      '2026.01.01\n12:00 1\n12:00 858\n12:00 1\n12:00 1',
      { format: 'txt' },
    )
    expect(p.observations.map((o) => [o.level, o.sourceLine])).toEqual([
      ['1', 2],
      ['858', 3],
      ['1', 4],
    ])
    expect(p.issues.filter((i) => i.code === 'duplicate')).toHaveLength(1)
    const seg = p.cycles.segments[0]
    expect(canCompare(seg, seg.observations[0], seg.observations[1])).toBe(
      false,
    )
  })
  it('当地时间使用指定时区，对跳时及重复时刻要求明确 UTC 偏移', () => {
    const ny = 'America/New_York'
    expect(() => parseInstant('2026-03-08 02:30', ny)).toThrow(/不存在或重复/)
    expect(() => parseInstant('2026-11-01 01:30', ny)).toThrow(/不存在或重复/)
    expect(parseInstant('2026-11-01T01:30-04:00', ny).timestamp + 3600000).toBe(
      parseInstant('2026-11-01T01:30-05:00', ny).timestamp,
    )
    expect(parseInstant('2026-07-01 09:30', 'Asia/Kathmandu').timestamp).toBe(
      Date.parse('2026-07-01T03:45Z'),
    )
    expect(() => parseInstant('2026-12-08 10:02', 'unknown')).toThrow(/时区/)
  })
})

describe('显式事件、推断和环境', () => {
  it('显式转生优先；待核实下降切断比较段；末次转生可开启空周期', async () => {
    const { observations } = await previewImport(
      '2026.01.01\n10:00 5\n11:00 1\n12:00 8\n13:00 5',
      { format: 'txt' },
    )
    const event: HistoryEvent = {
      id: 'early',
      type: 'rebirth',
      time: observations[1].time,
      sequence: 0,
      source: 'manual',
      actualSettledPowerRaw: '123',
    }
    const late: HistoryEvent = {
      ...event,
      id: 'late',
      time: parseInstant('2026-01-01 15:00', zone),
    }
    const { cycles, suggestions, segments } = segmentCycles(observations, [
      late,
      event,
    ])
    expect(cycles.map((c) => [c.status, c.observations.length])).toEqual([
      ['completed', 1],
      ['completed', 3],
      ['active', 1],
    ])
    expect(cycles[0].startTime).toBeUndefined()
    expect(cycles[0].endTime).toBe(observations[1].time.timestamp)
    expect(suggestions.map((s) => s.kind)).toEqual(['decline'])
    expect(
      segments.some((s) => canCompare(s, observations[1], observations[3])),
    ).toBe(false)
  })
  it('同刻升序尊重显式事件顺序，秘境、异能、版本和强化分别切断比较段', async () => {
    const { observations } = await previewImport(
      '2026.01.01\n10:00 1\n10:00 8\n11:00 9\n12:00 10\n13:00 11',
      { format: 'txt' },
    )
    const base = { source: 'manual' as const, sequence: 0 }
    const events: HistoryEvent[] = [
      {
        ...base,
        id: 'z',
        type: 'realm_change',
        sequence: 2,
        time: observations[0].time,
        realmName: '甲',
      },
      {
        ...base,
        id: 't',
        type: 'talent_change',
        time: observations[2].time,
        talentTier: 'IV',
        expBonusDisplay: '255%',
      },
      {
        ...base,
        id: 'v',
        type: 'version_change',
        time: observations[3].time,
        gameVersion: '1.2',
      },
      {
        ...base,
        id: 'u',
        type: 'upgrade',
        time: observations[4].time,
        upgradeName: '强化',
        costPowerRaw: '12',
      },
    ]
    const { segments } = segmentCycles(observations, events)
    expect(segments.map((s) => s.observations.length)).toEqual([1, 1, 1, 1, 1])
    expect(segments.at(-1)?.state).toEqual({
      realmName: '甲',
      talentTier: 'IV',
      expBonusDisplay: '255%',
      gameVersion: '1.2',
    })
  })
})

it('跨时区的日期级变更按整天的实际边界比较，重叠区间保留不确定性', async () => {
  const { observations } = await previewImport('2026.10.23\n12:00 99', {
    format: 'txt',
  })
  const old = knownRealmChange()
  const later: HistoryEvent = {
    id: 'utc-next',
    source: 'manual',
    sequence: 0,
    type: 'realm_change',
    realmName: '后续秘境',
    time: { date: '2026-10-20', precision: 'date', timeZone: 'UTC' },
  }
  const resolve = (e: HistoryEvent) =>
    segmentCycles(observations, [e, old]).segments[0]
  expect(resolve(later)).toMatchObject({
    uncertain: false,
    state: { realmName: '后续秘境' },
  })
  expect(
    resolve({
      ...later,
      time: { precision: 'date', timeZone: 'UTC', date: '2026-10-19' },
    }),
  ).toMatchObject({ uncertain: true, state: {} })
})
