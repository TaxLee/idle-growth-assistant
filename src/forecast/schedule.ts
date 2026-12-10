// Schedule offsets and durations are integer milliseconds from the last observation.
// A reset settles at its start. Its purchase completes after the operation, within
// the same playable window. Growth resumes only then. All money is raw bigint.
import { atGoals, combatFields, type Goals } from '../domain/attributeBudget'
import type { AttributePanel } from '../domain/history'

export type Objective = { kind: 'deadline' } | { kind: 'target'; goals: Goals }
export type Window = { start: number; end: number }
export type SamplePoint = { id: string; time: number; level: string }
export type Growth = {
  samples?: { label: string; points: SamplePoint[] }[]
  level?: bigint
  basis: string
  ids: string[]
  warning?: string
}
export type Purchase = {
  panel: AttributePanel
  balance: bigint
  spent: bigint
  ids: string[]
  warning?: string
  trades?: {
    id: string
    cost: bigint
    after: AttributePanel
    balance: bigint
  }[]
}
export type Threshold = { raw?: bigint; level?: bigint; label: string }
export type GrowthQuery = {
  panel: AttributePanel
  startLevel: bigint
  age?: number
  elapsed: number
  observed: boolean
  fromReset: boolean
}
export interface ScheduleModel {
  anchor: number
  age?: number
  level: bigint
  panel: AttributePanel
  balance: bigint
  context: string
  horizon: number
  overhead: number
  windows: Window[]
  objective: Objective
  grow(q: GrowthQuery): Growth
  settle(
    panel: AttributePanel,
    level: bigint,
  ): { raw?: bigint; basis: string; ids: string[] }
  buy(panel: AttributePanel, funds: bigint): Purchase | undefined
  threshold(panel: AttributePanel, funds: bigint, goal?: Goals): Threshold
}
export type Round = {
  start: number
  end: number
  startLevel?: bigint
  age?: number
  growthMs: number
  operationMs: number
  purchaseAt?: number
  growth: Growth
  before: AttributePanel
  opening: bigint
  settlement?: ReturnType<ScheduleModel['settle']>
  purchase?: Purchase
  residual: boolean
}
export type Simulation = {
  offsets: number[]
  status: 'complete' | 'unsupported' | 'illegal'
  rows: Round[]
  initialPurchase?: Purchase & {
    at: number
    beforeGrowth: Growth
    opening: bigint
    before: AttributePanel
  }
  panel: AttributePanel
  balance: bigint
  reachedAt?: number
  reason?: string
  threshold?: Threshold
}
export const floorStat = (p: AttributePanel) =>
  combatFields.map((k) => BigInt(p[k]!)).reduce((a, b) => (a < b ? a : b))
export const equalGoals = (v: bigint): Goals => ({
  attack: v,
  crit: v,
  bonus: v,
})
export function legalReset(m: ScheduleModel, offset: number) {
  return (
    Number.isSafeInteger(offset) &&
    offset >= 0 &&
    offset + m.overhead <= m.horizon &&
    m.windows.some((w) => offset >= w.start && offset + m.overhead <= w.end)
  )
}

export function simulateSchedule(
  m: ScheduleModel,
  offsets: readonly number[],
  endAt: 'horizon' | 'firstHit' = 'horizon',
  roundModel: (index: number) => ScheduleModel = () => m,
): Simulation {
  const result: Simulation = {
    offsets: [...offsets],
    status: 'complete',
    rows: [],
    panel: m.panel,
    balance: m.balance,
  }
  if (
    offsets.some(
      (t, i) =>
        !legalReset(roundModel(i), t) ||
        (i > 0 && t <= offsets[i - 1] + roundModel(i - 1).overhead),
    )
  ) {
    return {
      ...result,
      status: 'illegal',
      reason:
        '首转可立即执行。之后每轮须有正成长时间，操作全程须在可操作时段及期限内。',
    }
  }
  const target = m.objective.kind === 'target' ? m.objective.goals : undefined
  function reached(offset: number) {
    if (target && atGoals(result.panel, target))
      result.reachedAt ??= m.anchor + offset
    return result.reachedAt !== undefined
  }
  if (reached(0) && endAt === 'firstHit') return result
  function unavailable(reason: string) {
    result.status = 'unsupported'
    result.reason = reason
    result.threshold = m.threshold(result.panel, result.balance, target)
    return result
  }

  let start = 0,
    ready = 0,
    startLevel: bigint | undefined = m.level,
    age = m.age
  const playable = m.windows.reduce<number | undefined>((earliest, w) => {
    const opening = Math.max(0, w.start)
    if (opening > Math.min(m.horizon, w.end)) return earliest
    return Math.min(earliest ?? Infinity, opening)
  }, undefined)
  // At a coincident reset use a single combined basket, except when opening
  // cash can finish the target before the reset operation even starts.
  if (playable !== undefined) {
    const direct = m.buy(result.panel, result.balance)
    const funded = direct && target && atGoals(direct.panel, target)
    const changed =
      direct &&
      Object.entries(direct.panel).some(
        ([k, v]) => m.panel[k as keyof AttributePanel] !== v,
      )
    if (offsets[0] !== playable && !direct)
      return unavailable('起始加点缺少一致的费用依据。')
    if (direct && changed && (funded || offsets[0] !== playable)) {
      const beforeGrowth: Growth =
        playable === 0
          ? { level: m.level, basis: '最后实测等级', ids: [] }
          : m.grow({
              panel: m.panel,
              startLevel: m.level,
              age: m.age,
              elapsed: playable,
              observed: true,
              fromReset: false,
            })
      result.initialPurchase = {
        ...direct,
        at: m.anchor + playable,
        beforeGrowth,
        before: m.panel,
        opening: m.balance,
      }
      result.panel = direct.panel
      result.balance = direct.balance
      if (reached(playable) && endAt === 'firstHit') return result
      ready = start = playable
      startLevel = beforeGrowth.level
      if (age !== undefined) age += playable
    }
  }
  function advance(end: number, residual: boolean) {
    const m = roundModel(result.rows.length)
    const elapsed = end - ready
    const first = result.rows.length === 0
    const growth: Growth =
      startLevel === undefined
        ? { basis: '购买时等级未知', ids: [], warning: '请在购买时补记等级。' }
        : elapsed === 0
          ? first && result.initialPurchase
            ? result.initialPurchase.beforeGrowth
            : {
                level: startLevel,
                basis: first ? '最后实测等级' : '重置为 1 级',
                ids: [],
              }
          : m.grow({
              panel: result.panel,
              startLevel,
              age,
              elapsed,
              observed: first && !result.initialPurchase,
              fromReset: !first,
            })
    const row: Round = {
      start: m.anchor + start,
      end: m.anchor + end,
      age: age === undefined ? undefined : age + end - start,
      startLevel,
      growthMs: elapsed,
      operationMs: residual ? 0 : m.overhead,
      growth,
      before: result.panel,
      opening: result.balance,
      residual,
    }
    result.rows.push(row)
    if (residual) return
    if (growth.level === undefined)
      return unavailable(growth.warning ?? '缺少该轮龄、该面板的成长随访。')
    const settlement = m.settle(result.panel, growth.level)
    row.settlement = settlement
    if (settlement.raw === undefined) return unavailable(settlement.basis)
    const purchase = m.buy(result.panel, result.balance + settlement.raw)
    if (!purchase) return unavailable('缺少这次面板变化的费用依据。')
    row.purchase = purchase
    row.purchaseAt = m.anchor + end + m.overhead
    result.panel = purchase.panel
    result.balance = purchase.balance
    start = end
    ready = end + m.overhead
    age = 0
    startLevel = 1n
    reached(ready)
  }
  for (const offset of offsets) {
    advance(offset, false)
    if (
      result.status !== 'complete' ||
      (endAt === 'firstHit' && result.reachedAt !== undefined)
    )
      return result
  }
  if (!offsets.length || ready < m.horizon) advance(m.horizon, true)
  return result
}
