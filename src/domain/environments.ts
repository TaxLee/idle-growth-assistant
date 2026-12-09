import { compareTimed, type HistoryEvent, type Observation } from './history'
import { dateBounds } from './historyTime'
import { canonicalRealmName } from './realms'

type Change = Exclude<HistoryEvent, { type: 'rebirth' }>
export interface EnvironmentState {
  realmName?: string
  talentTier?: string
  expBonusDisplay?: string
  gameVersion?: string
}

type Position = Pick<Observation, 'id' | 'time' | 'sequence'>
type TimedChange = Change & { time: Observation['time'] }
type Dated = { event: Change; start: number; end: number }

function stateValue(event: Change): EnvironmentState {
  switch (event.type) {
    case 'realm_change':
      return event.realmName
        ? { realmName: canonicalRealmName(event.realmName) }
        : {}
    case 'talent_change':
      return {
        talentTier: event.talentTier,
        expBonusDisplay: event.expBonusDisplay,
      }
    case 'version_change':
      return { gameVersion: event.gameVersion }
    default:
      return {}
  }
}

// A forward-only cursor. Only the latest exact change of each type can still be maximal.
// Date intervals can overlap across zones, so keep all undefeated date candidates.
export function environmentCursor(changes: readonly Change[]) {
  const timed: TimedChange[] = []
  const dated: Dated[] = []
  for (const event of changes) {
    if (event.time.precision === 'date')
      dated.push({ event, ...dateBounds(event.time.date, event.time.timeZone) })
    else timed.push({ ...event, time: event.time })
  }
  timed.sort(compareTimed)
  let index = 0
  const latest = new Map<Change['type'], TimedChange>()
  const ids: string[] = []
  function apply(event: TimedChange) {
    latest.set(event.type, event)
    ids.push(event.id)
  }
  function at(row: Position) {
    while (index < timed.length && compareTimed(timed[index], row) <= 0)
      apply(timed[index++])
    const now = row.time.timestamp
    const applied = dated.filter((d) => d.end <= now)
    const pending = dated.filter((d) => d.start <= now && now < d.end)
    const unknown = new Set(pending.map((d) => d.event.type))
    const state: EnvironmentState = {}
    for (const type of [
      'realm_change',
      'talent_change',
      'version_change',
    ] as const) {
      if (unknown.has(type)) continue
      const last = latest.get(type)
      const dates = applied.filter((d) => d.event.type === type)
      const possible = dates
        .filter(
          (d) =>
            !(last && d.end <= last.time.timestamp) &&
            !dates.some((other) => d.end <= other.start),
        )
        .map((d) => stateValue(d.event))
      if (last && !dates.some((d) => last.time.timestamp < d.start))
        possible.push(stateValue(last))
      if (
        possible.length > 1 &&
        (!Object.keys(possible[0]).length ||
          possible.some(
            (v) => JSON.stringify(v) !== JSON.stringify(possible[0]),
          ))
      )
        unknown.add(type)
      else Object.assign(state, possible[0])
    }
    return {
      state,
      uncertain: unknown.size > 0,
      uncertainTypes: [...unknown],
      eventIds: [...ids, ...applied.map((d) => d.event.id)].sort(),
      ambiguousEventIds: pending.map((d) => d.event.id).sort(),
    }
  }
  return { at, apply }
}

export function environmentAt(row: Position, changes: Change[]) {
  return environmentCursor(changes).at(row)
}

export function observedChanges(
  observations: readonly Observation[],
  events: readonly HistoryEvent[],
) {
  const changes = events.filter((e) => e.type !== 'rebirth')
  const noted = observations.filter((o) => o.observedRealm).sort(compareTimed)
  if (!noted.length) return changes
  const cursor = environmentCursor(changes)
  for (const row of noted) {
    const realmName = canonicalRealmName(row.observedRealm!)
    if (cursor.at(row).state.realmName === realmName) continue
    const fact: TimedChange = {
      id: row.id,
      time: row.time,
      source: row.source,
      sequence: row.sequence,
      type: 'realm_change',
      realmName,
    }
    changes.push(fact)
    cursor.apply(fact)
  }
  return changes
}
