import {
  atGoals,
  budgetFor,
  cubePayout,
  payoutAt,
  payoutLevel,
  requiredPayout,
  samePanel,
  type Goals,
  type Prices,
  type Spending,
} from '../domain/attributeBudget'
import type { AttributePanel } from '../domain/history'
import { integerCubeRoot } from '../domain/power'
import { pairedCurve, type PlanningFacts } from './planningFacts'
import { bracketedPower } from './multiRound'
import { projectForecast } from './predict'
import type { RateEstimate } from './types'

export type PayoutSource = 'cube' | 'paired' | 'unknown'

function curveFor(
  facts: PlanningFacts,
  panel: AttributePanel,
  source: PayoutSource,
) {
  if (source === 'cube') return cubePayout
  if (source === 'paired') return pairedCurve(facts, panel)?.curve
}

function historicalSegments(facts: PlanningFacts) {
  const { grouping } = facts.timeline
  if (
    facts.environment === undefined ||
    facts.timeline.context.uncertain ||
    !facts.timeline.context.state.realmName
  )
    return []
  const cycles = new Map(grouping.cycles.map((c) => [c.id, c]))
  const declines = new Set(grouping.suggestions.map((s) => s.afterId))
  return grouping.segments.flatMap((s) => {
    const c = cycles.get(s.cycleId)!
    if (
      c.status !== 'completed' ||
      c.startTime === undefined ||
      c.observations.some((o) => declines.has(o.id)) ||
      s.uncertain ||
      !s.state.realmName
    )
      return []
    const points = s.observations.flatMap((row) => {
      const p = facts.measured.get(row.id)
      return p && p.environment === facts.environment ? [p] : []
    })
    return points.length ? [{ id: c.id, start: c.startTime, points }] : []
  })
}
type Segments = ReturnType<typeof historicalSegments>

// Choose an actual observed age closest to half the one-reset ETA. Reserve that
// duration for the next round. The split is a comparison, never an optimum.
function earlyOffsets(segments: Segments, horizon: number) {
  const candidates = segments
    .flatMap((s) =>
      s.points.map((p) => ({
        age: p.row.time.timestamp - s.start,
        row: p.row,
        cycle: s.id,
      })),
    )
    .filter((c) => c.age > 0 && c.age < horizon)
    .sort(
      (a, b) =>
        Math.abs(a.age - horizon / 2) - Math.abs(b.age - horizon / 2) ||
        a.age - b.age,
    )
  const selected = candidates[0]
  return [
    { wait: 0, basis: undefined },
    ...(selected ? [{ wait: horizon - selected.age, basis: selected }] : []),
  ]
}
export function sameAgeEvidence(
  segments: Segments,
  panel: AttributePanel,
  age: number,
) {
  const byCycle = new Map<
    string,
    {
      cycle: string
      left: Segments[number]['points'][number]
      right: Segments[number]['points'][number]
      level: bigint
      raw: bigint
    }
  >()
  for (const seg of segments) {
    const at = seg.start + age
    const left = seg.points.findLast((p) => p.row.time.timestamp <= at)
    if (!left) continue
    const right =
      left.row.time.timestamp === at
        ? left
        : seg.points.find((p) => p.row.time.timestamp > at)
    if (
      !right ||
      !samePanel(left.panel, panel) ||
      !samePanel(right.panel, panel)
    )
      continue
    const raw = bracketedPower(left.row, right.row, at)
    byCycle.set(seg.id, {
      cycle: seg.id,
      left,
      right,
      raw,
      level: integerCubeRoot(raw),
    })
  }
  return [...byCycle.values()]
}

export function compareAttributePlans(
  facts: PlanningFacts,
  rate: RateEstimate,
  goals: Goals,
  priority: Spending,
  costSource: Prices['kind'],
  payout: PayoutSource,
) {
  const { panel, balance } = facts
  if (atGoals(panel, goals)) return { kind: 'reached' as const }
  const prices: Prices =
    costSource === 'workbook'
      ? { kind: 'workbook' }
      : { kind: 'receipt', quotes: facts.quotes }
  const budget = budgetFor(panel, goals, priority, prices)
  if (!budget) return { kind: 'missing' as const }
  if (balance === undefined) return { kind: 'balance' as const, budget }
  const direct = budget.buy(balance)
  const funding = requiredPayout(budget.cost, balance)
  if (!funding) return { kind: 'direct' as const, direct, budget }
  const curve = curveFor(facts, panel, payout)
  const anchor = rate.lastObservedAt
  // A later receipt or environment change cannot be spent at an earlier level.
  const observed =
    rate.lastObservedLevel === undefined
      ? undefined
      : BigInt(rate.lastObservedLevel)
  const level =
    curve?.last !== undefined && observed !== undefined && observed > curve.last
      ? undefined
      : payoutLevel(funding, curve)
  const settlingAt =
    level !== undefined && observed !== undefined
      ? observed > level
        ? observed
        : level
      : undefined
  const singlePayout =
    settlingAt === undefined ? undefined : payoutAt(settlingAt, curve)
  const eta =
    anchor !== undefined &&
    rate.anchorUsable &&
    level !== undefined &&
    singlePayout !== undefined
      ? projectForecast(rate, { kind: 'level', level: String(level) })
      : undefined
  const horizon =
    eta?.estimatedAt !== undefined && anchor !== undefined
      ? eta.estimatedAt - anchor
      : undefined
  const single =
    singlePayout === undefined ? undefined : budget.buy(balance + singlePayout)
  const segments = historicalSegments(facts)
  const early =
    horizon !== 0 &&
    rate.anchorUsable &&
    anchor !== undefined &&
    observed !== undefined &&
    (horizon !== undefined || payoutAt(observed, curve) !== undefined)
      ? earlyOffsets(segments, horizon ?? 0).map(({ wait, basis }) => {
          const timed =
            wait === 0
              ? undefined
              : projectForecast(rate, {
                  kind: 'time',
                  timestamp: anchor + wait,
                })
          const firstLevel =
            wait === 0
              ? observed
              : timed?.estimatedLevel
                ? BigInt(timed.estimatedLevel)
                : undefined
          const firstRaw =
            firstLevel === undefined ? undefined : payoutAt(firstLevel, curve)
          const purchase =
            firstRaw === undefined ? undefined : budget.buy(balance + firstRaw)
          const reached = !!purchase && atGoals(purchase.panel, goals)
          const remaining =
            !purchase || reached
              ? undefined
              : budgetFor(purchase.panel, goals, priority, prices)
          const finalRaw =
            purchase && remaining
              ? requiredPayout(remaining.cost, purchase.balance)
              : undefined
          const finalPairs =
            payout === 'paired' && purchase && !reached
              ? pairedCurve(facts, purchase.panel)
              : undefined
          const finalCurve = payout === 'cube' ? cubePayout : finalPairs?.curve
          const finalLevel =
            finalRaw === undefined
              ? undefined
              : payoutLevel(finalRaw, finalCurve)
          const catchUpPayout =
            finalLevel === undefined
              ? undefined
              : payoutAt(finalLevel, finalCurve)
          const catchUpPurchase =
            catchUpPayout === undefined || !purchase || !remaining
              ? undefined
              : remaining.buy(purchase.balance + catchUpPayout)
          const age = horizon === undefined ? undefined : horizon - wait
          const evidence =
            purchase && !reached && age !== undefined
              ? sameAgeEvidence(segments, purchase.panel, age)
              : []
          const powers = evidence
            .map((e) => e.raw)
            .sort((a, b) => (a < b ? -1 : Number(a > b)))
          const count = powers.length
          const medianLevel =
            count < 2
              ? undefined
              : integerCubeRoot(
                  (powers[Math.floor((count - 1) / 2)] +
                    powers[Math.floor(count / 2)]) /
                    2n,
                )
          return {
            wait,
            basis,
            timed,
            firstLevel,
            firstRaw,
            purchase,
            reached,
            age,
            finalRaw,
            finalLevel,
            finalPairs,
            catchUpPayout,
            catchUpPurchase,
            medianLevel,
            evidence,
          }
        })
      : []
  return {
    kind: 'wait' as const,
    direct,
    budget,
    funding,
    level,
    eta,
    horizon,
    settlingAt,
    singlePayout,
    single,
    early,
  }
}
