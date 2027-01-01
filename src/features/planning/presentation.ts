import { problem } from '../../app/files'
import type { Ledger } from '../../domain/ledger'
import type { Archive, Fact, LedgerHistory } from '../../domain/model'
import type { Candidate, PlanInput, RoundResult, SearchResult } from '../../domain/planner'
import { DAY, HOUR, startOfDay, nextDay } from '../../domain/time'
import type { Draft } from './form'

export type Outcome<T> = { value: T; error?: undefined } | { error: string; value?: undefined }
export function tryPlan<T>(calculate: () => T): Outcome<T> {
  try {
    return { value: calculate() }
  } catch (error) {
    return { error: problem(error) }
  }
}

// Paired payouts replay facts twice, at the current cutoff and before the
// settlement. Frozen reports, drafts and pasted files are not part of either.
export function ledgerHistory({
  observations,
  events,
  settings,
  balances,
  deletions,
}: Archive): LedgerHistory {
  return { observations, events, settings, balances, deletions }
}

export function assumptions(
  draft: Draft,
  ledger: Ledger,
  archive: Archive,
): Partial<PlanInput> {
  const cost = draft.cost === 'receipt' ? 'receipt' : 'workbook'
  const payout = draft.payout === 'unknown' || draft.payout === 'paired' ? draft.payout : 'cube'
  return {
    cost,
    payout,
    panels: Object.fromEntries(ledger.panels),
    opening: Object.fromEntries(ledger.opening),
    ...(cost === 'receipt' && { quotes: ledger.quotes }),
    ...(payout === 'paired' && {
      settlements: ledger.settlements,
      archive: ledgerHistory(archive),
    }),
  }
}

export function duration(ms: number) {
  if (ms === 0) return '0 小时'
  if (ms % DAY === 0) return ms / DAY + ' 天'
  if (ms < 60000) return '不到 1 分钟'
  if (ms < HOUR) return Math.ceil(ms / 60000) + ' 分钟'
  return Number((ms / HOUR).toFixed(2)) + ' 小时'
}

export function firstAction(plan?: Candidate) {
  return plan?.steps.find((step) => step.kind !== 'tail')?.at
}
export function reviewSchedule(asOf: number, schedule?: SearchResult) {
  if (!schedule) return false
  const action = firstAction(schedule.best)
  return action !== undefined ? action < asOf : schedule.deadline <= asOf
}
export function reviewRounds(asOf: number, origin: number, result?: RoundResult) {
  // An immediate reset at an already observed goal needs no duplicate reading.
  const first = result?.rows.find((row) => row.at > origin)
  return first !== undefined && first.at <= asOf
}

// The viewing clock keeps advancing while a player reads a candidate. Prices,
// growth and operations are anchored to facts, so only restart the worker if
// that clock crosses a boundary that can change the visible records.
export function scheduleCutoff(data: Archive, asOf: number) {
  let last = -Infinity
  function include(at?: number) {
    if (at !== undefined && at <= asOf && at > last) last = at
  }
  function record(row: Fact) {
    include(row.firstKnownAt)
    include(row.editedAt)
    if (row.time.precision === 'date') {
      include(startOfDay(row.time))
      include(nextDay(row.time))
    } else include(row.time.timestamp)
    for (const revision of row.revisions ?? []) {
      include(revision.until)
      record(revision.row)
    }
  }
  data.observations.forEach(record)
  data.events.forEach(record)
  for (const deletion of data.deletions) {
    include(deletion.deletedAt)
    if (deletion.row) record(deletion.row)
  }
  for (const balance of data.balances)
    for (const version of balance.versions) {
      include(version.time.timestamp)
      include(version.knownAt)
    }
  return last
}
