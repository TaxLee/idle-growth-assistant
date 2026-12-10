import { expect, it } from 'vitest'
import type { Observation } from '../domain/history'
import { predict } from './predict'

const hour = 3_600_000
function history(rows: [number, string][]) {
  const observations: Observation[] = rows.map(([t, level], sequence) => ({
    id: String(sequence),
    sequence,
    source: 'manual',
    level,
    time: {
      timeZone: 'Asia/Shanghai',
      precision: 'second',
      timestamp: Math.round(t * hour),
    },
  }))
  return { observations, events: [] }
}
it('自动定时预测从最后实测按一个小时以上的最近区间精确外推，ETA 独立选模', () => {
  const data = history([
    [0, '1000000'],
    [6, '2000000'],
    [12, '3000000'],
  ])
  const p = predict(data, 12 * hour, { kind: 'hours', hours: 24 })
  expect(p).toMatchObject({
    modelId: 'latest_interval_v1',
    observationIds: ['1', '2'],
    estimatedPowerRaw: String(27n * 10n ** 18n + 4n * 19n * 10n ** 18n),
  })
  expect(
    predict(data, 12 * hour, { kind: 'level', level: '4000000' }).modelId,
  ).toBe('recent_theil_sen_v1')
})
it('不足一小时时需要三个正时长区间，采用斜率中位数并跳过同刻记录', () => {
  const short = history([
    [0, '100'],
    [6, '150'],
    [6.5, '220'],
  ])
  expect(predict(short, 6.5 * hour, { kind: 'hours', hours: 1 })).toMatchObject(
    { status: 'insufficient_data' },
  )
  const data = history([
    [0, '100'],
    [1, '200'],
    [2, '300'],
    [2, '300'],
    [2.5, '400'],
  ])
  const p = predict(data, 2.5 * hour, { kind: 'time', timestamp: 3.5 * hour })
  expect(p).toMatchObject({
    modelId: 'short_interval_median_v1',
    estimatedPowerRaw: '83000000',
    observationIds: ['0', '1', '2', '3', '4'],
  })
})
it('恰好一小时可用，平段预测保持实测等级', () => {
  const data = history([
    [0, '10000000'],
    [1, '10000000'],
  ])
  expect(predict(data, hour, { kind: 'hours', hours: 24 })).toMatchObject({
    estimatedLevel: '10000000',
    rateAaPerDay: 0,
    modelId: 'latest_interval_v1',
  })
})
it('同刻按源顺序冻结，跨转生及环境切换后重新收集证据', () => {
  const data = history([
    [0, '10000'],
    [2, '30000'],
    [2, '31000'],
    [3, '1'],
  ])
  const at = 2 * hour
  const before = predict(
    data,
    at,
    { kind: 'hours', hours: 2 },
    { through: data.observations[1] },
  )
  expect(before.observationIds).toEqual(['0', '1'])
  expect(before.lastObservedLevel).toBe('30000')
  expect(
    predict(data, 3 * hour, { kind: 'hours', hours: 24 }).estimatedLevel,
  ).toBeUndefined()
  const event = {
    id: 'change',
    time: { ...data.observations[1].time, timestamp: at + 1 },
    type: 'talent_change' as const,
    talentTier: 'II',
    source: 'manual' as const,
    sequence: 0,
  }
  expect(
    predict({ ...data, events: [event] }, at + 2, { kind: 'hours', hours: 1 })
      .estimatedLevel,
  ).toBeUndefined()
})
it('整数神力增量在高等级与毫秒时长下保持精确', () => {
  const data = history([
    [0, '10000000001'],
    [1, '10000000002'],
  ])
  const p = predict(data, hour, { kind: 'time', timestamp: hour + 7 })
  const end = 10000000002n ** 3n
  expect(p.estimatedPowerRaw).toBe(
    String(end + ((end - 10000000001n ** 3n) * 7n) / 3600000n),
  )
})
