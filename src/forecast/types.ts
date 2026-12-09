import type { EnvironmentState } from '../domain/environments'
import type { HistoryEvent, Observation } from '../domain/history'

export interface ForecastHistory {
  observations: readonly Observation[]
  events: readonly HistoryEvent[]
}

export type ForecastMode =
  'AUTO' | 'RECENT' | 'SEGMENT_AVG' | 'HISTORICAL' | 'MANUAL_SCENARIO'
export type ModelId =
  | 'recent_theil_sen_v1'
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
  modelId: ModelId
  rateAaPerDay?: number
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
  status: 'ok' | 'stale' | 'insufficient_data' | 'invalid_input'
  asOf: number
  stale: boolean
  settings: ForecastSettings
  mode: ForecastMode
  modelId?: ModelId
  rateAaPerDay?: number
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
  targetLevel?: string
  targetPowerRaw?: string
  estimatedLevel?: string
  continuousLevel?: number
  estimatedPowerRaw?: string
  estimatedPowerAa?: string
}
