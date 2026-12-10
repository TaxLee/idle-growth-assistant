import { expect, test } from 'vitest'
import { cubePayout, payoutLevel, type Goals } from '../domain/attributeBudget'
import { dayMs as D, hourMs } from './rates'
import {
  equalGoals,
  floorStat,
  simulateSchedule,
  type Objective,
  type ScheduleModel,
} from './schedule'
import { scheduleEconomy } from './scheduleEconomy'
import { searchSchedules, type SearchOptions } from './scheduleSearch'
import { operationWindows } from './scheduleWindows'

const panel = (v: bigint) => ({
  attack: String(v),
  crit: String(v),
  bonus: String(v),
  exp: '0',
  other: '0',
})
const anchor = Date.parse('2026-12-01T10:00:00+08:00')
function model(
  boost = 0n,
  objective: Objective = { kind: 'deadline' },
): ScheduleModel {
  return {
    anchor,
    age: 2 * D,
    level: 8n,
    panel: panel(0n),
    balance: 0n,
    context: '合成环境',
    horizon: 7 * D,
    overhead: 0,
    windows: [{ start: 0, end: 7 * D }],
    objective,
    grow(q) {
      const age = BigInt(q.elapsed) / BigInt(D),
        stat = floorStat(q.panel)
      return {
        level: q.observed
          ? 8n + age
          : 1n + age * (1n + boost * (stat > 8n ? 8n : stat)),
        basis: '合成速率',
        ids: [],
      }
    },
    settle: (_, l) => ({ raw: l ** 3n, basis: '立方情景', ids: [] }),
    buy: (p, f) => ({
      panel: panel(floorStat(p) + f / 300n),
      spent: f - (f % 300n),
      balance: f % 300n,
      ids: [],
    }),
    threshold: () => ({ label: '合成成本' }),
  }
}
const grid = Array.from({ length: 8 }, (_, i) => i * D)
function finish(
  m: ScheduleModel,
  opts: SearchOptions = {},
  cancelled = () => false,
) {
  const it = searchSchedules(m, opts, cancelled)
  for (;;) {
    const v = it.next()
    if (v.done) return v.value
  }
}
test('RP-04 14、7+7、3+5+6 完整账目与追平门槛', () => {
  const m = model()
  Object.assign(m, { horizon: 14 * D, windows: [{ start: 0, end: 14 * D }] })
  m.buy = (p, f) => ({
    panel: panel(floorStat(p) + f / 100n),
    spent: f - (f % 100n),
    balance: f % 100n,
    ids: [],
  })
  m.grow = (q) => ({
    level: new Map([
      [14, 10n],
      [7, 8n],
      [3, 6n],
      [5, 7n],
      [6, 8n],
    ]).get(q.elapsed / D),
    basis: '给定等级',
    ids: [],
  })
  const paths = [[14], [7, 14], [3, 8, 14]].map((ts) =>
    simulateSchedule(
      m,
      ts.map((t) => t * D),
    ),
  )
  expect(paths.map((p) => [p.status, floorStat(p.panel), p.balance])).toEqual([
    ['complete', 10n, 0n],
    ['complete', 10n, 24n],
    ['complete', 10n, 71n],
  ])
  expect(
    paths.map((p) =>
      p.rows.map((r) => [
        r.settlement?.raw,
        r.purchase?.spent,
        r.purchase?.balance,
      ]),
    ),
  ).toEqual([
    [[1000n, 1000n, 0n]],
    [
      [512n, 500n, 12n],
      [512n, 500n, 24n],
    ],
    [
      [216n, 200n, 16n],
      [343n, 300n, 59n],
      [512n, 500n, 71n],
    ],
  ])
  const gates = paths.slice(1).map((p) => {
    const row = p.rows.at(-1)!
    return (10n - floorStat(row.before)) * 100n - row.opening
  })
  expect(gates).toEqual([488n, 441n])
  expect(gates.map((v) => payoutLevel(v, cubePayout))).toEqual([8n, 8n])
  expect(paths[2].rows.map((r) => [r.start, r.end, r.age])).toEqual([
    [anchor, anchor + 3 * D, 5 * D],
    [anchor + 3 * D, anchor + 8 * D, 5 * D],
    [anchor + 8 * D, anchor + 14 * D, 6 * D],
  ])
})
test('同刻重置、操作截止、残轮潜力、跨午夜时段和实际购买时刻', () => {
  const m = model(0n, { kind: 'target', goals: equalGoals(1n) })
  m.overhead = hourMs
  expect(simulateSchedule(m, [0], 'firstHit')).toMatchObject({
    reachedAt: anchor + hourMs,
    rows: [{ growth: { level: 8n }, purchaseAt: anchor + hourMs }],
  })
  for (const times of [[0, 0], [0, hourMs - 1], [7 * D], [-1]])
    expect(simulateSchedule(m, times).status).toBe('illegal')
  m.objective = { kind: 'deadline' }
  const p = simulateSchedule(m, [0, D])
  expect(p.rows[1]).toMatchObject({
    startLevel: 1n,
    age: D,
    growthMs: D - hourMs,
  })
  expect(p.rows[2]).toMatchObject({ residual: true, growthMs: 6 * D - hourMs })
  expect(p.rows[2].settlement).toBeUndefined()
  expect(p.balance).toBe(213n)
  expect(simulateSchedule(m, [7 * D - hourMs]).rows).toHaveLength(1)
  const windows = operationWindows(anchor, 2 * D, 'Asia/Shanghai', [
    '23:15',
    '01:30',
  ])
  expect(windows[0]).toEqual({ start: 13.25 * hourMs, end: 15.5 * hourMs })
  m.windows = windows
  expect(simulateSchedule(m, [windows[0].end - hourMs]).status).toBe('complete')
  expect(simulateSchedule(m, [windows[0].end - hourMs + 1]).status).toBe(
    'illegal',
  )
})
test('RP-05 现款在首个可操作时刻买齐、零用时、余款与已达标', () => {
  const m = model(2n, {
    kind: 'target',
    goals: { attack: 1n, crit: 2n, bonus: 2n },
  })
  m.balance = 601n
  m.windows = [{ start: D, end: 7 * D }]
  const direct = simulateSchedule(m, [])
  expect(direct).toMatchObject({
    reachedAt: anchor + D,
    initialPurchase: { at: anchor + D, spent: 600n, balance: 1n },
  })
  m.windows = [{ start: 0, end: 7 * D }]
  expect(simulateSchedule(m, [0]).reachedAt).toBe(anchor)
  m.panel = panel(2n)
  m.windows = []
  expect(simulateSchedule(m, []).reachedAt).toBe(anchor)
})
test('轮中用现款加点后切换增长依据，不回用购买前的自动速率', () => {
  const m = model()
  m.balance = 301n
  m.windows = [{ start: D, end: 7 * D }]
  const calls: Parameters<ScheduleModel['grow']>[0][] = []
  m.grow = (q) => {
    calls.push(q)
    return { level: q.startLevel + 2n, basis: '合成', ids: [] }
  }
  const p = simulateSchedule(m, [3 * D])
  expect(p.initialPurchase).toMatchObject({
    at: anchor + D,
    balance: 1n,
    panel: panel(1n),
    beforeGrowth: { level: 10n },
  })
  expect(calls[1]).toMatchObject({
    startLevel: 10n,
    panel: panel(1n),
    age: 3 * D,
    observed: false,
    fromReset: false,
    elapsed: 2 * D,
  })
  expect(calls[2]).toMatchObject({
    startLevel: 1n,
    panel: p.panel,
    fromReset: true,
  })
})
test('支持的整笔报价依次购买，余额和来源精确，冲突或非法跳点不计', () => {
  const p = panel(0n),
    q = panel(1n),
    r = panel(2n)
  const quotes = [
    { id: 'a', before: p, after: q, cost: 200n },
    { id: 'b', before: q, after: r, cost: 400n },
  ]
  const econ = scheduleEconomy(
    { kind: 'target', goals: equalGoals(2n) },
    {},
    { kind: 'receipt', quotes },
    () => cubePayout,
  )
  expect(econ.threshold(p, 1n, equalGoals(2n))).toMatchObject({
    raw: 599n,
    level: 9n,
  })
  expect(econ.buy(p, 599n)).toMatchObject({
    panel: q,
    balance: 399n,
    spent: 200n,
  })
  expect(econ.buy(p, 600n)).toMatchObject({
    panel: r,
    balance: 0n,
    ids: ['a', 'b'],
    trades: [
      { cost: 200n, balance: 400n },
      { cost: 400n, balance: 0n },
    ],
  })
  quotes.push({ ...quotes[0], id: 'conflict', cost: 0n })
  expect(econ.buy(p, 600n)).toBeUndefined()
  const skip = {
    id: 'unpaid',
    before: p,
    after: { ...q, bonus: '0' },
    cost: 0n,
  }
  const scoped = scheduleEconomy(
    { kind: 'deadline' },
    {},
    { kind: 'receipt', quotes: [skip] },
    () => cubePayout,
  )
  expect(scoped.buy(p, 10n)).toMatchObject({
    panel: p,
    spent: 0n,
    warning: expect.any(String),
  })
  expect(scoped.threshold(p, 10n).raw).toBeUndefined()
})
test('大数立方边界通过模拟器，同款现金与余额相差一个原始单位', () => {
  const m = model()
  m.level = 900719925474099312345n
  const cube = m.level ** 3n
  for (const delta of [-1n, 0n, 1n]) {
    const cost = cube + delta
    m.buy = (p, f) => ({
      panel: f >= cost ? panel(1n) : p,
      balance: f >= cost ? f - cost : f,
      spent: f >= cost ? cost : 0n,
      ids: [],
    })
    const p = simulateSchedule(m, [0])
    expect(p.rows[0].settlement?.raw).toBe(cube)
    expect(p.balance).toBe(delta > 0n ? cube : -delta)
    expect(payoutLevel(cost, cubePayout)).toBe(
      m.level + (delta === 1n ? 1n : 0n),
    )
  }
})
// Independent bitmask enumeration and separate accounting oracle. Scoring
// never calls the supplied schedule simulator or the production searcher.
function truth(boost: number, goals?: Goals) {
  let score = -Infinity,
    ties = 0
  for (let mask = 0; mask < 256; mask++) {
    let stat = 0,
      cash = 0,
      last: number | undefined,
      hit: number | undefined
    for (let t = 0; t <= 7; t++)
      if (mask & (1 << t)) {
        const level =
          last === undefined
            ? 8 + t
            : 1 + (t - last) * (1 + boost * Math.min(8, stat))
        cash += level ** 3
        stat += Math.floor(cash / 300)
        cash %= 300
        last = t
        if (goals && stat >= Number(goals.attack) && hit === undefined) hit = t
      }
    if (goals && hit === undefined) continue
    const value = goals ? -hit! : stat
    if (value > score) {
      score = value
      ties = 0
    }
    if (value === score) ties++
  }
  return { score, ties }
}
test('RP-08 256 个日程与独立穷举一致，强化后成长改变两种目标的赢家', () => {
  for (const boost of [0, 2])
    for (const target of [false, true]) {
      const goals = equalGoals(30n)
      const m = model(
        BigInt(boost),
        target ? { kind: 'target', goals } : { kind: 'deadline' },
      )
      const out = finish(m, { grid })
      const expected = truth(boost, target ? goals : undefined)
      expect(out).toMatchObject({
        evaluated: 256,
        feasible: 256,
        exhaustive: true,
        ties: expected.ties,
      })
      const actual = out.best
        ? target
          ? -(out.best.reachedAt! - anchor) / D
          : Number(floorStat(out.best.panel))
        : -Infinity
      expect(actual).toBe(expected.score)
      if (!target && !boost) expect(out.best?.offsets).toEqual([7 * D])
      if (!target && boost) expect(actual).toBe(503)
      if (target && boost) expect(actual).toBe(-5)
      if (target && !boost) expect(out.best).toBeUndefined()
    }
})
test('90 天有界、主动取消和保留网格外可行解；未知收益区别于零收益', () => {
  const m = model(2n)
  m.horizon = 90 * D
  m.windows = [{ start: 0, end: m.horizon }]
  const seed = finish(m, { maxPlans: 16 })
  expect(seed.evaluated).toBeLessThanOrEqual(16)
  expect(seed.exhaustive).toBe(false)
  const refined = finish(m, {
    grid: [0, D, m.horizon],
    incumbent: seed.best!.offsets,
  })
  expect(floorStat(refined.best!.panel)).toBeGreaterThanOrEqual(
    floorStat(seed.best!.panel),
  )
  let count = 0
  const stopped = finish(m, {}, () => ++count > 8)
  expect(stopped.cancelled).toBe(true)
  expect(stopped.best).toBeDefined()
  m.grow = () => ({ basis: '缺实测', ids: [] })
  expect(simulateSchedule(m, [D])).toMatchObject({
    status: 'unsupported',
    rows: [
      expect.objectContaining({
        opening: 0n,
        growth: { basis: '缺实测', ids: [] },
      }),
    ],
  })
  m.settle = () => ({ raw: 0n, basis: '已知零', ids: [] })
  expect(simulateSchedule(m, [0])).toMatchObject({
    status: 'complete',
    rows: [
      expect.objectContaining({
        settlement: { raw: 0n, basis: '已知零', ids: [] },
      }),
      expect.objectContaining({ residual: true }),
    ],
  })
})
test('给定日程可完整回放至截止，并保留途中首次购齐时间', () => {
  const m = model(0n, { kind: 'target', goals: equalGoals(1n) })
  m.overhead = hourMs
  const replay = simulateSchedule(m, [0, D, 3 * D])
  expect(replay.rows.map((r) => r.end)).toEqual(
    [0, D, 3 * D, 7 * D].map((t) => anchor + t),
  )
  expect(replay.reachedAt).toBe(anchor + hourMs)
  expect(replay.rows.at(-1)?.residual).toBe(true)
})
