import { expect, test } from 'vitest'
import raw from '../../fixtures/level_history_2026.txt?raw'
import { previewImport } from '../import/records'
import { makeChart, summarizeHistory } from './overview'
import type { HistoryEvent, Observation } from '../domain/history'

const history = previewImport(raw, {
  format: 'txt',
  includeKnownRealmChange: true,
})
const cutoff = Date.parse('2026-12-08T10:02+08:00')

test('真实历史：上次记录、14 个本轮点及 17 轮断线', async () => {
  const p = await history
  const s = summarizeHistory(p.observations, p.events, cutoff)
  expect([s.count, s.current?.observations.length, s.last?.level]).toEqual([
    335,
    14,
    '12904900',
  ])
  expect(s.settled).toBeUndefined()
  expect(s.context.state.realmName).toBe('遗忘 IV')
  expect(Number(s.rate)).toBeCloseTo(356.744215, 6)
  const chart = makeChart(s.segments)
  expect(chart.groups.flatMap((g) => g.points)).toHaveLength(335)
  expect(new Set(chart.groups.map((g) => g.cycleId)).size).toBe(17)
  expect(chart.groups.at(-1)?.points.at(-1)?.raw).toBe(2149136156304649000000n)
  for (const { points } of chart.groups) {
    for (let i = 1; i < points.length; i++) {
      expect(points[i].raw).toBeGreaterThanOrEqual(points[i - 1].raw)
      expect(points[i].observation.time.timestamp).toBeGreaterThan(
        points[i - 1].observation.time.timestamp,
      )
    }
  }
  const earlier = summarizeHistory(
    p.observations,
    p.events,
    Date.parse('2026-11-03T13:50+08:00'),
  )
  expect(earlier.current?.observations).toHaveLength(6)
  expect(Number(earlier.rate)).toBeCloseTo(108.423107609, 9)
})

test('编辑、删除真实末点后窗口均值重算，大于 72 小时才标过期', async () => {
  const p = await history
  const rows = p.observations.filter((o) => o.time.timestamp <= cutoff)
  const end = rows.at(-1)!
  const edited = summarizeHistory(
    [...rows.slice(0, -1), { ...end, level: '13000000' }],
    p.events,
    cutoff,
  )
  expect(Number(edited.rate)).toBeCloseTo(364.689337, 6)
  expect(
    Number(summarizeHistory(rows.slice(0, -1), p.events, cutoff).rate),
  ).toBeCloseTo(355.3514, 6)
  expect(summarizeHistory(rows, p.events, cutoff + 72 * 3600000).stale).toBe(
    false,
  )
  expect(
    summarizeHistory(rows, p.events, cutoff + 72 * 3600000 + 1).stale,
  ).toBe(true)
})

test('最近三条按截点倒序，同分钟的等级重置保留源顺序', async () => {
  const p = await history
  const snapshot = summarizeHistory(
    p.observations,
    p.events,
    Date.parse('2026-08-24T02:33+08:00'),
  )
  expect(snapshot.recentObservations.map((row) => row.level)).toEqual([
    '4517809',
    '1',
    '4503869',
  ])
  expect(
    summarizeHistory(p.observations, p.events, cutoff).recentObservations.map(
      (row) => row.level,
    ),
  ).toEqual(['12904900', '12599390', '11733000'])
})

test('显式转生时新轮从 1 级开始；实际结算只使用已填写数值', async () => {
  const { observations } = await history
  const rows = observations.filter((o) => o.time.timestamp <= cutoff)
  const last = rows.at(-1)!
  const reset: HistoryEvent = {
    id: 'explicit',
    source: 'manual',
    type: 'rebirth',
    sequence: last.sequence + 1,
    time: last.time,
    actualSettledPowerRaw: '0',
  }
  const s = summarizeHistory(rows, [reset], cutoff)
  expect(s.current?.observations.map((o) => o.level)).toEqual(['1'])
  expect(s.last?.id).toBe(reset.id)
  expect(s.rate).toBeUndefined()
  expect(s.settled).toBe(0n)
  const later: HistoryEvent = {
    ...reset,
    type: 'realm_change',
    realmName: '新秘境',
  }
  const changed = summarizeHistory(rows, [later], cutoff)
  expect(changed.context.state.realmName).toBe('新秘境')
  expect(changed.changed).toBe(true)
  expect(changed.rate).toBeUndefined()
})

test('日期精度和不同时区下的极端值仍保留精确观测', async () => {
  const p = await history
  const day = summarizeHistory(
    p.observations,
    p.events,
    Date.parse('2026-10-19T20:00+08:00'),
  )
  expect(day.context.uncertain).toBe(true)
  expect(day.rate).toBeUndefined()
  const row = { ...p.observations[0], level: '9'.repeat(256) }
  const huge = makeChart(summarizeHistory([row], [], cutoff).segments)
  expect(huge.plottable).toBe(false)
  expect(huge.groups[0].points[0].raw).toBe(BigInt(row.level) ** 3n)
})

test('不同等级压缩成相同绘图坐标时显示精确观测表', async () => {
  const p = await previewImport(
    '2026.12.08\n10:00 100000000000000000000\n10:01 100000000000000000001',
    { format: 'txt' },
  )
  expect(makeChart(p.cycles.segments).plottable).toBe(false)
})

test('单独的日期级异能变更仅将异能标为待核实', async () => {
  const p = await history
  const change: HistoryEvent = {
    id: 'talent-only',
    type: 'talent_change',
    talentTier: 'IV',
    source: 'manual',
    sequence: 0,
    time: { date: '2026-10-19', timeZone: 'Asia/Shanghai', precision: 'date' },
  }
  const s = summarizeHistory(
    p.observations,
    [change],
    Date.parse('2026-10-19T20:00+08:00'),
  )
  expect(s.context.uncertainTypes).toEqual(['talent_change'])
})

test('同一时刻的转生和 1 级按原顺序配对；跨过高等级的两次转生各自计数', async () => {
  const time = (await history).observations[0].time
  const row = (id: string, level: string, sequence: number): Observation => ({
    id,
    level,
    time,
    sequence,
    source: 'manual',
  })
  const high = row('high', '500', 2)
  const one = row('one', '1', 4)
  for (const sequence of [3, 5]) {
    const event: HistoryEvent = {
      id: 'rebirth',
      type: 'rebirth',
      source: 'manual',
      time,
      sequence,
    }
    const paired = summarizeHistory([high, one], [event], time.timestamp)
    expect(paired.cycles.map((c) => c.observations.map((o) => o.id))).toEqual([
      ['high'],
      ['one'],
    ])
    expect(paired.settlementCount).toBe(0)
  }
  const event: HistoryEvent = {
    id: 'early',
    type: 'rebirth',
    source: 'manual',
    time,
    sequence: 1,
  }
  const separate = summarizeHistory([high, one], [event], time.timestamp)
  expect(
    separate.cycles.map((c) => c.observations.map((o) => o.level)),
  ).toEqual([['1', '500'], ['1']])
  const before = summarizeHistory([], [event], time.timestamp - 1)
  expect(before.last).toBeUndefined()
  expect(before.futureCount).toBe(1)
})

test.each([
  ['1R1R', 2],
  ['R1R1', 2],
  ['1R1', 2],
  ['11', 2],
  ['1HR1', 2],
  ['1RHR1', 2],
] as const)('稳定配对 %s', async (order, count) => {
  const time = (await history).observations[0].time
  const levels: Observation[] = [],
    events: HistoryEvent[] = []
  for (const [i, kind] of [...order].entries()) {
    const base = { time, id: String(i), sequence: i, source: 'manual' as const }
    if (kind === 'R') events.push({ ...base, type: 'rebirth' })
    else levels.push({ ...base, level: kind === 'H' ? '100' : '1' })
  }
  const result = summarizeHistory(levels, events, time.timestamp)
  expect(result.cycles.length).toBe(count)
  expect(result.cycles.flatMap((c) => c.observations.map((o) => o.id))).toEqual(
    levels.map((o) => o.id),
  )
})

test.each([false, true])(
  '精确环境事件隔开的同刻转生与 1 级各自开轮（转生在后 %s）',
  (reverse) => {
    const time = {
      precision: 'minute' as const,
      timeZone: 'UTC',
      timestamp: cutoff,
    }
    const base = { time, source: 'manual' as const }
    const one = { ...base, id: 'one', level: '1', sequence: reverse ? 1 : 3 }
    const events: HistoryEvent[] = [
      { ...base, id: 'reset', type: 'rebirth', sequence: reverse ? 3 : 1 },
      {
        ...base,
        id: 'realm',
        type: 'realm_change',
        realmName: '次元I',
        sequence: 2,
      },
    ]
    const summary = summarizeHistory([one], events, cutoff)
    expect(summary.cycles.map((c) => c.observations[0].id)).toEqual(
      reverse ? ['one', 'reset'] : ['reset', 'one'],
    )
    expect(summary.segments.map((s) => s.state.realmName)).toEqual([
      undefined,
      '次元I',
    ])
    expect(summarizeHistory([one], events, cutoff - 1000).futureCount).toBe(2)
  },
)

test('日期内保持不确定；次日仅在所有最终候选同值时恢复环境', async () => {
  const { estimateRate } = await import('../forecast/estimate')
  const p = await previewImport(
    '2026.12.06\n12:00 1000\n2026.12.07\n00:00 1200\n06:00 1400\n12:00 1800',
    { format: 'txt' },
  )
  const obs = p.observations.map((o, i) =>
    i === 0 ? { ...o, observedRealm: '混沌次元' } : o,
  )
  for (const name of ['混沌次元', '次元I', undefined]) {
    const events: HistoryEvent[] = [
      {
        id: 'd',
        source: 'manual',
        sequence: 0,
        type: 'realm_change',
        realmName: name,
        time: {
          precision: 'date',
          date: '2026-12-06',
          timeZone: 'Asia/Shanghai',
        },
      },
    ]
    expect(
      estimateRate({ observations: obs, events }, obs[0].time.timestamp).status,
    ).toBe('insufficient_data')
    const result = estimateRate(
      { observations: obs, events },
      obs.at(-1)!.time.timestamp,
    )
    expect(result.status).toBe(name === '混沌次元' ? 'ok' : 'insufficient_data')
    expect(result.environment.realmName).toBe(
      name === '混沌次元' ? name : undefined,
    )
  }
})

test('逐小时查看保留同刻实测，段内插值且不跨环境或转生', async () => {
  const { hourlyReading, hourMs } = await import('./hourlyChart')
  const { estimateRate } = await import('../forecast/predict')
  const base = (await history).observations[0]
  const rows = [
    [0, 2],
    [2, 4],
    [2, 5],
    [4, 1],
  ].map(([h, level], sequence) => ({
    ...base,
    id: String(sequence),
    sequence,
    level: String(level),
    time: { ...base.time, timestamp: cutoff + h * hourMs },
  }))
  const asOf = cutoff + 5 * hourMs
  const rate = estimateRate({ observations: rows, events: [] }, asOf)
  const chart = makeChart(summarizeHistory(rows, [], asOf).segments)
  expect(hourlyReading(chart, rate, cutoff + hourMs)).toEqual([
    { label: '段内拟合', level: '3', raw: 36n },
  ])
  expect(
    hourlyReading(chart, rate, cutoff + 2 * hourMs).map((r) => r.level),
  ).toEqual(['4', '5'])
  expect(hourlyReading(chart, rate, cutoff + 3 * hourMs)).toEqual([])
  expect(hourlyReading(chart, rate, asOf)).toEqual([])
})

test('图内选点保留分段边界与非整小时的实测和预测锚点', async () => {
  const { chartCursor, hourMs } = await import('./hourlyChart')
  const { estimateRate } = await import('../forecast/predict')
  const { chartForecast } = await import('../forecast/horizons')
  const historyData = await history
  const asOf = cutoff + 37 * 60_000
  const summary = summarizeHistory(
    historyData.observations,
    historyData.events,
    asOf,
  )
  const rate = estimateRate(historyData, asOf)
  const chart = makeChart(
    summary.segments.filter((s) => s.cycleId === summary.current?.id),
    chartForecast(rate, 24),
  )
  const anchors = chartCursor(chart, rate, false)
  const hourly = chartCursor(chart, rate, true)
  for (const cursor of [anchors, hourly]) {
    expect(cursor.pick(asOf).readings[0].label).toBe('当前预测')
    expect(cursor.pick(asOf + 24 * hourMs).readings[0].label).toBe('时段末预测')
    expect(cursor.pick(cutoff).readings[0].label).toBe('实测')
  }
  const tick = hourly.first + Math.ceil((asOf - hourly.first) / hourMs) * hourMs
  expect(hourly.pick(tick).readings[0].label).toBe('模型预测')
  expect(anchors.pick(tick).timestamp).toBe(asOf)
})

test('首次为本轮等级填写秘境时，最近两次实测之间可插值，预测沿用本轮连续历史', async () => {
  const { hourlyReading } = await import('./hourlyChart')
  const { estimateRate, projectForecast } = await import('../forecast/predict')
  const p = await previewImport(raw, { format: 'txt' })
  const stamp = (time: string) => Date.parse(time + '+08:00')
  const extra = (id: string, date: string, level: string): Observation => ({
    id,
    level,
    source: 'manual',
    sequence: 0,
    time: {
      timestamp: stamp(date),
      timeZone: 'Asia/Shanghai',
      precision: 'second',
    },
  })
  const latest = {
    ...extra('latest', '2026-12-09T11:32:00', '13673090'),
    observedRealm: '遗忘次元 · 异能 V',
  }
  const rows = [
    ...p.observations.filter((o) => o.time.timestamp <= cutoff),
    extra('extra', '2026-12-08T00:50:12', '12601184'),
    latest,
  ]
  const asOf = stamp('2026-12-09T12:16:12')
  const rate = estimateRate({ observations: rows, events: [] }, asOf)
  expect(rate).toMatchObject({
    status: 'ok',
    lastObservationId: 'latest',
    modelId: 'recent_theil_sen_v1',
    environment: { realmName: latest.observedRealm },
  })
  expect(rate.observationIds).toContain('latest')
  expect(rate.warnings.join(' ')).toContain('未注明秘境')
  expect(
    estimateRate({ observations: rows, events: [] }, cutoff).environment
      .realmName,
  ).toBeUndefined()
  const summary = summarizeHistory(rows, [], asOf)
  const chart = makeChart(
    summary.segments.filter((s) => s.cycleId === summary.current?.id),
  )
  expect(chart.groups.map((g) => g.points.length)).toEqual([16])
  const midpoint = (cutoff + latest.time.timestamp) / 2
  expect(hourlyReading(chart, rate, midpoint)[0]).toMatchObject({
    label: '段内拟合',
    raw: (12904900n ** 3n + 13673090n ** 3n) / 2n,
  })
  const now = projectForecast(rate, { kind: 'time', timestamp: asOf })
  const tomorrow = projectForecast(rate, {
    kind: 'time',
    timestamp: asOf + 86400000,
  })
  expect(BigInt(now.estimatedLevel!)).toBeGreaterThan(13673090n)
  expect(BigInt(tomorrow.estimatedLevel!)).toBeGreaterThan(
    BigInt(now.estimatedLevel!),
  )
})

test('存在秘境切换、其他环境变更、转生或等级下降时，首次填写秘境仍保留断点', async () => {
  const { estimateRate } = await import('../forecast/predict')
  const { hourlyReading } = await import('./hourlyChart')
  const p = await previewImport('2026.12.08\n00:00 10\n10:00 20\n20:00 30', {
    format: 'txt',
  })
  const [a, b, c] = p.observations
  const named = { ...c, observedRealm: '混沌次元' }
  const base = {
    id: 'change',
    sequence: 0,
    source: 'manual' as const,
    time: { ...b.time, timestamp: b.time.timestamp + 3600000 },
  }
  const cases: [Observation[], HistoryEvent[]][] = [
    [[a, { ...b, observedRealm: '次元I' }, named], []],
    [[a, b, named], [{ ...base, type: 'realm_change', realmName: '混沌次元' }]],
    [[a, b, named], [{ ...base, type: 'version_change', gameVersion: 'v2' }]],
    [[a, b, { ...named, level: '1' }], []],
    [[a, b, { ...named, level: '15' }], []],
  ]
  for (const [observations, events] of cases) {
    const summary = summarizeHistory(observations, events, c.time.timestamp)
    const rate = estimateRate({ observations, events }, c.time.timestamp)
    expect(rate.status).toBe('insufficient_data')
    expect(
      hourlyReading(
        makeChart(summary.segments),
        rate,
        (b.time.timestamp + c.time.timestamp) / 2,
      ),
    ).toEqual([])
  }
})
