import type { AuthorPrior, PriorEvidence } from './authorPrior'
import type { EnvironmentState } from '../domain/environments'
import type { Deletion, HistoryEvent, Observation } from '../domain/history'

export interface ForecastHistory {
  observations: readonly Observation[]
  events: readonly HistoryEvent[]
  deletions?: readonly Deletion[]
}

export type ForecastMode =
  | 'AUTO'
  | 'AUTO_BASELINE'
  | 'LATEST_ADJACENT'
  | 'UNIMODAL_TAIL'
  | 'RECENT'
  | 'SEGMENT_AVG'
  | 'HISTORICAL'
  | 'MANUAL_SCENARIO'
export type ModelId =
  | 'author_adaptive_v1'
  | 'latest_interval_v1'
  | 'short_interval_median_v1'
  | 'recent_theil_sen_v1'
  | 'unimodal_tail_v1'
  | 'latest_adjacent_median_v1'
  | 'segment_average_v1'
  | 'historical_same_context_v1'
  | 'manual_scenario_v1'
export interface ForecastSettings {
  windowHours: number
  minSpanHours: number
  minPairMinutes: number
  staleHours: number
  highRiskHours: number
  highRiskLevelFactor: number
}
export const defaultForecastSettings: Readonly<ForecastSettings> =
  Object.freeze({
    windowHours: 48,
    minSpanHours: 6,
    minPairMinutes: 10,
    staleHours: 72,
    highRiskHours: 72,
    highRiskLevelFactor: 1.5,
  })
export interface ForecastOptions extends Partial<ForecastSettings> {
  /** Explicit dependency. Historical evaluators can inject only a frozen training prefix. */
  prior?: AuthorPrior
  mode?: ForecastMode
  manualRateAaPerDay?: number
  /** Optional inclusive position in source order at the cutoff millisecond. */
  through?: Pick<Observation, 'id' | 'sequence'>
}

export type ForecastQuery =
  | { kind: 'level'; level: string }
  | { kind: 'power'; powerRaw: string }
  | { kind: 'hours'; hours: number }
  | { kind: 'time'; timestamp: number }

export interface RateCandidate {
  priorEvidence?: PriorEvidence
  modelId: ModelId
  intervalRate?: { gainRaw: string; elapsedMs: number }
  rateAaPerDay?: number
  slopeAaPerDaySquared?: number
  reason: string
  observationIds: string[]
  cycleIds: string[]
  eventIds: string[]
  startAt?: number
  endAt?: number
  pairCount: number
  excludedPairCount: number
}

export interface RateEstimate {
  authorReference?: { version: string; coverage: string }
  priorEvidence?: PriorEvidence
  /** AUTO's fixed-time fit when its selection differs from the target/ETA fit. */
  timed?: RateEstimate
  intervalRate?: RateCandidate['intervalRate']
  status: 'ok' | 'stale' | 'insufficient_data' | 'invalid_input'
  asOf: number
  stale: boolean
  settings: ForecastSettings
  mode: ForecastMode
  modelId?: ModelId
  rateAaPerDay?: number
  slopeAaPerDaySquared?: number
  lastObservedAt?: number
  lastObservedLevel?: string
  lastObservationId?: string
  currentCycleId?: string
  environmentSegmentId?: string
  environment: EnvironmentState
  eventIds: string[]
  observationIds: string[]
  sourceCycleIds: string[]
  candidates: RateCandidate[]
  comparisonReason?: string
  previousComparable?: RateCandidate
  anchorUsable: boolean
  maxObservedLevel?: string
  /** Number of observations through the cutoff excluded from the selected fit. */
  excludedObservationCount: number
  warnings: string[]
}
export interface ForecastResult extends RateEstimate {
  risk: 'unknown' | 'low' | 'medium' | 'high'
  estimatedAt?: number
  etaHours?: number
  reached?: boolean
  unreachable?: boolean
  maximumLevel?: string
  targetLevel?: string
  targetPowerRaw?: string
  estimatedLevel?: string
  continuousLevel?: number
  /** Theoretical power displayed for the projected integer game level. */
  levelPowerRaw?: string
  /** Continuous-model projection, floored to whole raw units for historical replay. */
  estimatedPowerRaw?: string
  estimatedPowerAa?: string
}
