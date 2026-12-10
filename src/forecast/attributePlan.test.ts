import { expect, test } from 'vitest'
import fixture from '../../fixtures/level_history_2026.txt?raw'
import { previewImport } from '../import/records'
import {
  defaultTimeZone,
  reviseRecord,
  type AttributePanel,
  type BalanceObservation,
  type HistoryEvent,
  type Observation,
} from '../domain/history'
import { workbookExample } from '../domain/workbookScenario'
import { currentRoundRate, projectForecast } from './predict'
import { pairedCurve, planningFacts } from './planningFacts'
import { compareAttributePlans, sameAgeEvidence } from './attributePlan'

const hour = 3600000,
  base = Date.parse('2026-12-01T00:00:00+08:00')
const time = (h: number) => ({
  timestamp: base + h * hour,
  precision: 'second' as const,
  timeZone: defaultTimeZone,
})
const panel = { attack: '0', crit: '0', bonus: '0', exp: '0', other: '0' }
const one = { attack: 1n, crit: 1n, bonus: 1n }
const row = (
  h: number,
  level: number,
  more: Partial<Observation> = {},
): Observation => ({
  id: 'level-' + h,
  source: 'manual',
  sequence: 2,
  time: time(h),
  level: String(level),
  ...more,
})
const upgrade = (
  h: number,
  more: Partial<Extract<HistoryEvent, { type: 'upgrade' }>> = {},
): HistoryEvent => ({
  id: 'buy-' + h,
  source: 'manual',
  sequence: 4,
  time: time(h),
  type: 'upgrade',
  upgradeName: '属性',
  ...more,
})
const reset = (
  h: number,
  more: Partial<Extract<HistoryEvent, { type: 'rebirth' }>> = {},
): HistoryEvent => ({
  id: 'reset-' + h,
  source: 'manual',
  sequence: 1,
  time: time(h),
  type: 'rebirth',
  ...more,
})
const hist = (
  observations: Observation[],
  events: HistoryEvent[] = [],
  balances: BalanceObservation[] = [],
) => ({ observations, events, balances, deletions: [] })
const result = (
  h: ReturnType<typeof hist>,
  asOf: number,
  source: 'cube' | 'unknown' | 'paired' = 'cube',
) => {
  const facts = planningFacts(h, asOf)
  return compareAttributePlans(
    facts,
    currentRoundRate(facts.timeline),
    one,
    {},
    'workbook',
    source,
  )
}

test('RP-03 真实 TXT 基线只给本轮：冻结截点的 24 小时结果、来源与不补零', async () => {
  const h = await previewImport(fixture, {
    format: 'txt',
    includeKnownRealmChange: true,
  })
  const facts = planningFacts(
    hist(h.observations, h.events),
    Date.parse('2026-12-08T10:02:00+08:00'),
  )
  const rate = currentRoundRate(facts.timeline)
  expect(facts.timeline.obs).toHaveLength(335)
  expect(facts.timeline.grouping.cycles).toHaveLength(17)
  expect(
    projectForecast(rate, { kind: 'hours', hours: 24 }).estimatedLevel,
  ).toBe('13618410')
  expect(facts.balance).toBeUndefined()
  expect(facts.panel).toEqual({})
  expect(
    compareAttributePlans(facts, rate, one, {}, 'workbook', 'cube').kind,
  ).toBe('missing')
})
test('RP-03/RP-05 已达标即使缺余额也为零，余额充足可直接支付，缺值和有效零分开', () => {
  const h = hist([
    row(0, 100, { observedPanel: { attack: '8', crit: '1', bonus: '1' } }),
  ])
  expect(result(h, base).kind).toBe('reached')
  h.observations[0].observedPanel = panel
  expect(result(h, base).kind).toBe('balance')
  h.observations[0].observedBalanceRaw = '9000000001'
  expect(result(h, base)).toMatchObject({
    kind: 'direct',
    direct: { spent: 9000000000n, balance: 1n },
  })
  h.observations[0].observedBalanceRaw = '0'
  expect(result(h, base, 'unknown')).toMatchObject({
    kind: 'wait',
    funding: 9000000000n,
    level: undefined,
    horizon: undefined,
  })
  expect(result(h, base)).toMatchObject({
    kind: 'wait',
    early: [
      { wait: 0, firstRaw: 1000000n, age: undefined, finalRaw: 8999000000n },
    ],
  })
})
test('实录按获知版本、撤回、删除、事件时间和同刻顺序读取；未知支出中断旧余额和面板', () => {
  const first = row(0, 2, {
    observedPanel: panel,
    observedBalanceRaw: '7',
    firstKnownAt: base,
  })
  const buy = upgrade(1, {
    before: panel,
    after: { attack: '1' },
    costPowerRaw: '2',
    firstKnownAt: base + hour,
  })
  const version = reviseRecord(
    { ...buy, costPowerRaw: '3' },
    buy,
    base + 2 * hour,
  )
  const reading: BalanceObservation = {
    id: 'balance',
    eventId: buy.id,
    source: 'manual',
    phase: 'afterPurchase',
    versions: [
      { knownAt: base + hour, time: time(1), powerRaw: '5' },
      { knownAt: base + 2 * hour, time: time(1), powerRaw: '4' },
      { knownAt: base + 3 * hour, time: time(1), powerRaw: null },
    ],
  }
  const h = hist([first], [version], [reading])
  expect(
    planningFacts(h, base + hour, { id: 'earlier', sequence: 2 }).balance,
  ).toBe(7n)
  expect(planningFacts(h, base + hour)).toMatchObject({
    balance: 5n,
    panel: { attack: '1' },
    balanceEvidence: [{ id: 'balance', knownAt: base + hour }],
  })
  expect(planningFacts(h, base + 2 * hour).balance).toBe(4n)
  expect(
    planningFacts(h, base + 3 * hour).balanceEvidence.map((r) => r.id),
  ).toEqual([first.id, buy.id])
  const removed = {
    ...h,
    events: [],
    deletions: [
      {
        id: buy.id,
        kind: 'event' as const,
        source: buy.source,
        deletedAt: base + 4 * hour,
        row: version,
      },
    ],
  }
  expect(planningFacts(removed, base + 3 * hour).balance).toBe(4n)
  expect(planningFacts(removed, base + 4 * hour).balance).toBe(7n)
  const unknown = planningFacts(
    hist([first], [buy, upgrade(2)]),
    base + 2 * hour,
  )
  expect(unknown.balance).toBeUndefined()
  expect(unknown.panel).toEqual({})
  expect(result(hist([first], [buy]), base + hour).kind).toBe('missing')
})
test('冲突收支、同刻有序重置、仅知日期的购买和独立新面板', () => {
  const h = hist(
    [row(0, 10, { observedBalanceRaw: '10', observedPanel: panel })],
    [upgrade(1, { costPowerRaw: '12', after: panel })],
    [
      {
        id: 'after',
        eventId: 'buy-1',
        source: 'manual',
        phase: 'afterPurchase',
        versions: [{ knownAt: base + hour, time: time(1), powerRaw: '40' }],
      },
    ],
  )
  expect(planningFacts(h, base + hour).balance).toBeUndefined()
  h.observations.push(row(2, 12, { observedBalanceRaw: '40' }))
  expect(planningFacts(h, base + hour * 2).balance).toBe(40n)
  const withReset = hist(
    [...h.observations, row(3, 1)],
    [...h.events, reset(3, { actualSettledPowerRaw: '5' })],
    h.balances,
  )
  expect(planningFacts(withReset, base + hour * 3).balance).toBe(45n)
  expect(
    planningFacts(
      hist([...h.observations, row(3, 1)], h.events, h.balances),
      base + hour * 3,
    ).balance,
  ).toBeUndefined()
  const dated = upgrade(0, {
    time: { precision: 'date', date: '2026-12-02', timeZone: defaultTimeZone },
  })
  expect(
    planningFacts(hist(h.observations, [dated]), base + 36 * hour).panel,
  ).toEqual({})
})
test('回执变化晚于最后等级时，预算仍可读，本轮到达时间须等新等级；同刻直接转只按实测等级', () => {
  const h = hist([
    row(0, 1000, { observedBalanceRaw: '0', observedPanel: panel }),
    row(8, 1500),
  ])
  const ordinary = result(h, base + 8 * hour)
  expect(ordinary.kind).toBe('wait')
  if (ordinary.kind !== 'wait') throw Error()
  expect(ordinary.horizon).toBeGreaterThan(0)
  expect(ordinary.early[0]).toMatchObject({
    wait: 0,
    firstRaw: 1500n ** 3n,
    finalRaw: 9000000000n - 1500n ** 3n,
  })
  const later = result(
    { ...h, events: [upgrade(9, { after: panel, costPowerRaw: '0' })] },
    base + 10 * hour,
  )
  expect(later).toMatchObject({
    kind: 'wait',
    level: 2081n,
    horizon: undefined,
    early: [],
  })
})
test('提前候选由实际轮龄产生；每轮一票，显示包围该轮龄的实测和面板来源，排除异境与未匹配面板', () => {
  const observations: Observation[] = []
  function cycle(
    start: number,
    configuration: AttributePanel,
    realm = '遗忘 IV',
  ) {
    observations.push(
      row(start, 1, { observedPanel: configuration, observedRealm: realm }),
      row(start + 3, 1400),
      row(start + 7, 1800),
    )
  }
  cycle(0, panel, '异环境')
  cycle(10, panel)
  cycle(20, panel)
  cycle(30, { ...panel, exp: '1' })
  observations.push(
    row(40, 1, { observedPanel: panel }),
    row(41, 1000),
    row(49, 1500, { observedBalanceRaw: '0' }),
  )
  const h = hist(observations)
  const run = result(h, base + 49 * hour)
  if (run.kind !== 'wait') throw Error()
  const candidate = run.early.find((c) => c.basis)!
  expect(candidate.age).toBe(7 * hour)
  expect(candidate.evidence.map((e) => e.left.row.id)).toEqual([
    'level-17',
    'level-27',
  ])
  expect(
    candidate.evidence.every((e) => e.left === e.right && e.level === 1800n),
  ).toBe(true)
  expect(candidate.evidence[0].left.panelSources[0].id).toBe('level-10')

  const unrecordedRealm = hist(
    observations.map((o) => ({ ...o, observedRealm: undefined })),
  )
  const unknownRealm = result(unrecordedRealm, base + 49 * hour)
  expect(unknownRealm.kind).toBe('wait')
  if (unknownRealm.kind === 'wait') {
    expect(unknownRealm.early.flatMap((c) => c.evidence)).toEqual([])
    expect(unknownRealm.early.some((c) => c.basis)).toBe(false)
  }
})
test('配对实结比例只取同面板、同版本及秘境，留后轮在训练等级覆盖内核验', () => {
  const obs = [row(0, 2, { observedPanel: panel, observedRealm: '遗忘 IV' })]
  const events: HistoryEvent[] = [
    {
      id: 'v',
      source: 'manual',
      sequence: 0,
      type: 'version_change',
      time: time(0),
      gameVersion: '1',
    },
  ]
  for (const [h, l] of [
    [1, 8],
    [2, 10],
    [3, 9],
  ])
    events.push(
      reset(h, {
        confirmedFinalLevel: String(l),
        actualSettledPowerRaw: String(2n * BigInt(l) ** 3n),
      }),
    )
  const facts = planningFacts(hist(obs, events), base + 3 * hour)
  expect(pairedCurve(facts, panel)).toMatchObject({
    curve: { first: 8n, last: 10n },
    error: 0n,
    check: { id: 'reset-3' },
  })
  expect(pairedCurve(facts, { ...panel, crit: '2' })).toBeUndefined()
  expect(
    pairedCurve(planningFacts(hist(obs, events), base + 2 * hour), panel),
  ).toBeUndefined()
})
test('计算器仅采纳与这条等级、时刻和本轮起点均一致的原值；修订前后之冲突不冒充当时事实', () => {
  const start = Date.parse(workbookExample.rebirthAt + ':00+08:00'),
    end = Date.parse(workbookExample.observedAt + '+08:00')
  const observed = row(0, 12601184, {
    time: { ...time(0), timestamp: end },
    calculator: workbookExample,
  })
  const resetRow = reset(0, { time: { ...time(0), timestamp: start } })
  const before = planningFacts(hist([observed], [resetRow]), end)
  expect(before.panel.crit).toBe('16200')
  const bad = reviseRecord(
    { ...observed, observedPanel: { crit: '2' } },
    observed,
    end + 1000,
  )
  expect(planningFacts(hist([bad], [resetRow]), end).panel.crit).toBe('16200')
  expect(
    planningFacts(hist([bad], [resetRow]), end + 1000).panelIssues.crit,
  ).toContain('不一致')
  expect(planningFacts(hist([observed]), end).panel).toEqual({})
})

test('同龄插值按理论神力计算，每个独立轮只有一票，超出实测范围时弃答', () => {
  const p = (h: number, l: number) => ({
    row: row(h, l),
    panel,
    panelSources: [],
    environment: '[]',
  })
  const segments = [
    { id: 'a', start: base, points: [p(0, 1), p(2, 10)] },
    { id: 'b', start: base + 10 * hour, points: [p(10, 1), p(12, 20)] },
  ]
  const hits = sameAgeEvidence([...segments, segments[0]], panel, hour)
  expect(hits.map((h) => [h.raw, h.level])).toEqual([
    [500n, 7n],
    [4000n, 15n],
  ])
  expect(sameAgeEvidence(segments, panel, 3 * hour)).toEqual([])
  expect(sameAgeEvidence(segments, { ...panel, exp: '1' }, hour)).toEqual([])
})
test('留后轮之前尚未获知的最终等级和实结不进入训练', () => {
  const obs = [row(0, 2, { observedPanel: panel, observedRealm: '遗忘 IV' })]
  const v: HistoryEvent = {
    id: 'version',
    type: 'version_change',
    gameVersion: '1',
    sequence: 0,
    time: time(0),
    source: 'manual',
  }
  const receipt = (h: number, l: number) =>
    reset(h, {
      confirmedFinalLevel: String(l),
      actualSettledPowerRaw: String(l ** 3),
    })
  const first = receipt(1, 8),
    second = receipt(2, 10),
    check = receipt(3, 9)
  const late = { ...first, firstKnownAt: base + 4 * hour }
  expect(
    pairedCurve(
      planningFacts(hist(obs, [v, late, second, check]), base + 5 * hour),
      panel,
    ),
  ).toBeUndefined()
})
test('大额实结只更新一次余额，购买后实录可独立提供五项；已知报价只覆盖原整笔', () => {
  const after = { ...panel, attack: '1', crit: '1', bonus: '1' }
  const buy = upgrade(1, { before: panel, after, costPowerRaw: '123' })
  const h = hist(
    [
      row(0, 1000, { observedPanel: panel, observedBalanceRaw: '1000' }),
      row(2, 1100, { observedPanel: panel }),
    ],
    [buy],
  )
  const f = planningFacts(h, base + 2 * hour)
  const purchase = compareAttributePlans(
    f,
    currentRoundRate(f.timeline),
    one,
    {},
    'receipt',
    'unknown',
  )
  expect(purchase).toMatchObject({
    kind: 'direct',
    budget: { quoteIds: [buy.id] },
    direct: { panel: after, spent: 123n, balance: 754n },
  })
  const huge = '9007199254740993123456789'
  const h2 = hist(
    [...h.observations, row(3, 1)],
    [buy, reset(3, { actualSettledPowerRaw: huge })],
  )
  expect(planningFacts(h2, base + 3 * hour).balance).toBe(BigInt(huge) + 877n)
})

test('最低末轮等级的离散结算覆盖门槛，末次买完仍保留超出整笔费用的余款', () => {
  const h = hist([
    row(0, 1000, { observedPanel: panel, observedBalanceRaw: '0' }),
    row(8, 1500),
  ])
  const run = result(h, base + 8 * hour)
  if (run.kind !== 'wait') throw Error()
  const candidate = run.early[0]
  expect(candidate.catchUpPayout).toBe(candidate.finalLevel! ** 3n)
  expect(candidate.catchUpPayout!).toBeGreaterThanOrEqual(candidate.finalRaw!)
  expect(candidate.catchUpPurchase).toMatchObject({
    panel: { attack: '1', crit: '1', bonus: '1' },
    balance: candidate.catchUpPayout! - candidate.finalRaw!,
  })
})
