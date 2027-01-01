import { describe, expect, it } from 'vitest'
import { cube } from './power'
import {
  cubePayout,
  pairedPayout,
  payoutAt,
  payoutLevel,
  receiptBudget,
  receiptPurchase,
} from './workbook'

describe('实结与理论立方分开，门槛按原始整数核对', () => {
  it('恰好差一原始单位才进入下一级，未知结算不补立方', () => {
    for (const level of [2n, 12345n, 9007199254740993001n]) {
      const exact = cube(level)
      expect(payoutAt(level, cubePayout)).toBe(exact)
      expect(payoutLevel(exact - 1n, cubePayout)).toBe(level)
      expect(payoutLevel(exact, cubePayout)).toBe(level)
      expect(payoutLevel(exact + 1n, cubePayout)).toBe(level + 1n)
      expect(payoutLevel(exact)).toBeUndefined()
      expect(payoutAt(level)).toBeUndefined()
    }
    expect(payoutLevel(0n, cubePayout)).toBe(1n)
  })

  it('有限等级覆盖内逐阶穷举，包含零倍率、平台、越界与小数向下取整', () => {
    const levels = Array.from({ length: 12 }, (_, i) => BigInt(i + 3))
    for (const numerator of [0n, 1n, 2n, 29n, 1027n]) {
      const rule = { first: 3n, last: 14n, numerator, denominator: 1000n }
      for (const level of levels)
        expect(payoutAt(level, rule)).toBe((cube(level) * numerator) / 1000n)
      const upper = (cube(14n) * numerator) / 1000n
      for (let raw = 0n; raw <= upper + 1n; raw++) {
        const answer = levels.find((level) => (cube(level) * numerator) / 1000n >= raw)
        expect(payoutLevel(raw, rule)).toBe(answer)
      }
      expect(payoutAt(15n, rule)).toBeUndefined()
    }
    expect(payoutLevel(5n, { ...cubePayout, denominator: 0n })).toBeUndefined()
  })

  const low = { id: 'low', level: 8n, payout: 256n, at: 10 }
  const high = { id: 'high', level: 10n, payout: 1500n, at: 20 }
  const check = { id: 'check', level: 9n, payout: 724n, at: 30 }
  it('分数中位数用留出的后一次回执复核，报告预估减实结', () => {
    const rule = pairedPayout([low, high, check])
    expect(rule).toMatchObject({
      first: 8n,
      last: 10n,
      error: 5n,
      checkId: 'check',
      trainingIds: ['low', 'high'],
    })
    expect(payoutAt(9n, rule)).toBe(729n)
    expect(payoutAt(7n, rule)).toBeUndefined()
    expect(pairedPayout([high, low], check)).toMatchObject({ error: 5n })
    const exact = pairedPayout(
      [low, high, { ...low, level: 9n, payout: 486n, id: 'middle', at: 25 }],
      check,
    )
    expect(payoutAt(9n, exact)).toBe(486n)
  })
  it('至少两个不同时刻、不同等级的已知配对，训练范围必须覆盖留验点', () => {
    expect(pairedPayout([low, check])).toBeUndefined()
    expect(pairedPayout([low, { ...high, at: 10 }, check])).toBeUndefined()
    expect(pairedPayout([low, { ...high, level: 8n }, { ...check, level: 8n }])).toBeUndefined()
    expect(pairedPayout([low, { ...high, knownAt: 30 }, check])).toBeUndefined()
    expect(pairedPayout([low, high, { ...check, level: 11n }])).toBeUndefined()
    expect(pairedPayout([low, high], { ...check, at: 20 })).toBeUndefined()
  })
})

describe('购买回执只覆盖相同整笔', () => {
  const original = { exp: '10', other: '1', attack: '1', crit: '1', bonus: '1' }
  const raised = { ...original, attack: '2', crit: '2', bonus: '2' }
  const target = { ...raised, attack: '3', crit: '3', bonus: '3' }
  const first = { id: 'a', before: original, after: raised, cost: 79n }
  const next = { id: 'b', before: raised, after: target, cost: 99n }
  it('完整交易按最近可购档位推进，保留每笔余款与来源', () => {
    const quotes = [next, first]
    expect(receiptBudget(original, target, quotes)).toMatchObject({
      quoteIds: ['a', 'b'],
      cost: 178n,
      targets: target,
    })
    expect(receiptPurchase(original, target, 177n, quotes)).toMatchObject({
      panel: raised,
      balance: 98n,
      spent: 79n,
    })
    expect(receiptPurchase(original, target, 178n, quotes)).toMatchObject({
      panel: target,
      balance: 0n,
      spent: 178n,
      quoteIds: ['a', 'b'],
      trades: [
        { cost: 79n, balance: 99n },
        { cost: 99n, balance: 0n },
      ],
    })
    expect(receiptPurchase(original, target, 78n, quotes)).toMatchObject({
      panel: original,
      balance: 78n,
      spent: 0n,
    })
  })
  it('缺起点、缺项、无法拆分及费用冲突均不能作为已知报价', () => {
    expect(receiptBudget({ ...original, exp: undefined }, raised, [first])).toBeUndefined()
    expect(
      receiptBudget(original, raised, [{ ...first, after: { ...raised, other: undefined } }]),
    ).toBeUndefined()
    expect(receiptBudget(original, raised, [{ ...first, after: target }])).toBeUndefined()
    expect(receiptBudget(original, target, [first])).toBeUndefined()
    const conflict = [first, { ...first, id: 'conflict', cost: 80n }]
    expect(receiptBudget(original, raised, conflict)).toBeUndefined()
    expect(receiptPurchase(original, raised, 500n, conflict)).toBeUndefined()
    const skip = { ...first, after: { ...raised, crit: '1' } }
    expect(receiptPurchase(original, target, 500n, [skip])).toMatchObject({
      spent: 0n,
      balance: 500n,
      warning: expect.any(String),
    })
  })
  it('优先项未购齐不跳过，完整报价可同时覆盖多项，期限模式允许继续提高', () => {
    const withExperience = { ...raised, exp: '11' }
    expect(receiptBudget(original, withExperience, [first])).toBeUndefined()
    expect(
      receiptBudget(original, withExperience, [{ ...first, after: withExperience }]),
    ).toMatchObject({ cost: 79n })
    expect(
      receiptPurchase(original, raised, 200n, [first, next], undefined, true),
    ).toMatchObject({ panel: target, balance: 22n })
  })
})

it('完全相同的报价保留全部来源，先取最近整笔；不能用未关联的大额跳过冲突', () => {
  const value = (n: string) => ({ exp: '0', other: '0', attack: n, bonus: n, crit: n })
  const first = { id: 'a', before: value('0'), after: value('1'), cost: 30n }
  const second = { id: 'b', before: value('1'), after: value('2'), cost: 90n }
  const direct = { id: 'all', before: value('0'), after: value('2'), cost: 15n }
  const quotes = [direct, first, second, { ...first, id: 'a2' }]
  expect(receiptBudget(value('0'), value('2'), quotes)).toMatchObject({
    cost: 120n,
    quoteIds: ['a', 'a2', 'b'],
  })
  expect(receiptPurchase(value('0'), value('2'), 29n, quotes)).toMatchObject({
    balance: 29n,
    spent: 0n,
  })
  expect(
    receiptBudget(value('0'), value('2'), [...quotes, { ...first, cost: 31n, id: 'conflict' }]),
  ).toBeUndefined()
})

it('留验点没有明确发生时刻时停止计算', () => {
  const pair = { level: 8n, payout: 10n }
  expect(
    pairedPayout(
      [
        { ...pair, id: 'l', at: 10 },
        { ...pair, id: 'h', level: 10n, at: 20 },
      ],
      { ...pair, id: 'v', at: Infinity },
    ),
  ).toBeUndefined()
})
