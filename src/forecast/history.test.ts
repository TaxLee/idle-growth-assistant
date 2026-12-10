import { expect, test } from 'vitest'
import text from '../../fixtures/level_history_2026.txt?raw'
import regression from '../../fixtures/power_regression.json'
import { previewImport } from '../import/records'
import { integerCubeRoot } from '../domain/power'
import { estimateRate, predict } from './predict'

const history = previewImport(text, {
  format: 'txt',
  includeKnownRealmChange: true,
})
const at = (stamp: string) =>
  Date.parse('2026-' + stamp.replace(' ', 'T') + '+08:00')

test.each([
  ['10-19 12:00', 'oct19_old_end', 59.7930023],
  ['10-23 14:24', 'oct23_observed', 93.64415882],
  ['10-27 15:22', 'oct27_observed', 101.62821616],
  ['11-01 21:48', 'nov1_observed', 108.07099908],
  ['11-03 13:50', 'current_nov3', 108.42310761],
] as const)('原文观测窗口首末回归 %s', async (end, id, rate) => {
  const parsed = await history
  // These five reference averages describe entire observed cycles, including 10/19.
  // Compute them without assigning the ambiguous date to either environment.
  const result = estimateRate(
    { observations: parsed.observations, events: [] },
    at(end),
    { mode: 'SEGMENT_AVG' },
  )
  expect(result.rateAaPerDay).toBeCloseTo(rate, 7)
  const ref = regression.cases.find((c) => c.id === id)!
  expect(result.lastObservedLevel).toBe(ref.level)
  expect(BigInt(result.lastObservedLevel!) ** 3n).toBe(BigInt(ref.powerRaw))
})

test('MODEL-01：11/03 13:50 上次记录至 600 万级的固定情景与动态稳健模型分开', async () => {
  const h = await history
  const asOf = at('11-03 13:50'),
    target = { kind: 'level' as const, level: '6000000' }
  const p = predict(h, asOf, target, {
    mode: 'MANUAL_SCENARIO',
    manualRateAaPerDay: 108.4231076,
  })
  expect(p).toMatchObject({
    status: 'ok',
    modelId: 'manual_scenario_v1',
    lastObservedLevel: '5654365',
    environment: { realmName: '遗忘 IV' },
  })
  expect(p.etaHours).toBeCloseTo(7.79601934, 7)
  const automatic = predict(h, asOf, target)
  expect(automatic.modelId).toBe('recent_theil_sen_v1')
  expect(automatic.rateAaPerDay).not.toBe(p.rateAaPerDay)
  const future = predict(
    h,
    asOf,
    { kind: 'hours', hours: 24 },
    { mode: 'MANUAL_SCENARIO', manualRateAaPerDay: 108.4231076 },
  )
  expect(future.estimatedPowerRaw).toBe('289203580772831077125')
})

test('MODEL-09：10/18 截点不读次日遗忘 IV；日期当日不归属任何秘境样本', async () => {
  const h = await history
  const asOf = at('10-18 23:59')
  const cutoff = estimateRate(h, asOf)
  expect(cutoff).toEqual(
    estimateRate(
      {
        observations: h.observations.filter((o) => o.time.timestamp <= asOf),
        events: [],
      },
      asOf,
    ),
  )
  expect(cutoff.environment.realmName).toBeUndefined()
  for (const end of ['10-19 12:00', '10-19 12:44']) {
    const row = estimateRate(h, at(end))
    expect(row.status).toBe('insufficient_data')
    expect(row.environment.realmName).toBeUndefined()
  }
  const row = estimateRate(h, at('10-23 14:24'), { mode: 'SEGMENT_AVG' })
  expect(row.environment.realmName).toBe('遗忘 IV')
  expect(row.candidates[1].startAt).toBeGreaterThanOrEqual(at('10-20 00:00'))
})

test.each(['08-24 02:33', '09-14 11:54'])(
  '同刻转生前后分别截点 %s',
  async (end) => {
    const h = await history,
      asOf = at(end)
    const rows = h.observations.filter((o) => o.time.timestamp === asOf)
    const before = estimateRate(h, asOf, { through: rows[0] })
    const after = estimateRate(h, asOf, { through: rows[1] })
    expect(before.rateAaPerDay).toBeGreaterThan(0)
    expect(after.currentCycleId).not.toEqual(before.currentCycleId)
    expect(after.lastObservedLevel).toBe('1')
    expect(after.status).toBe('insufficient_data')
  },
)

test('12/08 固定截点未完成轮：外推锚点、模型样本与旧日期切点可复现', async () => {
  const h = await history,
    asOf = at('12-08 10:02')
  const p = predict(h, asOf, { kind: 'hours', hours: 0 })
  expect(p).toMatchObject({
    estimatedPowerRaw: '2149136156304649000000',
    lastObservedLevel: '12904900',
    estimatedAt: asOf,
    modelId: 'latest_interval_v1',
  })
  const source = new Set(
    h.observations
      .filter(
        (o) =>
          o.time.timestamp >= at('12-08 00:32') && o.time.timestamp <= asOf,
      )
      .map((o) => o.id),
  )
  expect(new Set(p.observationIds)).toEqual(source)
  expect(p).toEqual(
    predict(
      {
        observations: h.observations.filter((o) => o.time.timestamp <= asOf),
        events: h.events,
      },
      asOf,
      { kind: 'hours', hours: 0 },
    ),
  )
})

test('六档概览预测共用最后实测，时段从当前截点起算', async () => {
  const { chartForecast, horizons } = await import('./horizons')
  const h = await history
  const last = at('12-08 10:02')
  const asOf = last + 6 * 3600000
  const rate = estimateRate(h, asOf, {
    mode: 'MANUAL_SCENARIO',
    manualRateAaPerDay: 24,
  })
  const raw = 12904900n ** 3n
  for (const [hours] of horizons) {
    expect(chartForecast(rate, hours).map((p) => [p.timestamp, p.raw])).toEqual(
      [
        [last, raw],
        [asOf, integerCubeRoot(raw + 6n * 10n ** 18n) ** 3n],
        [
          asOf + hours * 3600000,
          integerCubeRoot(raw + BigInt(6 + hours) * 10n ** 18n) ** 3n,
        ],
      ],
    )
  }
  expect(
    chartForecast(estimateRate({ observations: [], events: [] }, asOf), 24),
  ).toEqual([])
})

test('概览缓存的完整分段不能越过更早或同刻靠前的查询截点', async () => {
  const { historyAt } = await import('../domain/timeline')
  const h = await history
  const cached = historyAt(h.observations, h.events, at('12-08 10:02'))
  const start = at('08-24 02:33')
  const through = h.observations.find((o) => o.time.timestamp === start)!
  expect(estimateRate(h, start, { through }, cached)).toEqual(
    estimateRate(h, start, { through }),
  )
})
