import { test, expect } from 'vitest'
import { DAY, HOUR } from '../time'
import type { Panel } from '../model'
import { floorScore } from './economy'
import { simulate, type Program } from './run'
import { search } from './search'

const points = (n: bigint): Panel => ({
  exp: '0',
  other: '0',
  bonus: String(n),
  attack: String(n),
  crit: String(n),
})
const start = Date.parse('2026-12-02T09:27:00+08:00')
function program(boost: bigint, goal?: bigint, days = 7, cost = 300n): Program {
  return {
    origin: start,
    horizon: days * DAY,
    spans: [{ start: 0, end: days * DAY }],
    overhead: 0,
    level: 8n,
    panel: points(0n),
    balance: 0n,
    mode: goal === undefined ? 'deadline' : 'target',
    reached: (p) => goal !== undefined && floorScore(p)! >= goal,
    need: () => ({}),
    grow: ({ ms, panel, observed }) => {
      const age = BigInt(Math.floor(ms / DAY))
      const low = floorScore(panel)!
      return {
        level: observed ? 8n + age : 1n + age * (1n + boost * (low > 8n ? 8n : low)),
        basis: '给定速率',
        evidence: [],
      }
    },
    payout: (_, level) => ({ raw: level ** 3n, evidence: [] }),
    buy: (p, cash) => ({
      panel: points(floorScore(p)! + cash / cost),
      balance: cash % cost,
      spent: cash - (cash % cost),
      evidence: [],
    }),
  }
}
test('14 天三条路径，累计结算、购买金额与门槛完全一致', () => {
  const rules = program(0n, undefined, 14, 100n)
  const specified: Record<number, bigint> = { 14: 10n, 7: 8n, 3: 6n, 5: 7n, 6: 8n }
  rules.grow = ({ ms }) => ({ basis: '给定等级', evidence: [], level: specified[ms / DAY] })
  const scenarios = [[14], [7, 14], [3, 8, 14]].map((steps) =>
    simulate(
      rules,
      steps.map((i) => i * DAY),
    ),
  )
  expect(scenarios.map((s) => s.score)).toEqual(['10', '10', '10'])
  expect(scenarios.map((s) => s.balance)).toEqual(['0', '24', '71'])
  const required = scenarios.slice(1).map((s) => {
    const penultimate = s.steps.at(-2)!
    return (10n - floorScore(penultimate.panel)!) * 100n - BigInt(penultimate.balance)
  })
  expect(required).toEqual([488n, 441n])
  expect(scenarios[2].steps.map((r) => r.spent)).toEqual(['200', '300', '500'])
})
test('期初购买改变起点，停顿不产生神力，期限残轮不结算', () => {
  const rules = program(0n)
  rules.spans = [{ start: DAY, end: rules.horizon }]
  rules.balance = 310n
  rules.overhead = HOUR
  const seen: number[] = []
  rules.grow = ({ level, ms }) => {
    seen.push(ms)
    return { level: level + 2n, basis: '给定等级', evidence: [] }
  }
  const out = simulate(rules, [3 * DAY])
  expect(seen).toEqual([DAY, 2 * DAY, 4 * DAY - HOUR])
  expect(out.steps).toMatchObject([
    { kind: 'purchase', at: start + DAY, spent: '300', balance: '10' },
    {
      kind: 'reset',
      at: start + 3 * DAY,
      end: start + 3 * DAY + HOUR,
      level: '12',
      payout: '1728',
    },
    { kind: 'tail', activeMs: 4 * DAY - HOUR, level: '3', power: '27', balance: '238' },
  ])
  expect(out.steps.at(-1)?.payout).toBeUndefined()
  expect(out.balance).toBe('238')
})

// Independent accounting uses recursive take/skip, no planner helpers.
function exhaustive(bonus: number, goal?: number) {
  const marks: number[] = []
  function next(day: number, last: number | undefined, total: number, hit?: number) {
    if (hit !== undefined) {
      marks.push(-hit)
      return
    }
    if (day > 7) {
      if (!goal || hit !== undefined) marks.push(goal ? -hit! : Math.floor(total / 300))
      return
    }
    next(day + 1, last, total, hit)
    const level =
      last === undefined
        ? 8 + day
        : 1 + (day - last) * (1 + bonus * Math.min(8, Math.floor(total / 300)))
    const funds = total + level ** 3
    next(day + 1, day, funds, hit ?? (goal && funds >= goal * 300 ? day : undefined))
  }
  next(0, undefined, 0)
  const top = Math.max(...marks)
  const runnerUp = Math.max(...marks.filter((n) => n < top))
  return { top, ties: marks.filter((m) => m === top).length, runnerUp }
}
test('7 天两种增长假设，两种目标与独立递归穷举分数、并列数相等', () => {
  for (const bonus of [0, 2])
    for (const target of [false, true]) {
      const truth = exhaustive(bonus, target ? 30 : undefined)
      const actual = search(program(BigInt(bonus), target ? 30n : undefined))
      expect(actual).toMatchObject({ evaluated: 256, ties: truth.ties, exhaustive: true })
      const best = actual.best
      expect(
        best ? (target ? -(best.hitAt! - start) / DAY : Number(best.score)) : -Infinity,
      ).toBe(truth.top)
      const gap = Number.isFinite(truth.runnerUp)
        ? BigInt((truth.top - truth.runnerUp) * (target ? DAY : 1))
        : undefined
      expect(actual.runnerUpGap).toBe(gap?.toString())
    }
})
test('半天自定期限支持首尾之间的候选，不能只比较立即转生与截止转生', () => {
  const half = search(program(0n, undefined, 0.5))
  expect(half.offsets.some(([offset]) => offset > 0 && offset < DAY / 2)).toBe(true)
  expect(half.exhaustive).toBe(true)
})
test('缺成长证据时可显示门槛，明确零结算保持为零', () => {
  const rules = program(0n)
  rules.grow = () => ({ basis: '缺少记录', evidence: [] })
  rules.need = () => ({ required: '110', minimum: '5' })
  rules.payout = () => ({ raw: 0n, evidence: [] })
  expect(simulate(rules, [DAY])).toMatchObject({
    issue: '缺少记录',
    required: '110',
    minimum: '5',
  })
  const valid = simulate(rules, [0])
  expect(valid.issue).toBeUndefined()
  expect(valid.steps[0].payout).toBe('0')
  expect(valid.steps.at(-1)?.level).toBeUndefined()
})

test('可取消并保留阶段结果，细化时纳入已有可行解', () => {
  const plan = program(2n, undefined, 90)
  const partial = search(plan, { limit: 16 })
  expect(partial.evaluated).toBeLessThanOrEqual(16)
  expect(partial.exhaustive).toBe(false)
  let count = 0
  const cancelled = search(plan, { cancelled: () => ++count > 8 })
  expect(cancelled.cancelled).toBe(true)
  expect(cancelled.best?.score).toBeDefined()
  const refined = search(plan, { grid: [DAY, 90 * DAY], incumbent: partial.best?.offsets })
  expect(BigInt(refined.best!.score!)).toBeGreaterThanOrEqual(BigInt(partial.best!.score!))
})

test('有估算结算但购买成本冲突时，保留结算后资金，不编造一笔支出', () => {
  const rules = program(0n)
  rules.buy = () => undefined
  const broken = simulate(rules, [0])
  expect(broken.issue).toContain('报价')
  expect(broken.steps[0].payout).toBe('512')
  expect(broken.steps[0].balance).toBe('512')
  expect(broken.balance).toBe('512')
  expect(broken.panel).toEqual(points(0n))
})
