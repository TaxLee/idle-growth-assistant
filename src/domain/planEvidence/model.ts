import { attributes, type Attribute, type Panel, type Slot } from '../model'
import type { SearchResult } from '../planner'
import type { Curve } from '../abc'
export { floorScore as floor } from '../planning/economy'

export const tolerance = 5 * 60_000
export type Search = Pick<
  SearchResult,
  'origin' | 'deadline' | 'best' | 'alternatives' | 'offsets' | 'summaries' | 'cancelled'
>
export type Source = { id: string; version: number; knownAt?: number }
export type PlanStep = {
  kind: 'reset' | 'purchase'
  at: number
  end: number
  level?: string
  payout?: string
  spent: string
  balance: string
  panel: Panel
  basis?: string
  evidence: string[]
}
export type Choice = {
  offsets: number[]
  title?: string
  score?: string
  hitAt?: number
  issue?: string
}
export type Ticket = {
  version: 1
  slot: Slot
  cutoff: number
  anchorId: string
  anchor: number
  sequence: number
  level: string
  roundId: string
  environment: string
  playerId?: string
  deadline: number
  mode: 'target' | 'deadline'
  zone: string
  scope: Attribute[]
  panel: Panel
  balance: string
  targets: Panel
  overhead: number
  window?: { start: string; end: string }
  fallbackRaw?: string
  carry: boolean
  cost: 'workbook' | 'receipt'
  payout: 'cube' | 'paired' | 'unknown'
  curve?: Curve
  choices: Choice[]
  selected: number
  steps: PlanStep[]
  sources: Source[]
}
export type FrozenPlan = Ticket & { id: string; frozenAt: number; legacy?: boolean }

export function key(slot: Slot, at: number) {
  return 'plan:' + slot + ':' + at
}
export function points(value: string) {
  const [whole, fraction = ''] = value.split('.')
  return BigInt(whole + fraction.padEnd(2, '0'))
}
export function panelMatches(first: Panel, second: Panel) {
  return attributes.every(
    (k) =>
      first[k] === undefined ||
      (second[k] !== undefined && points(first[k]) === points(second[k])),
  )
}
// A complete receipt can explicitly price an increase at zero. A reset with
// neither a charge nor an increase does not require a purchase receipt.
export function includesPurchase(before: Panel, step: Pick<PlanStep, 'spent' | 'panel'>) {
  return (
    step.spent !== '0' ||
    attributes.some((k) => {
      const from = before[k],
        to = step.panel[k]
      return from !== undefined && to !== undefined && points(to) > points(from)
    })
  )
}
export function meets(panel: Panel, targets: Panel, scope: readonly Attribute[]) {
  return scope.every(
    (k) =>
      targets[k] === undefined ||
      (panel[k] !== undefined && points(panel[k]) >= points(targets[k])),
  )
}
