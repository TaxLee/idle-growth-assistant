import { expect, test } from 'vitest'
import {
  affordableOrder,
  atGoals,
  budgetFor,
  cubePayout,
  payoutAt,
  payoutLevel,
  purchaseOrder,
  requiredPayout,
  type Goals,
} from './attributeBudget'
import { workbookBudget, workbookExample } from './workbookScenario'
import { panelFields, type AttributePanel } from './history'

const goals = (v: bigint): Goals => ({ attack: v, crit: v, bonus: v })
const panel = (v: bigint): AttributePanel => ({
  attack: String(v),
  crit: String(v),
  bonus: String(v),
})
const wb = { kind: 'workbook' } as const

test('RP-04 14 天合成 A/B/C 按每笔实际可购组数推进，末轮前后逐笔守恒', () => {
  function settle(
    start: { panel: AttributePanel; balance: bigint },
    level: bigint,
  ) {
    const order = purchaseOrder(start.panel, goals(100n), {})!
    const quote = affordableOrder(order, (step) => step * 100n)
    return quote.buy(start.balance + payoutAt(level, cubePayout)!)
  }
  const start = { panel: panel(0n), balance: 0n }
  const A = settle(start, 10n)
  expect(A).toEqual({ panel: panel(10n), balance: 0n, spent: 1000n })
  const B = settle(start, 8n)
  const C1 = settle(start, 6n),
    C = settle(C1, 7n)
  expect(B).toEqual({ panel: panel(5n), spent: 500n, balance: 12n })
  expect(C1).toEqual({ panel: panel(2n), spent: 200n, balance: 16n })
  expect(C).toEqual({ panel: panel(5n), spent: 300n, balance: 59n })
  for (const [state, raw, leftover] of [
    [B, 488n, 24n],
    [C, 441n, 71n],
  ] as const) {
    const match = purchaseOrder(
      state.panel,
      goals(BigInt(A.panel.attack!)),
      {},
    )!
    const remaining = requiredPayout(
      affordableOrder(match, (step) => 100n * step).cost,
      state.balance,
    )
    expect(remaining).toBe(raw)
    expect(payoutLevel(remaining, cubePayout)).toBe(8n)
    expect(settle(state, 8n)).toEqual({
      panel: A.panel,
      balance: leftover,
      spent: 500n,
    })
  }
  expect(settle(B, 7n)).toEqual({ panel: panel(8n), balance: 55n, spent: 300n })
  expect(settle(B, 9n)).toEqual({
    panel: panel(12n),
    balance: 41n,
    spent: 700n,
  })
  expect(start).toEqual({ panel: panel(0n), balance: 0n })
})

test('RP-05 不相等目标、三项齐升的整数台阶、最后差一点与多次购买守恒', () => {
  const before = { attack: '4', crit: '3', bonus: '1' }
  const target = { attack: 3n, crit: 4n, bonus: 3n }
  const full = budgetFor(before, target, {}, wb)!
  expect(full.target).toEqual({ attack: '4', crit: '4', bonus: '3' })
  expect(atGoals(before, target)).toBe(false)
  expect(full.buy(full.cost - 1n).panel).toEqual({
    attack: '4',
    crit: '3',
    bonus: '3',
  })
  for (const extra of [0n, 1n])
    expect(full.buy(full.cost + extra)).toEqual({
      panel: full.target,
      spent: full.cost,
      balance: extra,
    })
  const first = full.buy(full.cost / 2n),
    next = budgetFor(first.panel, target, {}, wb)!
  expect(requiredPayout(next.cost, first.balance)).toBe(
    full.cost - full.cost / 2n,
  )
  expect(next.buy(first.balance + full.cost - full.cost / 2n).balance).toBe(0n)
  expect(atGoals({ ...before, bonus: undefined }, goals(0n))).toBe(false)
})

test('工作簿原算例与先经验、再其他的分步费用；缺少保持项仍可只买三维', () => {
  const before = Object.fromEntries(
    panelFields.map((k, i) => [k, workbookExample.current[i]]),
  )
  const target = goals(17800n)
  const budget = budgetFor(
    before,
    target,
    { exp: 2314000n, other: 14000n },
    wb,
  )!
  expect(budget.cost).toBe(workbookBudget(workbookExample).totalRaw)
  const small = { ...panel(0n), exp: '0', other: '0' }
  const exact = budgetFor(small, goals(1n), { exp: 1n, other: 1n }, wb)!
  const expCost = 500n * 101n * 201n
  expect(exact.buy(expCost - 1n).panel).toEqual(small)
  expect(exact.buy(expCost).panel).toEqual({ ...small, exp: '0.01' })
  expect(exact.buy(expCost + 3000000000n).panel).toEqual({
    ...small,
    exp: '0.01',
    other: '1',
  })
  expect(budgetFor(panel(0n), target, { exp: 1n }, wb)).toBeUndefined()
  expect(budgetFor(panel(0n), target, {}, wb)).toBeDefined()
})
test('实录报价只买同一整笔变化，冲突、未知项目和部分覆盖不能外推', () => {
  const before = { ...panel(2n), exp: '1', other: '0' },
    after = { ...before, ...panel(3n) }
  const q = { id: 'purchase', before, after, cost: 79n },
    prices = { kind: 'receipt', quotes: [q] } as const
  const book = (more = [q]) => ({ kind: prices.kind, quotes: more })
  const b = budgetFor(before, goals(3n), {}, book())!
  expect(b.buy(78n)).toEqual({ panel: before, balance: 78n, spent: 0n })
  expect(b.buy(80n)).toEqual({ panel: after, balance: 1n, spent: 79n })
  expect(b.quoteIds).toEqual(['purchase'])
  expect(budgetFor(before, goals(4n), {}, book())).toBeUndefined()
  expect(
    budgetFor({ ...before, other: undefined }, goals(3n), {}, book()),
  ).toBeUndefined()
  expect(
    budgetFor(before, goals(3n), {}, book([q, { ...q, cost: 80n }])),
  ).toBeUndefined()
})
test('RP-06 立方两侧与分数结算的台阶、大数往返、无可逆覆盖', () => {
  for (const n of [2n, 8n, 9007199254740993123456789n]) {
    const cube = n ** 3n
    for (const [raw, level] of [
      [cube - 1n, n],
      [cube, n],
      [cube + 1n, n + 1n],
    ]) {
      expect(
        payoutLevel(
          BigInt(JSON.parse(JSON.stringify(String(raw)))),
          cubePayout,
        ),
      ).toBe(level)
    }
  }
  const bounded = { first: 3n, last: 10n, numerator: 3n, denominator: 100n }
  for (let raw = 0n; raw <= 32n; raw++) {
    const expected = Array.from({ length: 8 }, (_, i) => BigInt(i + 3)).find(
      (l) => payoutAt(l, bounded)! >= raw,
    )
    expect(payoutLevel(raw, bounded)).toBe(expected)
  }
  expect(payoutLevel(1n, { ...bounded, numerator: 0n })).toBeUndefined()
  expect(payoutAt(11n, bounded)).toBeUndefined()
  expect(payoutLevel(0n, cubePayout)).toBe(1n)
  expect(payoutLevel(123n)).toBeUndefined()
})
