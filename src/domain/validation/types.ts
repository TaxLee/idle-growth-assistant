import type { Curve } from '../abc'
import type { Entry, History } from '../model'

export const models = ['M0', 'M1', 'M2', 'M3', 'M4'] as const
export type Model = (typeof models)[number]
export type Base = 'M0' | 'M1' | 'M2'
export type Goal = { source: '手填' | '计算器' | '未设置'; level?: string }
export type Target = { rank: number; player: boolean; level: string }
export type Eta = Record<Model, number | null>
export type Weights = { M3: number; M4: number }
export type Learning = { ms: number; predicted: number[]; loss: number[] }
export type Edge = Learning & { from: string; to: string; issued: number }
export type Calibration = {
  factor: number | null
  reason: string
  samples: { cycle: string; ratio: number; missingTalent: boolean }[]
}
export type Evidence = [id: string, version: number, knownAt: number | null]
export interface Frozen {
  version: 'eta-1.0'
  mode: 'saved' | 'replay'
  origin: string
  cycle: string
  round: number
  sequence: number
  at: number
  issued: number
  level: string
  context: string
  players: string[]
  inputs: Evidence[]
  policy: string
  reason: string
  curves: Partial<Record<Base | 'timed', Curve>>
  weights: Weights
  edges: Edge[]
  calibration: Calibration
  goal: Goal
  goalStatus: string
  targets: (Target & { eta: Eta })[]
}

export type Bracket = {
  left: number
  right: number
  leftLevel: string
  rightLevel: string
  actual: number | null
}
export type Grade = {
  model: Model
  eta: number | null
  status: string
  errorMs: number | null
  outsideMs: number | null
}
export type Scored = Target & {
  origin: number
  round: number
  bracket: Bracket | null
  basis: string
  usable: boolean
  scores: Grade[]
}
export type Horizon = '下一条' | 6 | 12 | 24
export type LevelResult = {
  hours: Horizon
  when?: number
  actual: string | null
  status: string
  scores: { model: Model; estimated: string | null; error: string | null }[]
}
export interface OriginResult {
  origin: number
  round: number
  at: number
  issued: number
  level: string
  goal: Goal
  goalStatus: string
  weights: Weights
  policy: string
  reason: string
  calibration: { factor: number | null; reason: string; count: number; missing: number }
  learning: Learning[]
  targets: Scored[]
  levels: LevelResult[]
}
export type Statistics = {
  model: Model
  total: number
  outputs: number
  count: number
  outputRate: number | null
  scoreRate: number | null
  missingWithFollowup: number
  origins: number
  intervals: number
  rounds: number
  maeMs: number | null
  medianMs: number | null
  maxMs: number | null
  intervalMaeMs: number | null
  roundMaeMs: number | null
  early: number
  late: number
  inBracket: number
  inBracketRate: number | null
  outsideMs: number | null
  reasons: Record<string, number>
}
export type Paired = {
  model: Model
  count: number
  maeMs: number | null
  m1MaeMs: number | null
  better: number
  worse: number
  tied: number
}
export type Summary = {
  all: Statistics[]
  common: Statistics[]
  paired: Paired[]
  player: Statistics[]
  milestones: { rank: number; all: Statistics[] }[]
  byRound: { round: number; all: Statistics[] }[]
  levels: {
    hours: Horizon
    models: { model: Model; count: number; mae: number | null; powerMaeAa: number | null }[]
  }[]
}
export type Mode = 'saved' | 'replay'
export type ValidationReport = {
  format: 'idle-growth-eta-report'
  version: 'eta-1.0'
  mode: '提前保存' | '历史回放'
  asOf: number
  origins: OriginResult[]
  summary: Summary
}
export type ValidationFilter = {
  round?: number
  target?: 'all' | 'player' | 'milestone' | 1 | 2 | 3
}
export type ValidationRequest = {
  history: History & { validationRuns?: unknown[] }
  asOf: number
  entries: Entry[]
  mode: Mode
}
export type ValidationResponse = { report: ValidationReport } | { error: string }
