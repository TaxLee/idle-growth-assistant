import { panelFields, type AttributePanel } from './history'
import { integerCubeRoot, powerFromLevel } from './power'
import { workbookAttributeCost } from './workbookScenario'

export const combatFields = ['attack', 'crit', 'bonus'] as const
export type Combat = (typeof combatFields)[number]
export type Goals = Record<Combat, bigint>
// Priority goals are absolute. Experience uses hundredths, other uses whole points.
export type Spending = { exp?: bigint; other?: bigint }
export interface Quote {
  id: string
  before: AttributePanel
  after: AttributePanel
  cost: bigint
}
export type Prices = { kind: 'workbook' } | { kind: 'receipt'; quotes: Quote[] }
export const max = (a: bigint, b: bigint) => (a > b ? a : b)
const min = (a: bigint, b: bigint) => (a < b ? a : b)

function hundredths(input: string) {
  const [whole, fraction = ''] = input.split('.')
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'))
}

export function points(input: string, fractional = false) {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(input.trim())
  if (!match || (!fractional && match[2]) || match[1].length > 256)
    throw new Error(
      fractional
        ? '经验目标须为非负数，最多两位小数。'
        : '请填写非负整数目标（最多 256 位）。',
    )
  return fractional ? hundredths(input.trim()) : BigInt(match[1])
}

function displayExp(value: bigint) {
  const decimals = (value % 100n).toString().padStart(2, '0').replace(/0+$/, '')
  return String(value / 100n) + (decimals ? '.' + decimals : '')
}

export function samePanel(a: AttributePanel, b: AttributePanel) {
  return panelFields.every((key) => a[key] !== undefined && a[key] === b[key])
}
export function atGoals(panel: AttributePanel, goals: Goals) {
  return combatFields.every(
    (k) => panel[k] !== undefined && BigInt(panel[k]!) >= goals[k],
  )
}

// A single monotone order of legal shopping baskets. First buy selected side goals.
// Then raise the lowest unfinished stats together, stopping each at its own goal.
// Budgets can change how far along the order we get, never the order itself.
export function purchaseOrder(
  current: AttributePanel,
  goals: Goals,
  priority: Spending,
) {
  if (
    combatFields.some((k) => current[k] === undefined) ||
    (priority.exp !== undefined && current.exp === undefined) ||
    (priority.other !== undefined && current.other === undefined)
  )
    return
  const startExp =
    current.exp === undefined ? undefined : hundredths(current.exp)
  const expSteps =
    priority.exp === undefined ? 0n : max(0n, priority.exp - startExp!)
  const otherSteps =
    priority.other === undefined
      ? 0n
      : max(0n, priority.other - BigInt(current.other!))
  const cap = combatFields.reduce((v, k) => max(v, goals[k]), 0n)
  const floor = combatFields.reduce(
    (v, k) =>
      goals[k] > BigInt(current[k]!) ? min(v, BigInt(current[k]!)) : v,
    cap,
  )
  const last = expSteps + otherSteps + cap - floor
  function basket(step: bigint): AttributePanel {
    const panel = { ...current }
    if (expSteps) panel.exp = displayExp(startExp! + min(step, expSteps))
    if (otherSteps)
      panel.other = String(
        BigInt(current.other!) + min(max(0n, step - expSteps), otherSteps),
      )
    const height = floor + max(0n, step - expSteps - otherSteps)
    for (const key of combatFields)
      panel[key] = String(max(BigInt(current[key]!), min(height, goals[key])))
    return panel
  }
  return { last, basket }
}

export function workbookCost(before: AttributePanel, after: AttributePanel) {
  return panelFields.reduce((sum, key) => {
    if (before[key] === after[key]) return sum
    return (
      sum +
      workbookAttributeCost(hundredths(before[key]!), hundredths(after[key]!))
    )
  }, 0n)
}

export function budgetFor(
  current: AttributePanel,
  goals: Goals,
  priority: Spending,
  prices: Prices,
) {
  const order = purchaseOrder(current, goals, priority)
  if (!order) return
  const target = order.basket(order.last)
  // A receipt prices one indivisible, fully identified basket. Unknown intermediate
  // prices stay unknown. Identical transitions with differing prices need review.
  const quotes =
    prices.kind === 'receipt'
      ? prices.quotes.filter(
          (q) => samePanel(q.before, current) && samePanel(q.after, target),
        )
      : []
  if (
    prices.kind === 'receipt' &&
    (!quotes.length || quotes.some((q) => q.cost !== quotes[0].cost))
  )
    return
  const priced =
    prices.kind === 'receipt'
      ? affordableOrder(
          { last: 1n, basket: (step) => (step ? target : current) },
          (step) => (step ? quotes[0].cost : 0n),
        )
      : affordableOrder(order, (step) =>
          workbookCost(current, order.basket(step)),
        )
  return { ...priced, target, quoteIds: quotes.map((q) => q.id) }
}

/** Find the last affordable discrete basket on a nondecreasing price schedule. */
export function affordableOrder(
  order: { last: bigint; basket: (step: bigint) => AttributePanel },
  priceAt: (step: bigint) => bigint,
) {
  const cost = priceAt(order.last)
  function buy(funds: bigint) {
    if (funds < 0n) throw new RangeError('资金须为非负整数。')
    let low = 0n,
      high = order.last
    if (funds >= cost) low = high
    while (high - low > 1n) {
      const mid = (high + low) / 2n
      if (priceAt(mid) <= funds) low = mid
      else high = mid
    }
    const spent = priceAt(low)
    return { panel: order.basket(low), spent, balance: funds - spent }
  }
  return { cost, buy }
}

export function requiredPayout(cost: bigint, balance: bigint) {
  if (cost < 0n || balance < 0n)
    throw new RangeError('预算和余额须为非负整数。')
  return max(0n, cost - balance)
}

// All supported curves floor q * L³ on their stated integer level domain.
export interface PayoutCurve {
  numerator: bigint
  denominator: bigint
  first: bigint
  last?: bigint
}
export const cubePayout: PayoutCurve = {
  numerator: 1n,
  denominator: 1n,
  first: 1n,
}
export function payoutAt(level: bigint, curve?: PayoutCurve) {
  if (
    !curve ||
    level < curve.first ||
    (curve.last !== undefined && level > curve.last)
  )
    return
  return (powerFromLevel(level) * curve.numerator) / curve.denominator
}
export function payoutLevel(raw: bigint, curve?: PayoutCurve) {
  if (!curve || raw < 0n || (curve.numerator === 0n && raw > 0n)) return
  // floor(n*L³/d) >= r iff n*L³ >= r*d. Ceil both inverses, including plateaux.
  const needed =
    raw === 0n
      ? 0n
      : (raw * curve.denominator + curve.numerator - 1n) / curve.numerator
  const level = max(
    curve.first,
    needed === 0n ? 1n : integerCubeRoot(needed - 1n) + 1n,
  )
  return curve.last === undefined || level <= curve.last ? level : undefined
}
