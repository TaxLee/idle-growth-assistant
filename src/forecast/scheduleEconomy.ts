import {
  atGoals,
  budgetFor,
  combatFields,
  max,
  points,
  payoutLevel,
  purchaseOrder,
  requiredPayout,
  samePanel,
  type Goals,
  type PayoutCurve,
  type Prices,
  type Quote,
  type Spending,
} from '../domain/attributeBudget'
import type { AttributePanel } from '../domain/history'
import { integerCubeRoot } from '../domain/power'
import {
  equalGoals,
  floorStat,
  type Objective,
  type Purchase,
  type Threshold,
} from './schedule'

// Receipts quote indivisible transitions. Follow the spending order to the
// nearest quoted forward basket, then repeat. Equal baskets must agree on cost.
function nextQuote(
  panel: AttributePanel,
  goals: Goals,
  priority: Spending,
  quotes: Quote[],
) {
  const order = purchaseOrder(panel, goals, priority)
  if (!order) return
  let next:
    { step: bigint; quote: Quote; ids: string[]; conflict: boolean } | undefined
  for (const quote of quotes) {
    if (!samePanel(panel, quote.before)) continue
    let low = 1n,
      high = order.last
    const reached = (step: bigint) => {
      const basket = order.basket(step)
      return (
        combatFields.every(
          (k) => BigInt(basket[k]!) >= BigInt(quote.after[k]!),
        ) &&
        points(basket.exp!, true) >= points(quote.after.exp!, true) &&
        BigInt(basket.other!) >= BigInt(quote.after.other!)
      )
    }
    while (low < high) {
      const mid = (low + high) / 2n
      if (reached(mid)) high = mid
      else low = mid + 1n
    }
    if (low > order.last || !samePanel(order.basket(low), quote.after)) continue
    if (!next || low < next.step)
      next = { step: low, quote, ids: [quote.id], conflict: false }
    else if (low === next.step) {
      next.ids.push(quote.id)
      next.conflict ||= next.quote.cost !== quote.cost
    }
  }
  return next
}

export function scheduleEconomy(
  objective: Objective,
  priority: Spending,
  prices: Prices,
  curve: (p: AttributePanel) => PayoutCurve | undefined,
) {
  const quotes = prices.kind === 'receipt' ? prices.quotes : []
  function buy(panel: AttributePanel, funds: bigint): Purchase | undefined {
    const maxStat = combatFields.reduce((v, k) => max(v, BigInt(panel[k]!)), 0n)
    // Any single workbook stat gaining d whole points costs at least 500*100³*d³.
    const cap =
      prices.kind === 'workbook'
        ? maxStat + integerCubeRoot(funds / 500000000n) + 1n
        : quotes.reduce(
            (v, q) =>
              combatFields.reduce((a, k) => max(a, BigInt(q.after[k]!)), v),
            maxStat,
          ) + 1n
    const goals =
      objective.kind === 'target' ? objective.goals : equalGoals(cap)
    if (prices.kind === 'workbook') {
      const order = budgetFor(panel, goals, priority, prices)
      return order && { ...order.buy(funds), ids: [] }
    }
    let balance = funds,
      current = panel
    const ids: string[] = []
    const trades: NonNullable<Purchase['trades']> = []
    let warning: string | undefined
    while (!atGoals(current, goals)) {
      const next = nextQuote(current, goals, priority, quotes)
      if (next?.conflict) return
      if (!next) {
        warning = '当前面板缺少下一笔适用回执，只能比较已报价的购买。'
        break
      }
      ids.push(...next.ids)
      if (next.quote.cost > balance) break
      balance -= next.quote.cost
      current = next.quote.after
      trades.push({
        id: next.quote.id,
        cost: next.quote.cost,
        after: current,
        balance,
      })
    }
    if (objective.kind === 'deadline' && atGoals(current, goals))
      warning = '已到本档报价覆盖的面板上界，更高属性需要新的购买回执。'
    return {
      panel: current,
      spent: funds - balance,
      balance,
      ids,
      trades,
      warning,
    }
  }
  function threshold(
    panel: AttributePanel,
    funds: bigint,
    goal?: Goals,
  ): Threshold {
    const goals = goal ?? equalGoals(floorStat(panel) + 1n)
    const label = goal ? '三维达到比较目标' : '最低一项再升 1 点'
    let cost: bigint | undefined
    if (prices.kind === 'workbook')
      cost = budgetFor(panel, goals, priority, prices)?.cost
    else {
      let sum = 0n,
        current = panel
      while (!atGoals(current, goals)) {
        const next = nextQuote(current, goals, priority, quotes)
        if (!next || next.conflict) break
        current = next.quote.after
        sum += next.quote.cost
      }
      if (atGoals(current, goals)) cost = sum
    }
    if (cost === undefined) return { label }
    const raw = requiredPayout(cost, funds)
    return {
      label,
      raw,
      level: raw === 0n ? undefined : payoutLevel(raw, curve(panel)),
    }
  }
  return { buy, threshold }
}
