import {
  attributes,
  type Attribute,
  type ExperienceUnit,
  type Panel,
  type Scenario,
} from './model'
import { cube, integerCubeRoot, minimumLevel, parseLevel, powerUnits } from './power'
import { DAY, HOUR, parseLocal } from './time'
import { combat, tradeReceipts, type Limits, type Quote } from './settlement'

export {
  combat,
  cubePayout,
  pairedPayout,
  payoutAt,
  payoutLevel,
  type CheckedPayout,
  type Pair,
  type Payout,
  type Quote,
  type ReceiptPurchase,
} from './settlement'

export const fields: Record<Attribute, string> = {
  exp: '经验加成',
  attack: '攻击力',
  bonus: '物法加成',
  crit: '暴击伤害',
  other: '生命值',
}
export const units: ExperienceUnit[] = [
  '原始经验',
  'K',
  'M',
  'B',
  'T',
  'AA',
  'BB',
  'CC',
  'DD',
  'EE',
]
export const example: Scenario = {
  level: '5744758',
  experiencePerMinute: '35.58',
  experienceUnit: 'CC',
  rebirthAt: '2026-12-10T10:22',
  observedAt: '2026-12-10T21:54:10',
  current: ['20500', '17000', '17000', '17000', '12190'],
  targets: ['18000', '18000', '18000', '14000'],
  experienceOverride: '23000',
}
export const simpleExample: Scenario = {
  level: '12601184',
  experiencePerMinute: '57.43',
  experienceUnit: 'CC',
  rebirthAt: '2026-12-02T09:27',
  observedAt: '2026-12-08T00:50:12',
  current: ['16900', '16200', '16200', '16200', '12000'],
  targets: ['17800', '17800', '17800', '14000'],
}

export interface Budget {
  cost: bigint
  level: bigint
  costs: Partial<Record<Attribute, bigint>>
  targets: Panel
  days?: number
  at?: number
}
export interface Purchase {
  panel: Panel
  spent: bigint
  balance: bigint
}
type Scope = readonly Attribute[]

// User-entered decimals stay in base ten until the approximate time calculation.
function decimal(text: string, label: string, income = false): string {
  const normal = text
    .trim()
    .replace(/[０-９，．]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
  // The receipt format accepts .5 and 5. for income only.
  if (income && /^(?:\.\d+|\d+\.)$/.test(normal)) return normal
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(normal))
    throw new RangeError(label + '请填写非负数，检查小数点或千分位。')
  return normal.replaceAll(',', '')
}

function hundredths(
  key: Attribute,
  value: string | undefined,
  allowFraction = key === 'exp',
): bigint {
  if (value === undefined || !value.trim()) throw new RangeError('请填写' + fields[key] + '。')
  const [whole, fraction = ''] = decimal(value, fields[key]).split('.')
  if (!allowFraction && fraction) throw new RangeError(fields[key] + '应为非负整数。')
  if (fraction.length > 2) throw new RangeError('经验目标最多保留两位小数。')
  return BigInt(whole + fraction.padEnd(2, '0'))
}
function points(value: bigint): string {
  const fraction = String(value % 100n)
    .padStart(2, '0')
    .replace(/0+$/, '')
  return String(value / 100n) + (fraction ? '.' + fraction : '')
}

export function linkedExperience(crit: string): string {
  return points((hundredths('crit', crit) * 13n) / 10n)
}

export function recommendedExperience(targets: Panel): [string, string] | undefined {
  if (!combat.every((key) => targets[key]?.trim())) return
  const [attack, bonus, crit] = combat.map((key) => hundredths(key, targets[key]))
  if (attack === bonus && bonus === crit)
    return [points((crit * 5n) / 4n), points((crit * 3n) / 2n)]
}

// In hundredths h, the workbook sum 12e9 × S(h/200) simplifies exactly.
// These are scenario prices in raw power, never a record of money spent.
function price(h: bigint): bigint {
  return 500n * h * (h + 100n) * (h + 200n)
}
function requireIncrease(key: Attribute, start: bigint, end: bigint) {
  if (end < start) throw new RangeError(fields[key] + '目标不能低于原值。')
}

export function quote(key: Attribute, current: string, target: string) {
  const start = hundredths(key, current)
  const end = hundredths(key, target)
  requireIncrease(key, start, end)
  const delta = end - start
  return {
    cost: price(end) - price(start),
    delta: points(delta),
    percent: start === 0n ? undefined : points((delta * 10000n + start / 2n) / start),
  }
}

interface Item {
  key: Attribute
  start: bigint
  end: bigint
  basePrice: bigint
}

// Planning starts from the latest confirmed panel. A goal already passed costs nothing.
// A calculator worksheet must explicitly contain every original value and goal.
function items(panel: Panel, targets: Panel, scope: Scope, worksheet = false): Item[] {
  const result: Item[] = []
  for (const key of attributes) {
    if (!scope.includes(key)) continue
    const target = targets[key]
    if (!worksheet && !target?.trim()) continue
    const start = hundredths(key, panel[key], !worksheet && key === 'exp')
    const end = hundredths(key, target)
    if (worksheet) requireIncrease(key, start, end)
    result.push({ key, start, end: end < start ? start : end, basePrice: price(start) })
  }
  return result
}

function total(panel: Panel, items: Item[]): Budget {
  let cost = 0n
  const costs: Budget['costs'] = {}
  const targets = { ...panel }
  for (const item of items) {
    const amount = price(item.end) - item.basePrice
    cost += amount
    costs[item.key] = amount
    targets[item.key] = points(item.end)
  }
  return { cost, costs, targets, level: minimumLevel(cost) }
}

export function budget(panel: Panel, targets: Panel, scope: Scope = attributes): Budget {
  return total(panel, items(panel, targets, scope))
}

export function requiredPayout(cost: bigint, balance: bigint): bigint {
  if (cost < 0n || balance < 0n) throw new RangeError('预算和现有余额不能为负数。')
  return cost > balance ? cost - balance : 0n
}

// The cost of every attainable prefix is monotone. Return the final affordable step.
function affordable(low: bigint, high: bigint, funds: bigint, cost: (step: bigint) => bigint) {
  while (low < high) {
    const mid = (low + high + 1n) / 2n
    if (cost(mid) <= funds) low = mid
    else high = mid - 1n
  }
  return low
}

export function purchase(
  panel: Panel,
  targets: Panel,
  funds: bigint,
  scope: Scope = attributes,
): Purchase {
  if (funds < 0n) throw new RangeError('可用神力不能为负数。')
  const result = { panel: { ...panel }, balance: funds, spent: 0n }
  const pending = items(panel, targets, scope)
  function grant(item: Item, amount: bigint) {
    const spent = price(amount) - item.basePrice
    result.panel[item.key] = points(amount)
    result.balance -= spent
    result.spent += spent
  }

  for (const key of ['exp', 'other']) {
    const item = pending.find((entry) => entry.key === key)
    if (!item || item.start === item.end) continue
    const step = key === 'exp' ? 1n : 100n
    const amount =
      affordable(
        item.start / step,
        item.end / step,
        result.balance,
        (value) => price(value * step) - item.basePrice,
      ) * step
    grant(item, amount)
    if (amount < item.end) return result
  }

  // Lift all items at the current minimum together. Already higher items wait.
  const group = pending.filter(
    (item) => item.key !== 'exp' && item.key !== 'other' && item.start < item.end,
  )
  if (!group.length) return result
  const upper =
    group.reduce((highest, item) => (item.end > highest ? item.end : highest), 0n) / 100n
  const lower =
    group.reduce(
      (lowest, item) => (item.start < lowest ? item.start : lowest),
      group[0].start,
    ) / 100n
  const amount = (item: Item, level: bigint) => {
    const h = level * 100n
    if (h < item.start) return item.start
    return h > item.end ? item.end : h
  }
  const height = affordable(lower, upper, result.balance, (level) =>
    group.reduce((sum, item) => sum + price(amount(item, level)) - item.basePrice, 0n),
  )
  for (const item of group) grant(item, amount(item, height))
  return result
}

export function maximize(
  panel: Panel,
  targets: Panel,
  funds: bigint,
  scope: Scope = attributes,
): Purchase {
  if (funds < 0n) throw new RangeError('可用神力不能为负数。')
  // Any increase d costs >= 500,000,000 × d³. This gives a safe cap for an
  // unconstrained search, even if the three initial readings are far apart.
  const horizon = integerCubeRoot(funds / 500_000_000n)
  const end = { ...targets }
  for (const key of combat) {
    if (scope.includes(key)) end[key] = String(hundredths(key, panel[key]) / 100n + horizon)
  }
  return purchase(panel, end, funds, scope)
}

export function workbookBudget(
  s: Pick<Scenario, 'current' | 'targets' | 'experienceOverride'>,
): Budget {
  if (s.current.length !== 5 || s.targets.length !== 4)
    throw new RangeError('请补齐五项原值和四项目标，经验目标可跟随暴击伤害。')
  const panel: Panel = {}
  for (const [i, key] of attributes.entries()) panel[key] = s.current[i]
  const [attack, bonus, crit, other] = s.targets
  const exp = s.experienceOverride === undefined ? linkedExperience(crit) : s.experienceOverride
  return total(panel, items(panel, { exp, attack, bonus, crit, other }, attributes, true))
}

// Experience K starts at 1,000. The power table uses a different base.
export function experienceRate(value: string, unit: ExperienceUnit): number {
  const rank = units.indexOf(unit)
  if (rank < 0) throw new RangeError('请检查每分钟经验单位。')
  const amount = decimal(value, '每分钟经验', true)
  const rate = Number(amount + 'e' + 3 * rank)
  if (!Number.isFinite(rate) || (rate === 0 && /[1-9]/.test(amount)))
    throw new RangeError('每分钟经验超出估算范围。')
  return rate
}

const dailyUnits = ['原始神力', '千原始神力', ...powerUnits]
export function dailyRate(rawPerDay: number): string {
  if (!Number.isFinite(rawPerDay) || rawPerDay < 0)
    throw new RangeError('日均收益超出估算范围。')
  let i = 0
  let amount = rawPerDay
  while (amount >= 1000 && i < dailyUnits.length - 1) {
    amount /= 1000
    i++
  }
  const digits = amount > 0 && amount < 0.0005 ? String(amount) : amount.toFixed(3)
  return digits + ' ' + dailyUnits[i] + '/天'
}

type Reading = Pick<
  Scenario,
  'level' | 'experiencePerMinute' | 'experienceUnit' | 'observedAt' | 'rebirthAt'
>

export interface Timing {
  power: bigint
  goalPower: bigint
  reached: boolean
  days: number
  at: number
  totalDays?: number
  currentPerDay?: number
  futurePerDay?: number
  averagePerDay?: number
}

export const workbookZone = 'Etc/GMT-8' // The worksheet is fixed at UTC+08 even when the history zone changes.

function continuousLevel(result: Budget): number {
  const raw = Number(result.cost)
  // If the cube overflows binary64, its integer root may still fit and one
  // whole level is already far below the resolution of the approximation.
  return Number.isFinite(raw) ? Math.cbrt(raw) : Number(result.level)
}

// A duration has no calendar origin. Only a dated reading can yield a finish time.
function duration(
  s: Pick<Reading, 'level' | 'experiencePerMinute' | 'experienceUnit'>,
  goalPower: bigint,
  target: number,
) {
  const current = parseLevel(s.level)
  const power = cube(current)
  const reached = power >= goalPower
  const rate =
    reached && !s.experiencePerMinute.trim()
      ? 0
      : experienceRate(s.experiencePerMinute, s.experienceUnit)
  let days = 0
  if (!reached) {
    if (rate === 0) throw new RangeError('当前经验收益为零，无法估算达成时间。')
    const gap = goalPower - power
    const start = Number(current) ** 3.8
    // With close targets, subtracting two rounded powers can erase a real gap.
    const growth =
      gap * 100n < power
        ? start * Math.expm1(Math.log1p(Number(gap) / Number(power)) * (3.8 / 3))
        : target ** 3.8 - start
    days = (growth * (4 / 3.8)) / 3 / 1440 / rate
    if (!(days > 0) || !Number.isFinite(days))
      throw new RangeError('目标超出收益表可估算范围。')
  }
  return { power, reached, days }
}

export function workbookDays(s: Scenario): number {
  if (s.levelOverride !== undefined) {
    const goal = parseLevel(s.levelOverride)
    return duration(s, cube(goal), Number(goal)).days
  }
  const result = workbookBudget(s)
  return duration(s, result.cost, continuousLevel(result)).days
}

function timing(s: Reading, goalPower: bigint, target: number): Timing {
  const observedAt = parseLocal(s.observedAt, workbookZone).timestamp
  const rebirthAt = s.rebirthAt.trim()
    ? parseLocal(s.rebirthAt, workbookZone).timestamp
    : undefined
  if (rebirthAt !== undefined && rebirthAt > observedAt)
    throw new RangeError('转生时间不能晚于观测时间。')
  const { power, reached, days } = duration(s, goalPower, target)
  const at = observedAt + days * DAY
  if (at >= Date.UTC(10000, 0, 1) - 8 * HOUR)
    throw new RangeError('预计达成年份超出四位日期范围。')
  const elapsed = rebirthAt === undefined ? undefined : (observedAt - rebirthAt) / DAY
  const totalDays = elapsed === undefined ? undefined : elapsed + days
  const currentPerDay = elapsed ? Number(power) / elapsed : undefined
  const futurePerDay = reached ? undefined : Number(goalPower - power) / days
  const averagePerDay = totalDays && !reached ? Number(goalPower) / totalDays : undefined
  return {
    power,
    goalPower,
    reached,
    days,
    at,
    totalDays,
    currentPerDay: Number.isFinite(currentPerDay) ? currentPerDay : undefined,
    futurePerDay: Number.isFinite(futurePerDay) ? futurePerDay : undefined,
    averagePerDay: Number.isFinite(averagePerDay) ? averagePerDay : undefined,
  }
}

// A player can ask about a level with no attribute panel yet.
export function levelTiming(s: Reading, goal: string): Timing {
  const level = parseLevel(goal)
  return timing(s, cube(level), Number(level))
}

export function calculate(s: Scenario) {
  const result = workbookBudget(s)
  const continuous = continuousLevel(result)
  const physicalCurrent = (Number(hundredths('bonus', s.current[2])) / 100) * 1.25
  // D22 references C24 even if the player supplied a D4 override.
  const physicalTarget = (Number(result.targets.bonus) / 2) * continuous
  if (![continuous, physicalCurrent, physicalTarget].every(Number.isFinite))
    throw new RangeError('属性换算超出收益表可显示范围，预算仍可按整数核对。')
  const level = s.levelOverride === undefined ? result.level : parseLevel(s.levelOverride)
  const forecast =
    s.levelOverride === undefined
      ? timing(s, result.cost, continuous)
      : timing(s, cube(level), Number(level))
  return {
    ...result,
    ...forecast,
    level,
    continuous,
    budgetLevel: result.level,
    physicalCurrent,
    physicalTarget,
  }
}

function receiptLimits(panel: Panel, targets: Panel, scope: Scope, uncapped: boolean) {
  if (!attributes.every((key) => panel[key]?.trim())) return
  const limits: Limits = {}
  for (const item of items(panel, targets, scope)) limits[item.key] = item.end
  if (uncapped) for (const key of combat) if (scope.includes(key)) limits[key] = null
  return limits
}

export function receiptBudget(
  panel: Panel,
  targets: Panel,
  quotes: readonly Quote[],
  scope: Scope = attributes,
): (Budget & { quoteIds: string[] }) | undefined {
  const limits = receiptLimits(panel, targets, scope, false)
  if (!limits) return
  const result = tradeReceipts(panel, limits, quotes)
  if (!result) return
  // A whole receipt supplies no per-item breakdown.
  return {
    cost: result.spent,
    level: minimumLevel(result.spent),
    costs: {},
    targets: result.panel,
    quoteIds: result.quoteIds,
  }
}

export function receiptPurchase(
  panel: Panel,
  targets: Panel,
  funds: bigint,
  quotes: readonly Quote[],
  scope: Scope = attributes,
  uncapped = false,
) {
  const limits = receiptLimits(panel, targets, scope, uncapped)
  if (limits) return tradeReceipts(panel, limits, quotes, funds)
}
