import { expect, it } from 'vitest'
import { runBacktest, summarizeEvaluations } from './backtest'
import { predict } from './predict'
import { parseInstant } from '../domain/historyTime'
import type { HistoryEvent, Observation } from '../domain/history'
const zone = 'Asia/Shanghai'
const start = parseInstant('2026-10-17 10:00', zone).timestamp
function point(hours: number, level: number, sequence = 0): Observation {
  return {
    id: hours + '-' + level,
    level: String(level),
    time: {
      timestamp: start + hours * 3_600_000,
      timeZone: zone,
      precision: 'minute',
    },
    source: 'manual',
    sequence,
  }
}
function score(observations: Observation[], events: HistoryEvent[] = []) {
  return runBacktest({ observations, events }).filter(
    (r) => r.mode === 'AUTO' && r.originId === observations[1].id,
  )
}
it('评分仅在同段实测之间插值，目标取截点时的下一个百万级', () => {
  const samples = [point(0, 1000000), point(6, 1500000), point(30, 2200000)]
  const rows = score(samples)
  const result = rows.find((r) => r.horizon === 12)!
  expect(result).toMatchObject({
    status: 'interpolated',
    bracketHours: 24,
    leftId: samples[1].id,
    rightId: samples[2].id,
  })
  const expectedRaw = (1500000n ** 3n + 2200000n ** 3n) / 2n
  const projectedRaw = 1500000n ** 3n + (1500000n ** 3n - 1000000n ** 3n) * 2n
  expect(result.errorPowerAa).toBeCloseTo(
    Number(projectedRaw - expectedRaw) / 1e18,
    10,
  )
  expect(rows.find((r) => r.horizon === 24)).toMatchObject({
    status: 'exact',
    bracketHours: 0,
  })
  expect(rows.find((r) => r.horizon === 'ETA')).toMatchObject({
    status: 'interpolated',
    targetLevel: '2000000',
    bracketHours: 24,
  })
  expect(rows.find((r) => r.horizon === 48)?.status).toBe('no_followup')
})
it('分开统计宽括区、条件改变和无预测，未来变更不会改写已评分的较短跨度', () => {
  const points = [
    point(0, 1000000),
    point(6, 1200000),
    point(18, 1500000),
    point(60, 1750000),
  ]
  const event: HistoryEvent = {
    id: 'future',
    time: point(22, 1).time,
    sequence: 1,
    source: 'manual',
    type: 'realm_change',
    realmName: '新秘境',
  }
  expect(score(points).find((r) => r.horizon === 24)?.status).toBe(
    'wide_bracket',
  )
  const rows = score(points, [event])
  expect(rows.find((r) => r.horizon === 12)).toEqual(
    score(points).find((r) => r.horizon === 12),
  )
  expect(rows.find((r) => r.horizon === 24)?.status).toBe('conditions_changed')
  expect(summarizeEvaluations(rows)).toMatchObject({
    candidates: 4,
    scored: 1,
    coverage: 0.25,
    maeEtaHours: null,
  })
  expect(
    runBacktest({ observations: points, events: [] }).find(
      (r) =>
        r.originId === points[0].id && r.horizon === 12 && r.mode === 'RECENT',
    )?.status,
  ).toBe('no_prediction')
})
it('同分钟高点和重置分别作为截点，禁止跨重置借用速率或评价标签', () => {
  const points = [
    point(0, 1000000),
    point(6, 1200000),
    point(6, 1, 1),
    point(18, 1000000),
  ]
  const rows = runBacktest({ observations: points, events: [] }).filter(
    (r) => r.mode === 'AUTO' && r.horizon === 12,
  )
  expect(rows.find((r) => r.originId === points[1].id)?.status).toBe(
    'conditions_changed',
  )
  expect(rows.find((r) => r.originId === points[2].id)?.status).toBe(
    'no_prediction',
  )
})

it('事后修订的切点无法回放，不能错用较早观测的投影结果', () => {
  const points = [
    point(0, 100),
    point(6, 200),
    { ...point(12, 300), editedAt: start + 99 * 3600000 },
    point(24, 400),
  ]
  const rows = runBacktest({ observations: points, events: [] }).filter(
    (r) => r.originId === points[2].id,
  )
  expect(rows.every((r) => r.status.toString() === 'unreplayable_origin')).toBe(
    true,
  )
})
it('精确等级读数仍受跨越括区限制，并保留两端观测', () => {
  const points = [point(0, 500000), point(6, 750000), point(54, 1000000)]
  const eta = () => score(points).find((r) => r.horizon === 'ETA')
  expect(eta()?.status).toBe('wide_bracket')
  points[2] = point(24, 1000000)
  expect(eta()).toMatchObject({
    status: 'interpolated',
    leftId: points[1].id,
    rightId: points[2].id,
    bracketHours: 18,
  })
})
it('未来观测神力误差超出有限范围时单独计数', () => {
  const points = [
    point(0, 500000),
    point(6, 750000),
    { ...point(18, 1000000), level: '9'.repeat(256) },
  ]
  const row = score(points).find((r) => r.horizon === 12)!
  expect(row.status.toString()).toBe('numeric_range')
  expect(summarizeEvaluations([row])).toMatchObject({
    scored: 0,
    maePowerAa: null,
  })
})
it('目标尚未被观测包围，区分未来有边界和随访结束', () => {
  const points = [point(0, 1000), point(6, 1500), point(24, 2000)]
  expect(score(points).find((r) => r.horizon === 'ETA')?.status).toBe(
    'no_followup',
  )
  const event: HistoryEvent = {
    id: 'change',
    time: point(26, 1).time,
    sequence: 2,
    type: 'upgrade',
    source: 'manual',
    upgradeName: '强化',
  }
  expect(score(points, [event]).find((r) => r.horizon === 'ETA')?.status).toBe(
    'conditions_changed',
  )
})

it('手动转生也作为 1 级起点回放，补上同刻 1 级不会重复评分', () => {
  const one = point(6, 1)
  const event: HistoryEvent = {
    id: 'rebirth',
    type: 'rebirth',
    time: one.time,
    sequence: 1,
    source: 'manual',
  }
  const levels = [point(0, 5000), point(18, 2000000)]
  const origins = (points: Observation[]) =>
    runBacktest({ observations: points, events: [event] }).filter(
      (r) =>
        r.mode === 'AUTO' &&
        r.horizon === 12 &&
        r.originAt === one.time.timestamp,
    )
  expect(origins(levels)).toMatchObject([
    { originId: event.id, originLevel: '1', status: 'no_prediction' },
  ])
  expect(origins([...levels, one])).toMatchObject([
    { originId: one.id, originLevel: '1', status: 'no_prediction' },
  ])
})

it('后改备注的秘境、拟合点与起点使用当时版本；缺少旧版本时单列不可回放', () => {
  const points = [
    point(0, 1000000),
    point(6, 1200000),
    point(12, 1500000),
    point(24, 1800000),
  ]
  const change: HistoryEvent = {
    id: 'realm',
    type: 'realm_change',
    source: 'manual',
    sequence: 1,
    time: point(11, 1).time,
    realmName: '混沌次元',
  }
  const until = point(36, 1).time.timestamp
  const sample = (obs: Observation[], events: HistoryEvent[]) =>
    runBacktest({ observations: obs, events }).find(
      (r) =>
        r.originId === points[2].id && r.horizon === 12 && r.mode === 'AUTO',
    )
  const baseline = sample(points, [change])
  expect(baseline?.status).toBe('no_prediction')
  expect(
    sample(points, [{ ...change, editedAt: until, note: '补充备注' }])?.status,
  ).toBe('unreplayable_history')
  expect(
    sample(points, [
      {
        ...change,
        editedAt: until,
        note: '补充备注',
        revisions: [{ until, row: change }],
      },
    ]),
  ).toEqual(baseline)
  for (const i of [0, 2]) {
    const modified = points.map((p, j) =>
      j === i ? { ...p, level: '1500001', editedAt: until } : p,
    )
    expect(sample(modified, [])?.status).toBe(
      i === 0 ? 'unreplayable_history' : 'unreplayable_origin',
    )
    modified[i] = { ...modified[i], revisions: [{ until, row: points[i] }] }
    expect(sample(modified, [])?.originLevel).toBe(points[2].level)
    expect(sample(modified, [])?.errorLevel).toBe(
      sample(points, [])?.errorLevel,
    )
  }
})

it('修正观测时刻后，仍能在原有切点回放；后移的拟合点不会消失', () => {
  const points = [
    point(0, 1000000),
    point(6, 1200000),
    point(12, 1500000),
    point(24, 1800000),
  ]
  const until = point(36, 1).time.timestamp
  const altered = points.map((row, i) =>
    i === 1
      ? {
          ...row,
          time: point(15, 1).time,
          editedAt: until,
          revisions: [{ until, row }],
        }
      : row,
  )
  const rows = runBacktest({ observations: altered, events: [] })
  const origin = rows.find(
    (r) => r.originId === points[1].id && r.mode === 'AUTO' && r.horizon === 12,
  )
  expect(origin?.originAt).toBe(points[1].time.timestamp)
  expect(origin?.modelId).toBe('latest_interval_v1')
  const later = rows.find(
    (r) => r.originId === points[2].id && r.mode === 'AUTO' && r.horizon === 12,
  )
  expect(later?.modelId).toBe('latest_interval_v1')
  const q = { kind: 'hours', hours: 12 } as const
  const t = points[2].time.timestamp
  const original = predict({ observations: points, events: [] }, t, q, {
    through: points[2],
  })
  const replayed = predict({ observations: altered, events: [] }, t, q, {
    through: points[2],
  })
  expect(replayed.observationIds).toEqual([points[1].id, points[2].id])
  expect(replayed.estimatedPowerRaw).toBe(original.estimatedPowerRaw)
})

it('旧版记录若已挪到截点之后且缺失旧值，不假设其原位置也在将来', () => {
  const points = [point(0, 1000000), point(6, 1200000), point(18, 1500000)]
  const edited = {
    ...point(25, 1700000),
    editedAt: point(36, 1).time.timestamp,
  }
  const rows = score([...points, edited])
  expect(rows.find((r) => r.horizon === 12)?.status).toBe(
    'unreplayable_history',
  )
  const versioned = {
    ...edited,
    revisions: [{ until: edited.editedAt, row: point(25, 1700000) }],
  }
  expect(score([...points, versioned]).find((r) => r.horizon === 12)).toEqual(
    score(points).find((r) => r.horizon === 12),
  )
})
