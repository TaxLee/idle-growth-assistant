import {
  compareTimed,
  type HistoryEvent,
  type Instant,
  type Observation,
} from './history'
import {
  observedChanges,
  environmentCursor,
  type EnvironmentState,
} from './environments'

export interface Cycle {
  id: string
  status: 'active' | 'completed'
  observations: Observation[]
  startEventId?: string
  endEventId?: string
  startTime?: number
  endTime?: number
}

export interface Suggestion {
  kind: 'decline'
  beforeId: string
  afterId: string
}

export interface EnvironmentSegment {
  id: string
  cycleId: string
  state: EnvironmentState
  uncertain: boolean
  eventIds: string[]
  ambiguousEventIds: string[]
  observations: Observation[]
}

// Exact environment evidence stays separate for cross-cycle comparisons. Within a
// cycle, learning the first realm name is not evidence of a switch at that time.
function growthSegments(segments: EnvironmentSegment[], declines: Set<string>) {
  const trends: EnvironmentSegment[] = []
  for (const segment of segments) {
    const prior = trends.at(-1)
    const first = segment.observations[0]
    if (
      prior &&
      prior.cycleId === segment.cycleId &&
      !prior.uncertain &&
      !segment.uncertain &&
      !declines.has(first.id) &&
      !prior.state.realmName &&
      first.observedRealm &&
      // Applied event IDs accumulate in time order. The annotation must be the
      // only new event, even when another change occurs at the same timestamp.
      segment.eventIds.includes(first.id) &&
      segment.eventIds.length === prior.eventIds.length + 1
    ) {
      trends[trends.length - 1] = {
        ...segment,
        observations: [...prior.observations, ...segment.observations],
      }
    } else trends.push(segment)
  }
  return trends
}

export function segmentCycles(
  input: readonly Observation[],
  events: readonly HistoryEvent[] = [],
  changes = observedChanges(input, events),
) {
  const timeline = [
    ...input,
    ...events.filter(
      (e): e is HistoryEvent & { time: Instant } => e.time.precision !== 'date',
    ),
  ].sort(compareTimed)
  const suggestions: Suggestion[] = []
  const cycles: Cycle[] = []
  const observations: Observation[] = []
  const rebirthLevels = new Map<string, Observation>()
  let current: Cycle | undefined

  // Maximize disjoint adjacent pairs. On a tie prefer a reset immediately before its level,
  // so adding rebirth details before the second of two ones keeps that specific association.
  const pairAt = new Set<number>()
  const counts = new Array<number>(timeline.length + 2).fill(0)
  for (let i = timeline.length - 1; i >= 0; i--) {
    const row = timeline[i],
      next = timeline[i + 1]
    counts[i] = counts[i + 1]
    if (!next || row.time.timestamp !== next.time.timestamp) continue
    const forward =
      'type' in row &&
      row.type === 'rebirth' &&
      'level' in next &&
      next.level === '1'
    const backward =
      'level' in row &&
      row.level === '1' &&
      'type' in next &&
      next.type === 'rebirth'
    const paired = 1 + counts[i + 2]
    if (
      (forward || backward) &&
      (paired > counts[i] || (forward && paired === counts[i]))
    ) {
      pairAt.add(i)
      counts[i] = paired
    }
  }
  for (let i = 0; i < timeline.length; i++) {
    const row = timeline[i]
    if ('type' in row && row.type !== 'rebirth') continue
    const next = pairAt.has(i) ? timeline[++i] : undefined
    const rebirth =
      'type' in row ? row : next && 'type' in next ? next : undefined
    const level: Observation =
      'level' in row
        ? row
        : next && 'level' in next
          ? next
          : {
              id: row.id,
              level: '1',
              source: row.source,
              firstKnownAt: row.firstKnownAt,
              time: row.time,
              sequence: row.sequence,
            }
    if (rebirth) rebirthLevels.set(rebirth.id, level)
    const newRound = level.level === '1'
    if (!current || newRound) {
      if (current) {
        current.status = 'completed'
        current.endTime = level.time.timestamp
        current.endEventId = rebirth?.id
      }
      current = {
        id: 'cycle:' + (rebirth?.id ?? level.id),
        status: 'active',
        observations: [],
        ...(newRound && { startTime: level.time.timestamp }),
        ...(rebirth && { startEventId: rebirth.id }),
      }
      cycles.push(current)
    }
    const previous = current.observations.at(-1)
    if (previous && BigInt(level.level) < BigInt(previous.level))
      suggestions.push({
        kind: 'decline',
        beforeId: previous.id,
        afterId: level.id,
      })
    current.observations.push(level)
    observations.push(level)
  }

  const declines = new Set(suggestions.map((s) => s.afterId))
  const segments: EnvironmentSegment[] = []
  const environment = environmentCursor(changes)
  for (const cycle of cycles) {
    let segment: EnvironmentSegment | undefined
    let previousKey: string | undefined
    for (const obs of cycle.observations) {
      const context = environment.at(obs)
      const key = JSON.stringify([context.eventIds, context.ambiguousEventIds])
      if (!segment || previousKey !== key || declines.has(obs.id)) {
        segment = {
          id: 'segment:' + obs.id,
          cycleId: cycle.id,
          ...context,
          observations: [],
        }
        segments.push(segment)
        previousKey = key
      }
      segment.observations.push(obs)
    }
  }
  return {
    cycles,
    suggestions,
    segments,
    trends: growthSegments(segments, declines),
    observations,
    rebirthLevels,
  }
}

/** Data-layer gate for future rates. A date-uncertain segment cannot yield a pair. */
export function canCompare(
  segment: EnvironmentSegment,
  a: Observation,
  b: Observation,
) {
  return (
    !segment.uncertain &&
    a.time.timestamp < b.time.timestamp &&
    BigInt(a.level) <= BigInt(b.level) &&
    segment.observations.some((o) => o.id === a.id) &&
    segment.observations.some((o) => o.id === b.id)
  )
}
