import { segmentCycles } from './cycles'
import { environmentAt, observedChanges } from './environments'
import {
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
