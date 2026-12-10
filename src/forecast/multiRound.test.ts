import { expect, test } from 'vitest'
import text from '../../fixtures/level_history_2026.txt?raw'
import { previewImport } from '../import/records'
import { historyAt } from '../domain/timeline'
import type { HistoryEvent, Observation } from '../domain/history'
import { hourMs } from './rates'
import { estimateRate } from './estimate'
import {
  compareRoundPower,
  roundFundingProgress,
  historicalRounds,
  projectRounds,
  replayRound,
  type RoundPlan,
} from './multiRound'

function plan(hours: number): RoundPlan {
  return {
    horizonHours: hours,
    schedule: {
      kind: 'fixed',
      firstWaitHours: 2,
      roundHours: 24,
      overheadHours: 2,
    },
    growth: { kind: 'manual', rateAaPerDay: 1 },
  }
}
const history = previewImport(text, {
  format: 'txt',
  includeKnownRealmChange: true,
})
test('真实重置锚点后连续三次计划转生；时窗末尾停顿、整轮边界及残轮精确分开', async () => {
  const h = await history
  const at = Date.parse('2026-12-02T09:27:00+08:00')
  const timeline = historyAt(h.observations, h.events, at)
  const estimate = estimateRate(
    h,
    at,
    { mode: 'MANUAL_SCENARIO', manualRateAaPerDay: 2 },
    timeline,
  )
  expect(estimate.lastObservedLevel).toBe('1')
  const run = (hours: number) => projectRounds(timeline, estimate, plan(hours))
  for (const [hours, count, phase] of [
    [1, 0, 'horizon'],
    [2, 1, 'reset'],
    [3, 1, 'pause'],
    [28, 2, 'reset'],
    [54, 3, 'reset'],
    [64, 3, 'horizon'],
  ] as const) {
    const result = run(hours)
    expect(result.error).toBeUndefined()
    expect(result.resets).toBe(count)
    expect(result.rows.at(-1)).toMatchObject({ at: at + hours * hourMs, phase })
    if (phase === 'reset' || phase === 'pause')
      expect(result.rows.at(-1)?.power).toBe(1n)
  }
  const rows = run(64).rows
  expect(rows.map((r) => r.activeMs / hourMs)).toEqual([2, 24, 24, 8])
  expect(rows.map((r) => r.level)).toEqual([
    550321n,
    1000000n,
    1000000n,
    693361n,
  ])
  for (const row of rows) expect(row.power).toBe(row.level! ** 3n)
  const huge = plan(10000)
  expect(projectRounds(timeline, estimate, huge).error).toContain('100')
})
test('截止前已完成轮的同龄实测插值；无覆盖时保留缺样原因；未知未来不能改变推演', async () => {
  const h = await history
  const at = Date.parse('2026-11-23T00:53:00+08:00')
  const past = historyAt(h.observations, h.events, at)
  const model = estimateRate(h, at, {}, past)
  const scenario: RoundPlan = {
    horizonHours: 24 * 20,
    schedule: { kind: 'historical' },
    growth: { kind: 'historical' },
  }
  const result = projectRounds(past, model, scenario)
  expect(result.error).toBeUndefined()
  expect(result.resets).toBeGreaterThan(1)
  expect(
    result.samples.every(
      (c) => c.end <= at && c.start > Date.parse('2026-10-19T23:59:59+08:00'),
    ),
  ).toBe(true)
  expect(result.rows.at(-1)?.basis).toBe('historical')
  expect(result.rows.at(-1)?.evidence!.length).toBeGreaterThan(1)
  const timeline = historyAt(past.obs, past.known, at)
  expect(result).toEqual(
    projectRounds(
      timeline,
      estimateRate({ observations: past.obs, events: past.known }, at),
      scenario,
    ),
  )
  expect(replayRound(result.samples, 1000 * hourMs)).toEqual({ evidence: [] })
})
test('历史轮长只采用长于本轮已过时长的剩余样本；跨真实升级、无起点与下降的轮不参与', () => {
  const times = [0, 1, 3, 4, 5, 8, 9, 10, 12, 13, 16, 17, 19, 25]
  const levels = [20, 1, 10, 9, 1, 15, 1, 20, 1, 21, 1, 22, 1, 18]
  const rows: Observation[] = times.map((h, i) => ({
    id: String(i),
    level: String(levels[i]),
    sequence: 1,
    source: 'manual',
    time: {
      timestamp: h * hourMs,
      precision: 'minute',
      timeZone: 'Asia/Shanghai',
    },
  }))
  const events: HistoryEvent[] = [
    {
      id: 'x',
      source: 'manual',
      type: 'upgrade',
      upgradeName: '强化',
      sequence: 0,
      time: rows[5].time,
    },
  ]
  const past = historyAt(rows, events, 25 * hourMs)
  expect(historicalRounds(historyAt(rows, [], 25 * hourMs))).toEqual([])
  expect(historicalRounds(past).map((s) => s.start / hourMs)).toEqual([
    9, 12, 16,
  ])
  const result = projectRounds(
    past,
    estimateRate({ observations: rows, events }, 25 * hourMs),
    {
      horizonHours: 30,
      schedule: { kind: 'historical' },
      growth: { kind: 'historical' },
    },
  )
  expect(result.error).toContain('完整历史轮仅 0 轮')
})

test('以后各轮从 1 级沿用冻结的本轮参考速率，自填的本轮模型独立', async () => {
  const h = await history
  const t = Date.parse('2026-11-04T00:39:00+08:00')
  const timeline = historyAt(h.observations, h.events, t)
  const estimate = estimateRate(
    h,
    t,
    { mode: 'MANUAL_SCENARIO', manualRateAaPerDay: 1 },
    timeline,
  )
  const ref = estimateRate(h, t, { mode: 'AUTO_BASELINE' }, timeline)
  const result = projectRounds(timeline, estimate, {
    ...plan(40),
    growth: { kind: 'current_rate' },
  })
  const manual = projectRounds(timeline, estimate, {
    ...plan(40),
    growth: { kind: 'manual', rateAaPerDay: ref.rateAaPerDay! },
  })
  expect(result.carriedRate).toBe(ref.rateAaPerDay)
  expect(result.rows.at(-1)).toMatchObject({
    basis: 'current_rate',
    round: 2,
    level: manual.rows.at(-1)!.level,
  })
  expect(result.rows[0].level).toBe(manual.rows[0].level)
})

test('自动情景按目标定首转，复用同龄或本轮实测，按实际推演端点比较预算', async () => {
  const h = await history
  const t = Date.parse('2026-12-08T10:02:00+08:00')
  const timeline = historyAt(h.observations, h.events, t)
  const rate = estimateRate(h, t, {}, timeline)
  const result = projectRounds(timeline, rate, {
    horizonHours: 72,
    extendDefaultHorizon: true,
    schedule: { kind: 'auto', targetLevel: 14000000n },
    growth: { kind: 'auto' },
  })
  expect(result.error).toBeUndefined()
  expect(result.scheduleBasis).toBe('按目标等级首转')
  expect(result.rows[0].level).toBe(14000000n)
  expect(result.rows.length).toBeGreaterThanOrEqual(3)
  expect(result.rows.every((row) => row.level !== undefined)).toBe(true)
  const rows = result.rows
  const total = rows.reduce(
    (sum, r) =>
      sum + (r.phase === 'pause' || r.phase === 'reset' ? 0n : r.power!),
    0n,
  )
  expect(compareRoundPower(rows, '14000000')).toEqual({
    scheduled: total,
    retained: 14000000n ** 3n,
    difference: total - 14000000n ** 3n,
  })
  expect(roundFundingProgress(rows, 0n)).toEqual({ ready: true })
  expect(roundFundingProgress(rows, rows[0].power! + 1n)).toEqual({
    row: rows[1],
  })
  expect(roundFundingProgress(rows, total + 8n)).toEqual({ shortfall: 8n })
  expect(
    compareRoundPower([{ ...rows[0], power: undefined }], '1'),
  ).toBeUndefined()
  expect(
    roundFundingProgress([{ ...rows[0], power: undefined }], 10n),
  ).toBeUndefined()
  const atReset = [rows[0], { ...rows[1], power: 1n, phase: 'reset' as const }]
  expect(roundFundingProgress(atReset, rows[0].power! + 1n)).toEqual({
    shortfall: 1n,
  })
})
