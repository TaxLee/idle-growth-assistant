import { expect, test } from 'vitest'
import text from '../../fixtures/level_history_2026.txt?raw'
import { parseText } from './text'
import { attributes, blank, type Panel, type Observation } from './model'
import { DAY, HOUR, ZONE } from './time'
import { confirmedRealm, timeline } from './timeline'
import { planBudget, rounds, schedule, replay, type ScheduleInput } from './planner'

const at = Date.parse('2026-12-08T10:02:00+08:00')
const from = (hours: number, level: string, id = String(hours)): Observation => ({
  id,
  source: 'manual',
  sequence: 1,
  level,
  time: { timestamp: at + hours * HOUR, precision: 'second', timeZone: ZONE },
})
const line = (...observations: Observation[]) =>
  timeline({ ...blank(), observations }, observations.at(-1)!.time.timestamp)
const zero: Panel = Object.fromEntries(attributes.map((k) => [k, '0']))
const goal = (value: string) => ({ attack: value, bonus: value, crit: value })
const details: ScheduleInput = {
  panel: zero,
  targets: goal('1'),
  balance: '0',
  mode: 'target',
  zone: ZONE,
  days: 7,
}

test('独立预算与真实截点分开，未知余额不充当实录', async () => {
  const { rows } = await parseText(text, 'txt', ZONE)
  const snapshot = timeline({ ...blank(), observations: rows, events: [confirmedRealm()] }, at)
  expect(snapshot.points).toHaveLength(335)
  const budget = planBudget(snapshot, { panel: goal('16200'), targets: goal('19000') })
  expect(budget.cost).toBe(3911651528400000000000n)
  expect(budget.level).toBe(15756269n)
  expect(budget.at).toBe(at + 399697207)
  expect(budget.early[0]).toMatchObject({
    required: '1762515372095351000000',
    minimum: '12079371',
  })
  expect(budget.warnings.join('')).toContain('余额')
  const five = planBudget(snapshot, {
    panel: { ...goal('17000'), exp: '20500', other: '12190' },
    targets: { ...goal('18000'), exp: '23000', other: '14000' },
  })
  expect(five.cost).toBe(3621136008660000000000n)
  expect(five.level).toBe(15356125n)
  const regular = rounds(snapshot, {
    hours: 72,
    extend: true,
    schedule: 'auto',
    growth: 'auto',
    target: '14000000',
  })
  expect(regular.rows[0].at).toBe(at + 135714978)
  expect(
    rounds(snapshot, { hours: 24, schedule: 'fixed', firstHours: 36, growth: 'auto' }).retained,
  ).toBe(13621295n ** 3n)
  expect(regular.rows[0].level).toBe('14000000')
  expect(regular.rows.length).toBeGreaterThanOrEqual(3)
  expect(regular.retained).toBeGreaterThan(14000000n ** 3n)
  expect(regular.total! - regular.retained!).toBe(regular.difference)
})
test('精确立方跨轮，末尾 1 级不作已结算，整轮边界相差 1 毫秒', () => {
  const record = line(from(-24, '1'), from(0, '14000001'))
  const raw = 2744000588000042000001n
  const run = (ms: number) =>
    rounds(record, {
      hours: ms / HOUR,
      schedule: 'fixed',
      growth: 'current_rate',
      firstHours: 0,
      roundHours: 24,
      budgetRaw: String(2n * raw + 1n),
    })
  expect(run(DAY - 1).rows[1].level).toBe('14000000')
  const full = run(DAY)
  expect(full.total).toBe(raw * 2n)
  expect(full.shortfall).toBe(1n)
  expect(full.rows.at(-1)).toMatchObject({ phase: 'reset', power: 1n, at: at + DAY })
})
test('后续轮参考速率和回退均从最近一次已知面板变化起算', () => {
  const before = [
    { ...from(0, '1'), observedPanel: { exp: '100' } },
    { ...from(6, '1000000'), observedPanel: { exp: '100' } },
    from(12, '1200000'),
  ]
  const start = { ...from(18, '4000000'), observedPanel: { exp: '200' } }
  const plan = { schedule: 'fixed', hours: 24, firstHours: 0, roundHours: 48 } as const
  for (const input of [
    { ...plan, growth: 'auto' },
    {
      ...plan,
      growth: 'current_rate',
      current: { mode: 'MANUAL_SCENARIO', manualRateAaPerDay: 2 },
    },
  ] as const) {
    // Six hours supports the measured baseline. One hour needs its fallback.
    for (const h of [24, 19]) {
      const last = from(h, '4000100')
      const actual = rounds(line(...before, start, last), input)
      const expected = rounds(line(start, last), input)
      expect(actual.rows[1]).toEqual(expected.rows[1])
      expect(actual.carriedRate).toBe(expected.carriedRate)
      if (h === 24) {
        expect(actual.rows[1].evidence).toEqual(['18', '24'])
        expect(actual.carriedRate).toBeCloseTo(0.019200480004, 12)
      }
    }
  }
})

test('手动本轮与后续日增量独立，末端重置、停顿、残轮严格分开', () => {
  const record = line(from(0, '1'))
  const run = (hours: number) =>
    rounds(record, {
      hours,
      schedule: 'fixed',
      growth: 'manual',
      current: { mode: 'MANUAL_SCENARIO', manualRateAaPerDay: 2 },
      manualRateAaPerDay: 1,
      firstHours: 2,
      roundHours: 24,
      overheadHours: 2,
    })
  expect(run(2).rows.at(-1)?.phase).toBe('reset')
  expect(run(3).rows.at(-1)?.phase).toBe('pause')
  expect(run(54).resets).toBe(3)
  expect(run(64).rows.map((r) => [r.activeMs / HOUR, r.level])).toEqual([
    [2, '550321'],
    [24, '1000000'],
    [24, '1000000'],
    [8, '693361'],
  ])
  expect(() => run(10000)).toThrow(/100/)
})
test('日增量的小数原值跨日累计，末端才取整，缺值和坏输入不当作停滞', () => {
  const record = line(from(0, '1'))
  const projectRate = (manualRateAaPerDay?: number | string) =>
    rounds(record, {
      hours: 48,
      schedule: 'fixed',
      growth: 'manual',
      firstHours: 0,
      roundHours: 48,
      manualRateAaPerDay,
    }).rows[1]
  expect(projectRate('0.0000000000000000035').power).toBe(8n)
  expect(projectRate('0.0000000000000000034').power).toBe(1n)
  expect(projectRate(0).power).toBe(1n)
  for (const bad of [undefined, '', '1e2', '-1', Number.NaN, Infinity])
    expect(() => projectRate(bad)).toThrow('速率')
})
test('目标、预算、操作窗口与一次性付款', () => {
  const record = line(from(0, '1000000'))
  const now = planBudget(record, { ...details, balance: '9000000001' })
  expect(now).toMatchObject({ affordable: true, reached: false, at, gap: 0n })
  expect(schedule(record, { ...details, overheadMinutes: 15 }).best?.hitAt).toBe(at + HOUR / 4)
  const later = schedule(record, {
    ...details,
    window: { start: '23:02', end: '01:00' },
    balance: '9000000001',
  })
  expect(later.best).toMatchObject({ hitAt: at + 13 * HOUR, balance: '1' })
  expect(later.best?.steps[0].kind).toBe('purchase')
  const reached = schedule(record, { ...details, panel: goal('2') })
  expect(reached.best?.hitAt).toBe(at)
})

test('完整零价回执可直接购买，零余额不强制转生，首个窗口才执行', () => {
  const record = line(from(0, '1000000'))
  const after = { ...zero, ...goal('1') }
  const receipt = { id: 'free', before: zero, after, cost: 0n }
  const options: ScheduleInput = {
    ...details,
    cost: 'receipt',
    quotes: [receipt],
    overheadMinutes: 15,
  }
  expect(planBudget(record, options)).toMatchObject({
    cost: 0n,
    gap: 0n,
    reached: false,
    affordable: true,
    at,
  })
  const best = schedule(record, options).best
  expect(best).toMatchObject({
    offsets: [],
    hitAt: at,
    panel: after,
    balance: '0',
    steps: [
      {
        kind: 'purchase',
        spent: '0',
        balance: '0',
        at,
        end: at,
        panel: after,
        evidence: ['free'],
      },
    ],
  })
  expect(replay(record, options, [[]])[0].steps).toEqual(best!.steps)
  const later = schedule(record, {
    ...options,
    balance: '17',
    payout: 'unknown',
    window: { start: '23:02', end: '01:00' },
  })
  expect(later.best).toMatchObject({
    offsets: [],
    hitAt: at + 13 * HOUR,
    balance: '17',
    panel: after,
  })
  const charged = { ...receipt, id: 'charged', cost: 1n }
  const next = { id: 'later', before: after, after: { ...zero, ...goal('2') }, cost: 1n }
  for (const quotes of [[], [charged], [receipt, charged], [{ ...next, cost: 0n }]]) {
    const noQuote = { ...options, quotes }
    const direct = replay(record, noQuote, [[]])[0]
    expect(direct.hitAt).toBeUndefined()
    expect(direct.steps.some((s) => s.kind === 'purchase')).toBe(false)
    expect(direct.panel).toEqual(zero)
  }

  const partial = { ...options, targets: goal('2'), quotes: [receipt, next] }
  const [direct, delayed] = replay(record, { ...partial, fallbackRaw: '1' }, [[], [DAY]])
  expect(direct).toMatchObject({ panel: after, required: '1', balance: '0' })
  expect(direct.hitAt).toBeUndefined()
  expect(delayed.steps).toMatchObject([
    { kind: 'purchase', at, spent: '0', evidence: ['free'] },
    { kind: 'reset', at: at + DAY, spent: '1', panel: next.after, evidence: ['later'] },
  ])
  expect(delayed.hitAt).toBe(at + DAY + HOUR / 4)
  const deadline = schedule(record, { ...options, mode: 'deadline', payout: 'unknown' })
  expect(deadline.best).toMatchObject({ offsets: [], score: '1', panel: after })
})
test('搜索可复演，期限短时穷举，90 天有界，自定偏移按天累加', () => {
  const record = line(from(-24, '1'), from(0, '1000000'))
  const options: ScheduleInput = {
    ...details,
    mode: 'deadline',
    fallbackRaw: '100000000000000',
  }
  const scan = schedule(record, options)
  expect(scan).toMatchObject({ evaluated: 256, exhaustive: true, scored: 256 })
  expect(replay(record, options, [scan.best!.offsets])[0].panel).toEqual(scan.best!.panel)
  const long = schedule(record, {
    ...options,
    days: 90,
    intervals: '3+5+6',
    overheadMinutes: 15,
    window: { start: '08:00', end: '22:00' },
  })
  expect(long.evaluated).toBeLessThanOrEqual(768)
  expect(long.exhaustive).toBe(false)
  expect(long.alternatives.find((c) => c.title === '自定日程')?.offsets).toEqual([
    3 * DAY,
    8 * DAY,
    14 * DAY,
  ])
})
test('有序重置要求正成长时间，超出操作范围和负时间不允许', () => {
  const record = line(from(0, '100'))
  for (const offsets of [[-1], [0, 0], [0, HOUR], [DAY * 7]])
    expect(() => replay(record, { ...details, overheadMinutes: 60 }, [offsets])).toThrow()
})
test('不同玩家不能共同生成日程，预算不虚补原值和未确认结算', () => {
  const mixed = line({ ...from(-3, '7'), playerId: '01' }, { ...from(0, '8'), playerId: '1' })
  expect(() => schedule(mixed, details)).toThrow(/玩家/)
  const record = line(from(0, '8'))
  expect(() => planBudget(record, { ...details, panel: {} })).toThrow()
  const unknown = planBudget(record, { ...details, payout: 'unknown' })
  expect(unknown.gap).toBe(9000000000n)
  expect(unknown.level).toBeUndefined()
  expect(unknown.at).toBeUndefined()
})

test('同样的实测截点：日程可冻结、可按原输入重放，组合情景可改变排序', async () => {
  const { freezePlan, validatePlan, validatePlanSource } = await import('./planEvidence')
  const journal = blank()
  journal.observations = [
    from(-24, '1'),
    { ...from(0, '1000000'), observedPanel: zero, observedBalanceRaw: '0' },
  ]
  const record = timeline(journal, at)
  const first = schedule(record, details)
  expect(first.best?.offsets).toEqual([0])
  const snapshot = structuredClone(first)
  const frozen = freezePlan(journal, '1', at, details, snapshot, snapshot.best!, at + 500)
  expect(() => validatePlan(frozen)).not.toThrow()
  expect(() => validatePlanSource(frozen, journal)).not.toThrow()
  const compare = replay(record, details, [first.best!.offsets], {
    growth: 1,
    payout: 1,
    cost: 1,
  })
  expect(compare[0].steps).toEqual(first.best!.steps)
  expect(replay(record, details, [[0]], { payout: 0 })[0].hitAt).toBeUndefined()
  expect(first).toEqual(snapshot)
  expect(journal.entries).toEqual([])
  expect(journal.events).toEqual([])
})

test('同面板的七天末端按神力中位数，越界不外推，不把已知零增长与缺资料混用', () => {
  const data = blank()
  data.observations = [
    [0, 1],
    [7, 60],
    [8, 1],
    [15, 90],
    [16, 1],
    [17, 8],
  ].map(([d, n]) => ({
    ...from(24 * d, String(n)),
    observedRealm: '遗忘 IV',
    observedPanel: zero,
  }))
  const record = timeline(data, at + 17 * DAY)
  const options = { ...details, mode: 'deadline' as const, days: 90, carry: false }
  const [basic, late] = replay(record, options, [
    [0, 7 * DAY],
    [0, 90 * DAY],
  ])
  expect(basic.steps[1]).toMatchObject({ level: '77', power: String(77 ** 3) })
  expect(basic.steps.at(-1)?.level).toBeUndefined()
  expect(basic.issue).toBeUndefined()
  expect(late.issue).toBeDefined()
  expect(late.minimum).toBe('2081')
  const stationary = replay(record, { ...options, fallbackRaw: '0' }, [[0, 90 * DAY]])[0]
  // A zero rate beyond observed support preserves the last covered level.
  expect(stationary.steps.at(-1)).toMatchObject({ level: '77', payout: String(77 ** 3) })
  expect(stationary.issue).toBeUndefined()
})

test('每笔付款在极大整数仍守恒，最后一步不可把未知增速当成交款', () => {
  const level = 900719925474099312345n
  const record = line(from(0, String(level)))
  const options = { ...details, mode: 'deadline' as const }
  const [early, late] = replay(record, options, [[0], [DAY]])
  const first = early.steps[0]
  expect(first.payout).toBe(String(level ** 3n))
  expect(BigInt(first.spent) + BigInt(first.balance)).toBe(level ** 3n)
  expect(late.issue).toBeDefined()
  expect(late.steps[0].payout).toBeUndefined()
  expect(late.steps[0].level).toBeUndefined()
})

test('按实测阶段分开：同轮下降后或环境变更，预算可读但时间不可借用旧速率', () => {
  const journal = blank()
  journal.observations = [from(-10, '110'), from(0, '100')]
  journal.events = [
    {
      id: 'new',
      source: 'manual',
      sequence: 1,
      type: 'realm_change',
      realmName: '升级',
      time: from(1, '1').time,
    },
  ]
  const changed = timeline(journal, at + 2 * HOUR)
  expect(planBudget(changed, details)).toMatchObject({ level: 2081n, early: [] })
  expect(planBudget(changed, details).at).toBeUndefined()
  expect(() => schedule(changed, details)).toThrow(/环境/)
  expect(() => rounds(changed, { hours: 72, schedule: 'auto', growth: 'auto' })).toThrow(/环境/)
})
test('自动跟随旧档可比轮长，公开历史不使用后续点位', async () => {
  const { rows } = await parseText(text, 'txt', ZONE)
  const issueAt = Date.parse('2026-11-23T00:53:00+08:00')
  const first = timeline(
    { ...blank(), observations: rows, events: [confirmedRealm()] },
    issueAt,
  )
  const input = { hours: 480, schedule: 'historical' as const, growth: 'historical' as const }
  const projected = rounds(first, input)
  expect(projected.resets).toBeGreaterThan(1)
  expect(projected.rows.at(-1)?.evidence.length).toBeGreaterThanOrEqual(2)
  const trimmed = timeline(
    {
      ...blank(),
      observations: rows.filter((o) => o.time.timestamp <= issueAt),
      events: [confirmedRealm()],
    },
    issueAt,
  )
  expect(rounds(trimmed, input)).toEqual(projected)
  const plain = timeline({ ...blank(), observations: rows }, issueAt)
  expect(() => rounds(plain, input)).toThrow(/尚无已记录的环境/)
})

test('旧档转生后同刻确认面板，同龄条件和结算门槛可逐笔核算', async () => {
  const { ledger } = await import('./ledger')
  const journal = blank()
  for (const t of [0, 10, 20, 30, 40]) {
    for (const [hours, level] of t === 40
      ? [
          [0, 1],
          [1, 1000],
          [9, 1500],
        ]
      : [
          [0, 1],
          [3, 1400],
          [7, 1800],
        ]) {
      journal.observations.push({ ...from(t + hours, String(level)), observedRealm: '遗忘 IV' })
    }
    journal.events.push({
      id: 'u' + t,
      source: 'manual',
      sequence: 4,
      type: 'upgrade',
      upgradeName: '确认面板',
      time: from(t, '1').time,
      after: t === 0 ? { ...zero, ...goal('1') } : t === 30 ? { ...zero, exp: '1' } : zero,
    })
  }
  const record = timeline(journal, at + 49 * HOUR)
  const readings = ledger(journal, record.asOf)
  const input = {
    ...details,
    panels: Object.fromEntries(readings.panels),
    opening: Object.fromEntries(readings.opening),
  }
  const plan = planBudget(record, input)
  expect(plan.early[0].required).toBe('5625000000')
  const check = plan.early.find((c) => c.reference === '1800')
  expect(check?.ageMs).toBe(7 * HOUR)
  expect(check?.catchUp?.panel).toEqual({ ...zero, ...goal('1') })
  expect(BigInt(check!.catchUp!.balance)).toBe(
    BigInt(check!.catchUp!.payout!) - BigInt(check!.required!),
  )
})

test('366 天内带窗口的大额候选有界，完整路径逐次收支守恒且不提前命中', () => {
  const record = line(from(-24, '1'), from(0, '1000000'))
  const input: ScheduleInput = {
    ...details,
    mode: 'deadline',
    days: 366,
    overheadMinutes: 15,
    window: { start: '08:00', end: '22:00' },
    fallbackRaw: '1000000000000000000',
    targets: { ...goal('1'), exp: '23000.01', other: '14000' },
  }
  const report = schedule(record, input)
  expect(report.exhaustive).toBe(false)
  expect(report.evaluated).toBeLessThanOrEqual(768)
  expect(report.scored).toEqual(report.evaluated)
  for (const candidate of [report.best!, ...report.alternatives]) {
    let held = 0n
    for (const step of candidate.steps) {
      if (step.kind === 'reset') {
        expect(step.end - step.at).toBe(15 * 60000)
        expect(step.end).toBeLessThanOrEqual(report.deadline)
        held += BigInt(step.payout!)
      }
      held -= BigInt(step.spent)
      expect(held).toBe(BigInt(step.balance))
      expect(held).toBeGreaterThanOrEqual(0n)
    }
    expect(candidate.balance).toBe(String(held))
  }
})
