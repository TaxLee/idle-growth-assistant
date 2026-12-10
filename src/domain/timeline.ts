import { segmentCycles } from './cycles'
import { environmentAt, observedChanges } from './environments'
import {
  recordsBeforeDeletion,
  type Deletion,
  compareTimed,
  versionAt,
  type HistoryEvent,
  type Instant,
  type Observation,
} from './history'
import { localDate, normalizeDate } from './historyTime'

export interface HistoryTimeline {
  sourceObservations: readonly Observation[]
  sourceEvents: readonly HistoryEvent[]
  asOf: number
  through?: Pick<Observation, 'id' | 'sequence'>
  known: HistoryEvent[]
  obs: Observation[]
  context: ReturnType<typeof environmentAt>
  grouping: ReturnType<typeof segmentCycles>
}

/** The explicit rebirth that opened the visible round, including a paired level one. */
export function currentRebirth(timeline: HistoryTimeline) {
  const id = timeline.grouping.cycles.at(-1)?.startEventId
  return id
    ? timeline.known.find(
        (event): event is Extract<HistoryEvent, { type: 'rebirth' }> =>
          event.type === 'rebirth' && event.id === id,
      )
    : undefined
}

export function historyAt(
  observations: readonly Observation[],
  events: readonly HistoryEvent[],
  asOf: number,
  through?: Pick<Observation, 'id' | 'sequence'>,
  cached?: HistoryTimeline,
): HistoryTimeline {
  if (
    cached &&
    cached.sourceObservations === observations &&
    cached.sourceEvents === events &&
    cached.asOf === asOf &&
    cached.through?.id === through?.id &&
    cached.through?.sequence === through?.sequence
  )
    return cached
  const cutoff = {
    id: through?.id ?? '',
    sequence: through?.sequence ?? Infinity,
    time: { precision: 'second' as const, timeZone: 'UTC', timestamp: asOf },
  }
  function visible(row: { time: Instant; sequence: number; id: string }) {
    if (
      !Number.isSafeInteger(row.time.timestamp) ||
      Math.abs(row.time.timestamp) > 8.64e15
    )
      throw new Error('历史中有无效时间戳，请核对记录。')
    return compareTimed(row, cutoff) <= 0
  }
  const obs = observations.flatMap((row) => {
    const prior = versionAt(row, asOf)
    return prior && visible(prior) ? [prior] : []
  })
  const known = events.flatMap((row) => {
    const prior = versionAt(row, asOf)
    if (!prior) return []
    const present =
      prior.time.precision === 'date'
        ? normalizeDate(prior.time.date) <= localDate(asOf, prior.time.timeZone)
        : visible({ ...prior, time: prior.time })
    return present ? [prior] : []
  })
  const changes = observedChanges(obs, known)
  return {
    sourceObservations: observations,
    sourceEvents: events,
    asOf,
    through,
    known,
    obs,
    context: environmentAt(cutoff, changes),
    grouping: segmentCycles(obs, known, changes),
  }
}

export function timelineAt(
  history: {
    observations: readonly Observation[]
    events: readonly HistoryEvent[]
    deletions?: readonly Deletion[]
  },
  asOf: number,
  through?: HistoryTimeline['through'],
  prepared?: HistoryTimeline,
) {
  const rows = recordsBeforeDeletion(history, asOf)
  return historyAt(rows.observations, rows.events, asOf, through, prepared)
}
