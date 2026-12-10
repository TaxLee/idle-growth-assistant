import { integerCubeRoot } from '../domain/power'
import { tailPowerCurve } from './legacy'
// Immutable, JSON-safe forecast ticket. Only actual history supplies follow-up.
import { combatFields, type Goals } from '../domain/attributeBudget'
import type { AttributePanel } from '../domain/history'
import type { PlanningFacts } from './planningFacts'
import type { ScheduleModel, Simulation } from './schedule'
import { floorStat } from './schedule'
import type { PlanOptions } from './scheduleModel'

export const planVersion = '日程留后验证 1'
export const terminalRule = '截止前完成购买／首次购齐'
export const timeTolerance = 5 * 60000
export type Candidate = {
  offsets: number[]
  floor: string
  hit?: number // elapsed milliseconds
  direct?: boolean
  complete: boolean
}
export type TrialStep = {
  offset: number
  elapsed: number
  start: string
  level: string
  baselineLevel?: string
  settled: string
  spent: string
  balance: string
  before: AttributePanel
  after: AttributePanel
  basis: string
  ids: string[]
}
export interface TrialContext {
  slot: string
  revision: number
  cutoff: number
  anchor: number
  anchorId: string
  level: string
  age?: number
  panel: AttributePanel
  balance: string
  environment?: string
  context: string
  horizon: number
  overhead: number
  zone: string
  daily?: [string, string]
  cost: PlanOptions['cost']
  payout: PlanOptions['payout']
  fallback?: string
  priority: { exp?: string; other?: string }
  goals?: Record<keyof Goals, string>
  model: typeof planVersion
  terminal: typeof terminalRule
}
export interface TrialDraft extends TrialContext {
  candidates: Candidate[]
  selected: number
  steps: TrialStep[]
  initialSpend?: string
  initialAt?: number
  // Version stamps for records used at fit time (including balance versions).
  sources: { id: string; known: number | null }[]
}
export interface PlanTrial extends TrialDraft {
  id: string
  frozenAt: number
}

export function trialContext(
  m: ScheduleModel,
  o: PlanOptions,
  facts: PlanningFacts,
  origin: Pick<TrialContext, 'slot' | 'revision' | 'cutoff' | 'anchorId'>,
): TrialContext {
  return {
    ...origin,
    model: planVersion,
    terminal: terminalRule,
    anchor: m.anchor,
    age: m.age,
    level: String(m.level),
    panel: m.panel,
    balance: String(m.balance),
    environment: facts.environment,
    context: m.context,
    horizon: m.horizon,
    overhead: m.overhead,
    zone: o.zone,
    daily: o.daily,
    cost: o.cost,
    payout: o.payout,
    fallback: o.fallbackRawPerDay?.toString(),
    priority: {
      exp: o.priority.exp?.toString(),
      other: o.priority.other?.toString(),
    },
    goals:
      o.objective.kind === 'target'
        ? {
            attack: String(o.objective.goals.attack),
            crit: String(o.objective.goals.crit),
            bonus: String(o.objective.goals.bonus),
          }
        : undefined,
  }
}
export function candidate(p: Simulation, anchor: number): Candidate {
  return {
    offsets: p.offsets,
    floor: String(floorStat(p.panel)),
    hit: p.reachedAt === undefined ? undefined : p.reachedAt - anchor,
    direct:
      (p.initialPurchase &&
        p.reachedAt === p.initialPurchase.at &&
        !p.rows.length) ||
      undefined,
    complete: p.status === 'complete',
  }
}

export function trialDraft(
  c: TrialContext,
  candidates: Candidate[],
  p: Simulation,
  facts: PlanningFacts,
  trainingIds: string[],
  carriedRate?: number,
): TrialDraft {
  const selected = candidates.findIndex(
    (x) => x.offsets.join() === p.offsets.join(),
  )
  if (selected < 0 || !candidates[selected].complete)
    throw Error('请选择本次搜索已算完的日程。')
  const baseline =
    carriedRate === undefined ? undefined : tailPowerCurve(carriedRate, 0)
  const steps = p.rows.flatMap((r) =>
    r.residual || !r.purchase || r.settlement?.raw === undefined
      ? []
      : [
          {
            offset: r.end - c.anchor,
            elapsed: r.growthMs,
            start: String(r.startLevel),
            level: String(r.growth.level),
            baselineLevel:
              r.startLevel !== undefined && baseline
                ? String(
                    integerCubeRoot(
                      r.startLevel ** 3n + baseline.gainRaw(r.growthMs),
                    ),
                  )
                : undefined,
            settled: String(r.settlement.raw),
            spent: String(r.purchase.spent),
            balance: String(r.purchase.balance),
            before: r.before,
            after: r.purchase.panel,
            basis: r.growth.basis,
            ids: [
              ...new Set([
                ...r.growth.ids,
                ...r.settlement.ids,
                ...r.purchase.ids,
              ]),
            ],
          },
        ],
  )
  const used = new Set([
    c.anchorId,
    ...trainingIds,
    ...steps.flatMap((r) => r.ids),
    ...(p.initialPurchase?.ids ?? []),
    ...Object.values(facts.sources).map((s) => s.id),
    ...facts.balanceEvidence.map((s) => s.id),
  ])
  const sources = [...facts.timeline.obs, ...facts.timeline.known]
    .filter((r) => used.has(r.id))
    .map((r) => ({ id: r.id, known: r.editedAt ?? r.firstKnownAt ?? null }))
  for (const b of facts.balanceEvidence)
    if (!sources.some((r) => r.id === b.id))
      sources.push({ id: b.id, known: b.knownAt ?? null })
  return {
    ...c,
    candidates,
    selected,
    steps,
    sources,
    initialAt: p.initialPurchase?.at,
    initialSpend: p.initialPurchase?.spent.toString(),
  }
}

// A deliberately local transfer stratum: stable side attributes, same ten-point
// combat bands, and the exact three remaining distances. Absolute costs and
// goals are still recomputed for every current candidate.
export function panelBand(p: AttributePanel) {
  if (
    p.exp === undefined ||
    p.other === undefined ||
    combatFields.some((k) => p[k] === undefined)
  )
    return
  return [
    p.exp,
    p.other,
    ...combatFields.map((k) => String(BigInt(p[k]!) / 10n)),
  ].join('/')
}
export function compatible(a: TrialContext, b: TrialContext) {
  const distance = (c: TrialContext) =>
    c.goals &&
    combatFields.map((k) => {
      const d = BigInt(c.goals![k]) - BigInt(c.panel[k]!)
      return String(d > 0n ? d : 0n)
    })
  return (
    a.slot === b.slot &&
    a.environment !== undefined &&
    a.environment === b.environment &&
    a.context === b.context &&
    a.model === b.model &&
    a.terminal === b.terminal &&
    a.horizon === b.horizon &&
    a.overhead === b.overhead &&
    a.cost === b.cost &&
    a.payout === b.payout &&
    a.fallback === b.fallback &&
    a.zone === b.zone &&
    a.daily?.join() === b.daily?.join() &&
    a.priority.exp === b.priority.exp &&
    a.priority.other === b.priority.other &&
    panelBand(a.panel) !== undefined &&
    panelBand(a.panel) === panelBand(b.panel) &&
    combatFields.every((k) => {
      const x = BigInt(a.panel[k]!),
        y = BigInt(b.panel[k]!)
      return 100n * (x > y ? x - y : y - x) <= 2n * (x < y ? x : y)
    }) &&
    distance(a)?.join() === distance(b)?.join()
  )
}
