import type { LedgerHistory, Attribute, Panel, Timeline } from '../model'
import type { Options } from '../forecast'
import type { Quote } from '../workbook'

/** Input is a scenario. The caller resolves ledger evidence before using calculator drafts. */
export interface PlanInput {
  panel: Panel
  targets: Panel
  scope?: readonly Attribute[]
  balance?: string
  archive?: LedgerHistory
  panels?: Readonly<Record<string, Panel>>
  opening?: Readonly<Record<string, { panel: Panel; ids: string[] }>>
  cost?: 'workbook' | 'receipt'
  quotes?: readonly Quote[]
  payout?: 'cube' | 'unknown' | 'paired'
  settlements?: readonly {
    id: string
    level: string
    amount: bigint
    panel: Panel
    proof: { at: number; knownAt?: number }
  }[]
}

export interface ScheduleInput extends PlanInput {
  mode: 'target' | 'deadline'
  days: number
  zone: string
  window?: { start: string; end: string }
  overheadMinutes?: number
  intervals?: string
  fallbackRaw?: string
  /** Set false to leave missing segments unknown instead of carrying a measured rate. */
  carry?: boolean
}

export interface Step {
  kind: 'purchase' | 'reset' | 'tail'
  at: number
  end: number
  activeMs: number
  panel: Panel
  balance: string
  spent: string
  payout?: string
  level?: string
  power?: string
  basis?: string
  evidence: string[]
}
export interface Candidate {
  title: string
  offsets: number[]
  steps: Step[]
  panel: Panel
  balance: string
  hitAt?: number
  score?: string
  issue?: string
  required?: string
  minimum?: string
  reference?: string
  catchUp?: Step
  ageMs?: number
}
export interface SearchResult {
  origin: number
  deadline: number
  evaluated: number
  scored: number
  ties: number
  /** First distinct score below the leaders, expressed as a gap in points or milliseconds. */
  runnerUpGap?: string
  exhaustive: boolean
  gridStepMs?: number
  singleResetAt?: number
  warnings: string[]
  offsets: number[][]
  summaries?: Pick<Candidate, 'score' | 'hitAt' | 'issue'>[]
  alternatives: Candidate[]
  best?: Candidate
  cancelled?: boolean
}
export type PlanRequest = { line: Timeline; input: ScheduleInput }
export type PlanReply = { result: SearchResult } | { error: string }
export interface Factors {
  growth?: number
  payout?: number
  cost?: number
}

export interface BudgetPlan {
  cost: bigint
  costs: Partial<Record<Attribute, bigint>>
  targets: Panel
  gap: bigint
  /** Historical support is distinct from a threshold still reachable this round. */
  payoutRange?: { first: bigint; last: bigint; threshold?: bigint }
  level?: bigint
  at?: number
  reached: boolean
  affordable: boolean
  warnings: string[]
  early: Candidate[]
}

export interface RoundInput {
  hours: number
  schedule: 'auto' | 'historical' | 'fixed'
  growth: 'auto' | 'historical' | 'current_rate' | 'manual'
  target?: string
  extend?: boolean
  firstHours?: number
  roundHours?: number
  overheadHours?: number
  /** Preserve the decimal string for rates that cannot round-trip as a number. */
  manualRateAaPerDay?: number | string
  current?: Options
  budgetRaw?: string
}
export interface RoundRow {
  round: number
  at: number
  phase: 'before-reset' | 'reset' | 'pause' | 'horizon'
  activeMs: number
  level?: string
  power?: bigint
  basis: string
  evidence: string[]
}
export interface RoundResult {
  rows: RoundRow[]
  resets: number
  horizon: number
  carriedRate?: number
  history?: { limitMs: number; rounds: number[] }
  total?: bigint
  retained?: bigint
  difference?: bigint
  fundedAt?: number
  shortfall?: bigint
  warnings: string[]
  basis: string
}
