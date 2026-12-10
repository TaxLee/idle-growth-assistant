import { describe, expect, test } from 'vitest'
import { segmentCycles } from '../domain/cycles'
import { type HistoryEvent, type Observation } from '../domain/history'
import { powerFromLevel } from '../domain/power'
import { previewImport } from '../import/records'
import text from '../../fixtures/level_history_2026.txt?raw'
import {
  latestAdjacentFit,
  tailPowerCurve,
  unimodalTailCandidate,
} from './legacy'
import { estimateRate, predict, projectForecast } from './predict'
import { aaRaw, dayMs } from './rates'

const points = (
  levels: number[],
  minutes: number[],
  scale = 1,
): Observation[] =>
  levels.map((v, i) => ({
    id: 'p' + i,
    sequence: i,
    level: String(v * scale),
    source: 'manual',
    time: {
      timestamp: minutes[i] * 60_000,
      precision: 'minute',
      timeZone: 'Asia/Shanghai',
    },
  }))
const history = previewImport(text, {
  format: 'txt',
  includeKnownRealmChange: true,
})

test('相邻中位数只取最近三个正时长区间；同刻保留原序，平段参加中位数', () => {
  const data = points(
    [2, 3, 4, 4, 5, 5, 7],
    [0, 100, 200, 200, 300, 400, 500],
    1_000_000,
  )
  const fit = latestAdjacentFit(segmentCycles(data).trends[0])
  expect(fit.observationIds).toEqual(['p3', 'p4', 'p5', 'p6'])
  expect(fit.pairCount).toBe(3)
  expect(fit.rateAaPerDay).toBeCloseTo((125 - 64) * 14.4)
  expect(
    latestAdjacentFit(segmentCycles(data.slice(0, -1)).trends[0])
      .excludedPairCount,
  ).toBe(1)
})

test('单峰速率拟合与等级或神力量级无关，末次平段和零增长保持可见', () => {
  for (const scale of [1, 1_000_000]) {
    const data = points([1, 4, 6, 7, 8, 8], [0, 60, 120, 240, 480, 720], scale)
    const fit = unimodalTailCandidate(segmentCycles(data).trends[0])
    expect(fit.rateAaPerDay).toBe(0)
    expect(fit.slopeAaPerDaySquared).toBeLessThan(0)
    expect(
      predict(
        { observations: data, events: [] },
        720 * 60000,
        { kind: 'hours', hours: 6 },
        { mode: 'UNIMODAL_TAIL' },
      ),
    ).toMatchObject({
      estimatedPowerRaw: String(powerFromLevel(BigInt(8 * scale))),
      status: 'ok',
    })
  }
})

test('减速按实际时长积分，速率降为零时神力封顶', () => {
  const curve = tailPowerCurve(100, -20)
  expect(curve.gainRaw(dayMs)).toBe(90n * aaRaw)
  expect(curve.gainRaw(5 * dayMs)).toBe(250n * aaRaw)
  expect(curve.gainRaw(7 * dayMs)).toBe(curve.maximumGainRaw)
  expect(tailPowerCurve(24, 0).gainRaw(dayMs / 24)).toBe(aaRaw)
})

test('曲线 ETA 是第一个可达到整数等级的毫秒；超平台目标无法达到', () => {
  const data = points([1, 4, 6, 7, 8], [0, 60, 120, 240, 480], 1_000_000)
  const rate = estimateRate({ observations: data, events: [] }, 480 * 60000, {
    mode: 'UNIMODAL_TAIL',
  })
  expect(rate.slopeAaPerDaySquared).toBeLessThan(0)
  const goal = powerFromLevel(8_100_000n)
  const eta = projectForecast(rate, {
    kind: 'power',
    powerRaw: String(goal - 1n),
  })
  const at = eta.estimatedAt!
  expect(eta.targetLevel).toBe('8100000')
  expect(
    BigInt(
      projectForecast(rate, { kind: 'time', timestamp: at }).estimatedPowerRaw!,
    ),
  ).toBeGreaterThanOrEqual(goal)
  expect(
    BigInt(
      projectForecast(rate, { kind: 'time', timestamp: at - 1 })
        .estimatedPowerRaw!,
    ),
  ).toBeLessThan(goal)
  expect(
    projectForecast(rate, { kind: 'level', level: '20000000' }),
  ).toMatchObject({ unreachable: true, risk: 'high' })
  expect(
    projectForecast(rate, { kind: 'level', level: '8000000' }),
  ).toMatchObject({ reached: true, etaHours: 0 })
})

describe.each(['LATEST_ADJACENT', 'UNIMODAL_TAIL'] as const)('%s', (mode) => {
  test('首次注明秘境可延续轮内趋势；已知切换和显式事件各自截断', () => {
    const data = points([100, 200, 300], [0, 60, 120])
    data[1].observedRealm = '甲'
    const fit = () =>
      estimateRate({ observations: data, events: [] }, 120 * 60000, { mode })
    expect(fit().observationIds).toEqual(['p0', 'p1', 'p2'])
    expect(fit().warnings.join('')).toContain('首次注明秘境')
    data[2].observedRealm = '乙'
    expect(fit().status).toBe('insufficient_data')
    const change: HistoryEvent = {
      id: 'up',
      sequence: 0,
      type: 'upgrade',
      upgradeName: '升级',
      source: 'manual',
      time: data[1].time,
    }
    delete data[2].observedRealm
    expect(
      estimateRate({ observations: data, events: [change] }, 120 * 60000, {
        mode,
      }).observationIds,
    ).toEqual(['p1', 'p2'])
  })
  test('真实同刻重置前后不借用速率，日期变更当日不拟合', async () => {
    const h = await history
    const before = Date.parse('2026-09-14T11:54:00+08:00')
    const pair = h.observations.filter((o) => o.time.timestamp === before)
    expect(
      estimateRate(h, before, { mode, through: pair[0] }).rateAaPerDay,
    ).toBeGreaterThan(0)
    expect(estimateRate(h, before, { mode, through: pair[1] })).toMatchObject({
      lastObservedLevel: '1',
      status: 'insufficient_data',
      observationIds: [],
    })
    expect(
      estimateRate(h, Date.parse('2026-10-19T12:44:00+08:00'), { mode }).status,
    ).toBe('insufficient_data')
  })
})
