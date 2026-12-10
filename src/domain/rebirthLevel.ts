import type { segmentCycles } from './cycles'
import type { HistoryEvent, Observation } from './history'

type Grouping = ReturnType<typeof segmentCycles>

/** Source sequence decides which side of a same-time reset a reading belongs to. */
export function rebirthLevelDetails(
  grouping: Grouping,
  events: readonly HistoryEvent[],
  boundaryId: string,
) {
  const index = grouping.cycles.findIndex(
    (cycle) =>
      cycle.startTime !== undefined &&
      (cycle.startEventId === boundaryId ||
        cycle.observations[0]?.id === boundaryId),
  )
  const cycle = grouping.cycles[index]
  if (!cycle) return
  const first = cycle.observations[0]
  const event = events.find(
    (row) => row.id === cycle.startEventId && row.type === 'rebirth',
  )
  const reset = event?.type === 'rebirth' ? event : undefined
  const owner = first.id === reset?.id ? reset : first
  const answer =
    first.confirmedFinalLevel !== undefined
      ? first.confirmedFinalLevel
      : reset?.confirmedFinalLevel
  const last = grouping.cycles[index - 1]?.observations.at(-1)
  const sample = last && last.level !== '1' ? last : undefined
  const sameTime =
    sample !== undefined && sample.time.timestamp === cycle.startTime
  return {
    owner,
    answer,
    needsPrompt: answer === undefined && !sameTime,
    level: answer ?? sample?.level,
    source:
      answer != null
        ? ('confirmed' as const)
        : sameTime
          ? ('observed' as const)
          : sample
            ? ('estimated' as const)
            : ('unknown' as const),
  }
}

export type BoundaryRecord =
  Observation | Extract<HistoryEvent, { type: 'rebirth' }>
