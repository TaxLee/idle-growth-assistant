import { attributes, type Timeline, type Panel } from '../model'
import { ledger } from '../ledger'
import { historyAt, timeline } from '../timeline'
import { parsePower } from '../power'
import {
  budget,
  combat,
  cubePayout,
  maximize,
  pairedPayout,
  payoutAt,
  payoutLevel,
  purchase,
  receiptBudget,
  receiptPurchase,
  requiredPayout,
  type Pair,
  type Purchase,
  type Payout,
} from '../workbook'
import type { Factors, PlanInput, ScheduleInput } from './types'
import { comparable, panelKey } from './history'

// A sensitivity replay changes the scenario prices, never the recorded balance.
// Round a charge up, a payout down. No money passes through a floating-point sum.
export function ratio(value = 1) {
  if (!Number.isFinite(value) || value < 0) throw Error('重放倍率须为非负有限数。')
  const [digits, exponent = '0'] = String(value).split('e')
  const [whole, fraction = ''] = digits.split('.')
  const shift = Number(exponent) - fraction.length
  const n = BigInt(whole + fraction) * 10n ** BigInt(Math.max(0, shift))
  const d = 10n ** BigInt(Math.max(0, -shift))
  return {
    n,
    d,
    down: (amount: bigint) => (amount * n) / d,
    up: (amount: bigint) => (amount * n + d - 1n) / d,
  }
}
export function floorScore(panel: Panel) {
  if (combat.some((key) => !panel[key])) return
  return combat.map((k) => BigInt(panel[k]!)).reduce((x, y) => (x < y ? x : y))
}

function paired(line: Timeline, input: PlanInput, key: string) {
  const last = line.latest
  if (!last?.realm || !last.version || line.environmentChanged) return
  function matching(snapshot: Timeline, receipts: PlanInput['settlements']): Pair[] {
    const resets = new Map(snapshot.points.filter((p) => p.event).map((p) => [p.event!.id, p]))
    return (receipts ?? [])
      .flatMap((r) => {
        const point = resets.get(r.id)
        if (
          !point ||
          !last ||
          !comparable(point, last) ||
          panelKey(r.panel) !== key ||
          r.proof.at > snapshot.asOf ||
          (r.proof.knownAt ?? -Infinity) > snapshot.asOf
        )
          return []
        return [
          {
            id: r.id,
            level: BigInt(r.level),
            payout: r.amount,
            at: r.proof.at,
            knownAt: r.proof.knownAt,
          },
        ]
      })
      .sort((a, b) => a.at - b.at)
  }
  const current = input.archive && ledger(input.archive, line.asOf)
  const all = matching(line, current?.settlements ?? input.settlements)
  const check = all.at(-1)
  if (!check || check.at === undefined) return
  if (!input.archive) return pairedPayout(all, check)
  const at = check.at - 1
  const past = ledger(input.archive, at)
  if (!current?.environment || current.environment !== past.environment) return
  const old = timeline(historyAt(input.archive, at), at)
  if (old.mixedPlayers) return
  return pairedPayout(matching(old, past.settlements), check)
}

export interface Bought extends Purchase {
  evidence: string[]
  warning?: string
}
export function economy(
  line: Timeline,
  input: PlanInput,
  mode: ScheduleInput['mode'] = 'target',
  factors: Factors = {},
) {
  const scope = input.scope ?? attributes
  const quotes = input.quotes ?? []
  const uncapped = mode === 'deadline'
  const price = ratio(factors.cost),
    pay = ratio(factors.payout)
  if (!price.n) throw Error('购买费用倍率须大于零。')
  const balance = input.balance === undefined ? 0n : parsePower(input.balance)
  const targets = input.targets
  const cache = new Map<string, ReturnType<typeof paired>>()
  function rule(panel: Panel): { rate: Payout; evidence: string[] } | undefined {
    if (input.payout === 'unknown') return
    let rate: Payout = cubePayout
    let evidence: string[] = []
    if (input.payout === 'paired') {
      const key = panelKey(panel)
      if (!key) return
      if (!cache.has(key)) cache.set(key, paired(line, input, key))
      const fit = cache.get(key)
      if (!fit) return
      rate = fit
      evidence = [...fit.trainingIds, fit.checkId]
    }
    if (pay.n !== pay.d)
      rate = {
        ...rate,
        numerator: rate.numerator * pay.n,
        denominator: rate.denominator * pay.d,
      }
    return { rate, evidence }
  }
  function payout(panel: Panel, level: bigint) {
    const matched = rule(panel)
    if (!matched) return
    const raw = payoutAt(level, matched.rate)
    return raw === undefined ? undefined : { raw, evidence: matched.evidence }
  }
  function quote(panel: Panel, goals = targets) {
    return input.cost === 'receipt'
      ? receiptBudget(panel, goals, quotes, scope)
      : budget(panel, goals, scope)
  }
  function need(panel: Panel, cash: bigint) {
    const goals = { ...targets }
    if (uncapped) {
      const floor = floorScore(panel)
      if (floor === undefined) return {}
      for (const key of combat) goals[key] = String(floor + 1n)
    }
    const result = quote(panel, goals)
    if (!result) return {}
    const amount = requiredPayout(price.up(result.cost), cash)
    const minimum = amount ? payoutLevel(amount, rule(panel)?.rate) : undefined
    return { required: String(amount), minimum: minimum?.toString() }
  }
  function buy(panel: Panel, cash: bigint): Bought | undefined {
    const available = (cash * price.d) / price.n
    const receipt =
      input.cost === 'receipt'
        ? receiptPurchase(panel, targets, available, quotes, scope, uncapped)
        : undefined
    if (input.cost === 'receipt' && !receipt) return
    const granted =
      receipt ?? (uncapped ? maximize : purchase)(panel, targets, available, scope)
    const spent = price.up(granted.spent)
    if (spent > cash) throw Error('推演支出超出可用余额。')
    return {
      panel: granted.panel,
      spent,
      balance: cash - spent,
      evidence: receipt?.quoteIds ?? [],
      warning: receipt?.warning,
    }
  }
  function payoutRange(panel: Panel) {
    const rate = rule(panel)?.rate
    if (rate?.last !== undefined) return { first: rate.first, last: rate.last }
  }
  return { balance, need, buy, payout, quote, scope, payoutRange }
}
