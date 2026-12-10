import type { AttributeOcrEvidence } from './calculatorMeasurement'
import type { WorkbookScenario } from './workbookScenario'
export const defaultTimeZone = 'Asia/Shanghai'

export interface SourceFile {
  id: string
  format: 'txt' | 'csv'
  timeZone: string
  matches?: { observationId: string; recordId: string; line: number }[]
  rawText: string
  fileName?: string
}

export interface Provenance {
  id: string
  sequence: number
  source:
    'manual' | 'screenshot' | 'txt_import' | 'csv_import' | 'confirmed_history'
  sourceFileId?: string
  sourceLine?: number
  revisions?: { until: number; row: HistoryRecord }[]
  firstKnownAt?: number
  editedAt?: number
  note?: string
}

export interface Instant {
  precision: 'minute' | 'second'
  timestamp: number
  timeZone: string
}

export interface CalendarDate {
  precision: 'date'
  date: string
  timeZone: string
}

export type CalculatorReading = Partial<
  Pick<WorkbookScenario, 'rebirthAt' | 'experiencePerMinute' | 'experienceUnit'>
>

export interface Observation extends Provenance {
  /** On a level-1 boundary, null records an explicit skip. */
  confirmedFinalLevel?: string | null
  calculatorReading?: CalculatorReading
  attributeOcr?: AttributeOcrEvidence
  observedPanel?: AttributePanel
  observedBalanceRaw?: string
  calculator?: WorkbookScenario
  observedRealm?: string
  screenshotText?: string
  time: Instant
  level: string
}

export const panelFields = ['exp', 'attack', 'bonus', 'crit', 'other'] as const
export type AttributePanel = Partial<
  Record<(typeof panelFields)[number], string>
>
export type BalancePhase =
  'beforeSettlement' | 'afterSettlement' | 'afterPurchase'

// Each reading inherits the exact event time and its position in source order.
// A null version withdraws the reading while retaining earlier known versions.
export interface BalanceObservation {
  id: string
  eventId: string
  phase: BalancePhase
  source: 'manual'
  versions: { knownAt: number; time: Instant; powerRaw: string | null }[]
}

type EventBase = Provenance & { time: Instant | CalendarDate }
export type HistoryEvent =
  | (Provenance & {
      time: Instant
      type: 'rebirth'
      actualSettledPowerRaw?: string
      confirmedFinalLevel?: string | null
    })
  | (EventBase & { type: 'realm_change'; realmName?: string })
  | (EventBase & {
      type: 'talent_change'
      talentTier: string
      expBonusDisplay?: string
    })
  | (EventBase & { type: 'version_change'; gameVersion: string })
  | (EventBase & {
      type: 'upgrade'
      upgradeName: string
      costPowerRaw?: string
      rebirthId?: string
      beforeMeasurement?: { observationId: string; asOf: number }
      before?: AttributePanel
      after?: AttributePanel
    })

export type HistoryRecord = Observation | HistoryEvent
export type Deletion = Pick<
  Provenance,
  'id' | 'source' | 'sourceLine' | 'sourceFileId'
> & {
  kind: 'observation' | 'event'
  deletedAt?: number
  row?: HistoryRecord
}

export interface RecordAlias {
  id: string
  recordId: string
}

export interface Settings {
  timeZone: string
}

export function compareTimed(
  a: { time: Instant; sequence: number; id: string },
  b: { time: Instant; sequence: number; id: string },
) {
  return (
    a.time.timestamp - b.time.timestamp ||
    a.sequence - b.sequence ||
    (a.id < b.id ? -1 : Number(a.id > b.id))
  )
}

export function knownRealmChange(): HistoryEvent {
  return {
    id: 'confirmed-history:2026-10-19:realm',
    type: 'realm_change',
    source: 'confirmed_history',
    sequence: 0,
    realmName: '遗忘 IV',
    time: { precision: 'date', date: '2026-10-19', timeZone: defaultTimeZone },
    note: '玩家确认的历史说明（PRD 第 1.5 节），具体时刻待补充。',
  }
}

/** Preserve the previous version once, without nesting its revision chain. */
export function reviseRecord<T extends HistoryRecord>(
  value: T,
  previous: HistoryRecord,
  at: number,
): T {
  if (
    !Number.isSafeInteger(at) ||
    at < (previous.editedAt ?? previous.firstKnownAt ?? 0)
  )
    throw new Error('修订时间早于上一版本，请核对设备时间。')
  const { revisions = [], ...row } = previous
  return {
    ...value,
    firstKnownAt: previous.firstKnownAt,
    editedAt: at,
    revisions: [...revisions, { until: at, row }],
  }
}

export function versionAt<T extends HistoryRecord>(
  row: T,
  at: number,
): T | undefined {
  if (row.firstKnownAt !== undefined && row.firstKnownAt > at) return undefined
  if ((row.editedAt ?? 0) <= at) return row
  const prior = row.revisions?.find((v) => at < v.until)?.row
  return prior && (prior.editedAt ?? 0) <= at ? (prior as T) : undefined
}

/** Include archived facts only at cutoffs before their removal. */
export function recordsBeforeDeletion<
  T extends {
    observations: readonly Observation[]
    events: readonly HistoryEvent[]
    deletions?: readonly Deletion[]
  },
>(history: T, at: number) {
  const archived = history.deletions?.flatMap((d) =>
    d.row && d.deletedAt !== undefined && at < d.deletedAt ? [d.row] : [],
  )
  if (!archived?.length) return history
  return {
    ...history,
    deletions: history.deletions?.filter(
      (d) => !d.row || d.deletedAt === undefined || d.deletedAt <= at,
    ),
    observations: [
      ...history.observations,
      ...archived.filter((r) => 'level' in r),
    ],
    events: [...history.events, ...archived.filter((r) => 'type' in r)],
  }
}

export function panelChanged(left: Observation, right: Observation) {
  return panelFields.some((field, index) => {
    const a = left.observedPanel?.[field] ?? left.calculator?.current[index]
    const b = right.observedPanel?.[field] ?? right.calculator?.current[index]
    return a !== undefined && b !== undefined && a !== b
  })
}
