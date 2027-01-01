import { attributes, type Attribute, type Panel } from './model'
import { cube, minimumLevel } from './power'

export interface Payout {
  first: bigint
  last?: bigint
  numerator: bigint
  denominator: bigint
}

export const cubePayout: Payout = Object.freeze({ first: 1n, numerator: 1n, denominator: 1n })

function usable(rule?: Payout): rule is Payout {
  return (
    !!rule &&
    rule.first >= 1n &&
    (rule.last === undefined || rule.last >= rule.first) &&
    rule.numerator >= 0n &&
    rule.denominator > 0n
  )
}

export function payoutAt(level: bigint, rule?: Payout): bigint | undefined {
  if (!usable(rule) || level < rule.first || (rule.last !== undefined && level > rule.last))
    return
  return (cube(level) * rule.numerator) / rule.denominator
}

export function payoutLevel(needed: bigint, rule?: Payout): bigint | undefined {
  if (!usable(rule) || needed < 0n) return
  if (!needed) return rule.first
  if (!rule.numerator) return
  // floor(L³ × p / q) >= N iff L³ >= ceil(N × q / p).
  const threshold = (needed * rule.denominator + rule.numerator - 1n) / rule.numerator
  const candidate = minimumLevel(threshold)
  const level = candidate < rule.first ? rule.first : candidate
  if (rule.last === undefined || level <= rule.last) return level
}

export interface Pair {
  id: string
  level: bigint
  payout: bigint
  at: number
  knownAt?: number
}
export interface CheckedPayout extends Payout {
  error: bigint
  checkId: string
  trainingIds: string[]
}

// Caller restricts to one known panel and environment. For a historical check,
// pass the training versions visible before its timestamp and provide it separately.
export function pairedPayout(
  pairs: readonly Pair[],
  check: Pair | undefined = pairs.at(-1),
): CheckedPayout | undefined {
  if (!check || !Number.isSafeInteger(check.at) || check.level < 1n || check.payout < 0n) return
  const training = pairs.filter(
    (pair) =>
      pair.id !== check.id &&
      pair.level >= 1n &&
      pair.payout >= 0n &&
      Number.isSafeInteger(pair.at) &&
      pair.at < check.at &&
      (pair.knownAt === undefined ||
        (Number.isSafeInteger(pair.knownAt) && pair.knownAt < check.at)),
  )
  if (training.length < 2 || new Set(training.map((row) => row.id)).size !== training.length)
    return
  if (new Set(training.map((row) => row.at)).size < 2) return
  let first = training[0].level
  let last = first
  const ratios = training.map(({ level, payout }) => {
    if (level < first) first = level
    if (level > last) last = level
    return { p: payout, q: cube(level) }
  })
  if (first === last) return
  ratios.sort((a, b) => {
    const diff = a.p * b.q - b.p * a.q
    return diff < 0n ? -1 : diff > 0n ? 1 : 0
  })
  const left = ratios[Math.floor((ratios.length - 1) / 2)]
  const right = ratios[Math.floor(ratios.length / 2)]
  const rule = {
    first,
    last,
    numerator: left === right ? left.p : left.p * right.q + right.p * left.q,
    denominator: left === right ? left.q : 2n * left.q * right.q,
  }
  const predicted = payoutAt(check.level, rule)
  if (predicted === undefined) return
  return {
    ...rule,
    checkId: check.id,
    error: predicted - check.payout,
    trainingIds: training.map((row) => row.id),
  }
}

export interface Quote {
  id: string
  before: Panel
  after: Panel
  cost: bigint
}
export interface ReceiptPurchase {
  panel: Panel
  spent: bigint
  balance: bigint
  quoteIds: string[]
  trades: { ids: string[]; cost: bigint; balance: bigint; panel: Panel }[]
  warning?: string
}

// Limits are hundredths of a point. null allows an uncapped combat attribute.
// The current game receipts contain only whole points, including for experience.
export type Limits = Partial<Record<Attribute, bigint | null>>
type Values = Record<Attribute, bigint>

function complete(panel: Panel): Values | undefined {
  if (!attributes.every((key) => /^\d+$/.test(panel[key] ?? ''))) return
  const read = (key: Attribute) => BigInt(panel[key]!) * 100n
  return {
    exp: read('exp'),
    attack: read('attack'),
    bonus: read('bonus'),
    crit: read('crit'),
    other: read('other'),
  }
}
function keyOf(panel: Values): string {
  return attributes.map((key) => panel[key]).join(',')
}

export const combat = ['attack', 'bonus', 'crit'] as const
// A receipt can span several legal steps, but may not skip a priority item or
// split a tied combat group. The rank strictly increases along every such path.
function progress(start: Values, end: Values, limits: Limits): bigint | undefined {
  let rank = 0n
  for (const key of attributes) {
    const cap = limits[key] === undefined ? start[key] : limits[key]
    if (end[key] < start[key] || (cap !== null && end[key] > cap)) return
    rank += end[key] - start[key]
  }
  if (!rank) return
  let height = 0n
  for (const key of combat) if (end[key] > start[key] && end[key] > height) height = end[key]
  if ((height || end.other > start.other) && end.exp !== (limits.exp ?? start.exp)) return
  if (height && end.other !== (limits.other ?? start.other)) return
  for (const key of combat) {
    if (limits[key] === undefined || start[key] >= height) continue
    const cap = limits[key]
    if (end[key] !== (cap !== null && cap < height ? cap : height)) return
  }
  return rank
}

type Step = { after: Values; rank: bigint; cost: bigint; ids: string[]; conflict: boolean }
function nextSteps(quotes: readonly Quote[], limits: Limits) {
  const steps = new Map<string, Step>()
  for (const quote of quotes) {
    const before = complete(quote.before)
    const after = complete(quote.after)
    if (!before || !after || quote.cost < 0n) continue
    const rank = progress(before, after, limits)
    if (!rank) continue
    const key = keyOf(before)
    const step = steps.get(key)
    if (!step || rank < step.rank) {
      steps.set(key, { after, rank, cost: quote.cost, ids: [quote.id], conflict: false })
    } else if (rank === step.rank) {
      step.ids.push(quote.id)
      if (quote.cost !== step.cost || keyOf(after) !== keyOf(step.after)) step.conflict = true
    }
  }
  return steps
}

// No funds argument requests a total quote. A purchase never assumes a price for
// an unobserved change, and carries an explicit warning if the observed chain ends.
export function tradeReceipts(
  panel: Panel,
  limits: Limits,
  quotes: readonly Quote[],
  funds?: bigint,
): ReceiptPurchase | undefined {
  if (funds !== undefined && funds < 0n) throw new RangeError('可用神力不能为负数。')
  const start = complete(panel)
  if (!start) return
  let current = start
  const result: ReceiptPurchase = {
    panel: { ...panel },
    balance: funds ?? 0n,
    spent: 0n,
    quoteIds: [],
    trades: [],
  }
  const steps = nextSteps(quotes, limits)
  while (
    attributes.some(
      (key) =>
        limits[key] === null || (limits[key] !== undefined && current[key] < limits[key]),
    )
  ) {
    const step = steps.get(keyOf(current))
    if (!step) {
      if (funds === undefined) return
      result.warning = '缺少从当前五项面板继续购买的整笔报价。'
      break
    }
    if (step.conflict) return
    if (funds !== undefined && step.cost > result.balance) break
    current = step.after
    result.spent += step.cost
    for (const id of step.ids) result.quoteIds.push(id)
    result.panel = {}
    for (const key of attributes) result.panel[key] = String(current[key] / 100n)
    if (funds !== undefined) {
      result.balance -= step.cost
      result.trades.push({
        cost: step.cost,
        balance: result.balance,
        ids: step.ids,
        panel: result.panel,
      })
    }
  }
  return result
}
