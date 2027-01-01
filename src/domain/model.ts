// Strings are the exchange format, including levels and all exact power readings.
export type Slot = '1' | '2' | '3'
export type Instant = { timestamp: number; precision: 'minute' | 'second'; timeZone: string }
export type Day = { date: string; precision: 'date'; timeZone: string }
export const attributes = ['exp', 'attack', 'bonus', 'crit', 'other'] as const
export type Attribute = (typeof attributes)[number]
export type Panel = Partial<Record<Attribute, string>>
export type Evidence = Partial<Record<Attribute, { text: string; value: string }>>
export type Battle = Partial<
  Record<
    'playerId' | 'playerName' | 'stageFloor' | 'observedRealm' | 'experienceCorrectionPercent',
    string
  >
>
export type ExperienceUnit =
  '原始经验' | 'K' | 'M' | 'B' | 'T' | 'AA' | 'BB' | 'CC' | 'DD' | 'EE'
export type Scenario = {
  level: string
  experiencePerMinute: string
  experienceUnit: ExperienceUnit
  rebirthAt: string
  observedAt: string
  levelOverride?: string
  experienceOverride?: string
  current: readonly string[]
  targets: readonly string[]
}
export type Reading = Partial<
  Pick<Scenario, 'rebirthAt' | 'experiencePerMinute' | 'experienceUnit'>
>
export interface Origin {
  id: string
  source: 'manual' | 'screenshot' | 'txt_import' | 'csv_import' | 'confirmed_history'
  sequence: number
  sourceFileId?: string
  sourceLine?: number
  note?: string
  firstKnownAt?: number
  editedAt?: number
  revisions?: { until: number; row: Fact }[]
}
export interface Observation extends Origin, Battle {
  time: Instant
  level: string
  confirmedFinalLevel?: string | null
  observedPanel?: Panel
  observedBalanceRaw?: string
  calculator?: Scenario
  calculatorReading?: Reading
  attributeOcr?: Evidence
  screenshotText?: string
  battleScreenshotText?: string
}
export type GrowthEvent = Origin & { time: Instant | Day } & (
    | {
        type: 'rebirth'
        time: Instant
        actualSettledPowerRaw?: string
        confirmedFinalLevel?: string | null
      }
    | { type: 'talent_change'; talentTier: string; expBonusDisplay?: string }
    | { type: 'realm_change'; realmName?: string }
    | { type: 'version_change'; gameVersion: string }
    | {
        type: 'upgrade'
        upgradeName: string
        costPowerRaw?: string
        rebirthId?: string
        before?: Panel
        after?: Panel
        beforeMeasurement?: { asOf: number; observationId: string }
      }
  )
export type Fact = Observation | GrowthEvent
export type Deletion = Pick<Origin, 'id' | 'source' | 'sourceFileId' | 'sourceLine'> & {
  kind: 'observation' | 'event'
  deletedAt?: number
  row?: Fact
}
export type Source = {
  id: string
  format: 'txt' | 'csv'
  timeZone: string
  rawText: string
  fileName?: string
  matches?: { observationId: string; recordId: string; line: number }[]
}
export type Phase = 'beforeSettlement' | 'afterSettlement' | 'afterPurchase'
export type Balance = {
  id: string
  eventId: string
  phase: Phase
  source: 'manual'
  versions: { knownAt: number; time: Instant; powerRaw: string | null }[]
}
export interface History {
  observations: Observation[]
  events: GrowthEvent[]
  deletions: Deletion[]
  settings: { timeZone: string }
}
export interface Archive extends History {
  sources: Source[]
  aliases: { id: string; recordId: string }[]
  balances: Balance[]
  workspace: { id: string; value: string }[]
  planTrials: unknown[]
  forecastChecks: unknown[]
  validationRuns: unknown[]
  historyRevision?: number
}
export type LedgerHistory = History & Pick<Archive, 'balances'>

// Native records are kept alongside legacy frozen evidence, never projected onto it.
export type Entry = {
  id: string
  kind: 'validation' | 'check' | 'plan'
  createdAt: number
  payload: string
}
export interface Journal extends Archive {
  drafts: Record<string, string>
  entries: Entry[]
}
export interface Snapshot {
  slot: Slot
  revision: number
  generation: number
  // Local control metadata only. Never part of an exported journal.
  restoredFrom?: number
  data: Journal
  editRevision?: number
  backedUpAt?: number
  changedAt?: number
}
export function blank(timeZone = 'Asia/Shanghai'): Journal {
  return {
    settings: { timeZone },
    observations: [],
    events: [],
    deletions: [],
    balances: [],
    aliases: [],
    sources: [],
    workspace: [],
    planTrials: [],
    forecastChecks: [],
    validationRuns: [],
    drafts: {},
    entries: [],
  }
}
export interface Point {
  id: string
  at: number
  level: string
  power: bigint
  sequence: number
  synthetic: boolean
  observation?: Observation
  event?: GrowthEvent
  round: number
  segment: number
  contextId?: string
  /** Last change that also prevents sharing a rate shape across realms. */
  shapeBoundary?: string
  /** Last explicit realm change or switch between known realms. Runtime only. */
  realmChangeId?: string
  evidenceSegment?: number
  upgradeId?: string
  talentDisplay?: string
  environment?: string
  uncertain?: boolean
  realm?: string
  talent?: string
  version?: string
}
export interface Round {
  number: number
  points: Point[]
  start?: number
  end?: number
  finalLevel?: string
  confirmed?: boolean
  rebirth?: GrowthEvent
  declined: boolean
}
export interface Interval {
  from: Point
  to: Point
  elapsed: number
  delta: bigint
  perHour?: number
  issue?: 'decline' | 'environment' | 'zero' | 'short' | 'slowdown'
}
export interface Timeline {
  asOf: number
  points: Point[]
  rounds: Round[]
  intervals: Interval[]
  current?: Round
  latest?: Point
  mistakes: Interval[]
  mixedPlayers: boolean
  environmentChanged?: boolean
  currentRealm?: string
  currentTalent?: string
  currentTalentDisplay?: string
  futureObservations?: { count: number; firstId: string }
  currentUncertain?: boolean
}
