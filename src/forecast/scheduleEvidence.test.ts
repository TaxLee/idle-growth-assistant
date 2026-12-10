import { expect, test } from 'vitest'
import { type Observation, type HistoryEvent } from '../domain/history'
import { planningFacts } from './planningFacts'
import { sameAgeCurves } from './scheduleEvidence'
import { prepareSchedule } from './scheduleModel'
import { simulateSchedule } from './schedule'
import { dayMs as D } from './rates'

const panel = { attack: '1', crit: '1', bonus: '1', exp: '1', other: '1' }
const time = (d: number) => ({
  timestamp: Date.UTC(2026, 7, 1) + d * D,
  precision: 'second' as const,
  timeZone: 'Asia/Shanghai',
})
const row = (
  d: number,
  level: number,
  more: Partial<Observation> = {},
): Observation => ({
  id: 'r' + d,
  level: String(level),
  source: 'manual',
  sequence: 1,
  time: time(d),
  ...more,
})
test('RP-07 两轮同龄插值、异境、日期变境、截点和新面板外推', () => {
  const observations = [
    row(0, 1, { observedRealm: '遗忘 III', observedPanel: panel }),
    row(7, 80000),
    row(10, 1, { observedRealm: '遗忘 IV', observedPanel: panel }),
    row(14, 5000),
    row(17, 9000),
    row(20, 1, { observedPanel: panel }),
    row(22, 3000),
    row(27, 7000),
    row(30, 1, { observedPanel: panel, observedBalanceRaw: '0' }),
    row(31, 2400),
  ]
  const events: HistoryEvent[] = [
    {
      id: 'break',
      type: 'realm_change',
      realmName: '遗忘 V',
      source: 'manual',
      sequence: 3,
      time: {
        precision: 'date',
        date: '2026-09-03',
        timeZone: 'Asia/Shanghai',
      },
    },
  ]
  const history = { observations, events, balances: [], deletions: [] }
  const facts = planningFacts(history, time(31).timestamp)
  const empirical = sameAgeCurves(facts)
  const at = empirical(panel, 7 * D)
  expect(at.basis).toContain('2 个独立轮')
  expect(at.raw).toBe((9000n ** 3n + 7000n ** 3n) / 2n)
  expect(at.ids).not.toContain('r7')
  expect(empirical(panel, 6 * D).level).toBeLessThan(at.level!)
  expect(empirical(panel, 30 * D).level).toBeUndefined()
  expect(empirical(panel, 90 * D).level).toBeUndefined()
  expect(empirical(panel, 90 * D).warning).toContain('7.00 天')
  expect(empirical({ ...panel, attack: '2' }, D).level).toBeUndefined()
  const cutoff = planningFacts(history, time(25).timestamp)
  expect(sameAgeCurves(cutoff)(panel, 7 * D).level).toBeUndefined()
  const opts = {
    objective: { kind: 'deadline' as const },
    horizon: 90 * D,
    overhead: 0,
    priority: {},
    zone: 'Asia/Shanghai',
    cost: 'workbook' as const,
    payout: 'cube' as const,
  }
  const m = prepareSchedule(facts, opts)
  const replay = simulateSchedule(m, [0, 7 * D, 90 * D])
  expect(replay.rows[1].growth.basis).toContain('2 个独立轮')
  expect(replay.status).toBe('unsupported')
  const alternative = prepareSchedule(facts, { ...opts, fallbackRawPerDay: 0n })
  expect(
    simulateSchedule(alternative, [0, 7 * D, 90 * D]).rows[2].growth,
  ).toMatchObject({ level: 1n, basis: expect.stringContaining('自填') })
  const changed = planningFacts(
    history,
    Date.parse('2026-09-03T12:00:00+08:00'),
  )
  expect(() => prepareSchedule(changed, opts)).toThrow(/环境/)
  expect(sameAgeCurves(changed)(panel, D).level).toBeUndefined()
})
test('轮中购买的后续实测只支持其已确认区间，不把购买前整轮归给新面板', () => {
  const after = { ...panel, attack: '2' }
  const obs = [0, 10, 20].flatMap((d) => [
    row(d, 1, { observedRealm: '遗忘 IV', observedPanel: panel }),
    row(d + 1, 100),
    row(d + 2, 200),
    row(d + 4, 400),
  ])
  const history = {
    observations: obs,
    balances: [],
    deletions: [],
    events: [0, 10].map((d): HistoryEvent => ({
      id: 'purchase' + d,
      type: 'upgrade',
      upgradeName: '加攻击',
      costPowerRaw: '120',
      time: time(d + 1.5),
      source: 'manual',
      sequence: 2,
      before: panel,
      after,
    })),
  }
  const growth = sameAgeCurves(planningFacts(history, time(24).timestamp))
  expect(growth(after, 4 * D).level).toBeUndefined()
  expect(growth(after, 4 * D, 2 * D).raw).toBe(400n ** 3n - 200n ** 3n)
  expect(growth(after, 4 * D, 2 * D).ids).toContain('purchase10')
  expect(growth(after, 4 * D, D).raw).toBeUndefined()
})
test('精确大整数实测仍能立即结算，超出自动预测范围时弃答', () => {
  const level = 900719925474099312345n
  const facts = planningFacts(
    {
      observations: [
        {
          ...row(0, 1),
          level: String(level),
          observedPanel: panel,
          observedBalanceRaw: '0',
        },
      ],
      events: [],
      balances: [],
      deletions: [],
    },
    time(0).timestamp,
  )
  const m = prepareSchedule(facts, {
    objective: { kind: 'deadline' },
    horizon: D,
    overhead: 0,
    priority: {},
    zone: 'Asia/Shanghai',
    cost: 'workbook',
    payout: 'cube',
  })
  expect(simulateSchedule(m, [0]).rows[0].settlement?.raw).toBe(level ** 3n)
  expect(simulateSchedule(m, [D]).status).toBe('unsupported')
})
test('缺余额时按新增神力推演并保留真实余额未知，情景不能冻结成实录', async () => {
  const { runSchedule } = await import('./scheduleRun')
  const run = runSchedule(
    {
      history: {
        observations: [
          row(0, 8, {
            observedPanel: { ...panel, attack: '0', crit: '0', bonus: '0' },
          }),
        ],
        events: [],
        balances: [],
        deletions: [],
      },
      zone: 'Asia/Shanghai',
      asOf: time(0).timestamp,
      slot: '1',
      revision: 1,
      values: { 'plan.common': '1' },
      form: {
        days: '7',
        mode: 'target',
        overhead: '0',
        limited: false,
        open: '08:00',
        close: '22:00',
        fallback: '',
        custom: '',
      },
    },
    () => false,
  )
  let r = run.next()
  while (!r.done) r = run.next()
  expect(r.value).toMatchObject({
    threshold: { raw: 9000000000n },
    scenarioNote: expect.stringContaining('只计新增神力'),
    observedCube: 512n,
    balance: undefined,
    capability: 'projection',
  })
  expect(r.value.error).toBeUndefined()
  expect(r.value.drafts).toBeUndefined()
})
