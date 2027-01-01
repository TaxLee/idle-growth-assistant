import { legacyKnownAt } from '../legacyFields'
import type { Fact, History, Observation, Point } from '../model'
import { startOfDay } from '../time'
import { compareOrder, historyAt } from '../timeline'
import type { Evidence } from './types'

export function stamp(f: Fact) {
  return 'timestamp' in f.time ? f.time.timestamp : startOfDay(f.time)
}
type Order = Pick<Point, 'id' | 'sequence' | 'at'>
export function through(h: History, cut: Order, inclusive = true): History {
  function allowed(f: Fact) {
    const at = stamp(f)
    return (
      at < cut.at ||
      (at === cut.at &&
        (f.time.precision === 'date' || compareOrder(f, cut) < (inclusive ? 1 : 0)))
    )
  }
  return {
    observations: h.observations.filter(allowed),
    events: h.events.filter(allowed),
    settings: h.settings,
    deletions: [],
  }
}

export function facts(h: History) {
  return [...h.observations, ...h.events, ...h.deletions.flatMap((d) => (d.row ? [d.row] : []))]
}
export function versions(h: History): Evidence[] {
  return [...h.observations, ...h.events]
    .sort((a, b) => stamp(a) - stamp(b) || compareOrder(a, b))
    .map((f) => [f.id, f.revisions?.length ?? 0, f.firstKnownAt ?? null])
}

// Scoped to one synchronous operation. Edits or a different slot always
// build a fresh lookup, even when the caller reuses the same History object.
export function versionIndex(h: History) {
  return {
    records: new Map(facts(h).map((f) => [f.id, f])),
    deleted: new Map(h.deletions.map((d) => [d.id, d.deletedAt])),
  }
}
export type VersionIndex = ReturnType<typeof versionIndex>

// A saved receipt points to one exact image of each fact. Never substitute the
// newest image or infer a previously visible row from its current value.
export function fromVersions(
  h: History,
  inputs: Evidence[],
  issued: number,
  legacy = false,
  { records, deleted } = versionIndex(h),
) {
  const snapshot: History = {
    observations: [],
    events: [],
    settings: h.settings,
    deletions: [],
  }
  for (const [id, index, known] of inputs) {
    const fact = records.get(id)
    const revision = fact?.revisions?.[index]
    const row = revision?.row ?? fact
    const until = deleted.get(id)
    if (
      !fact ||
      !row ||
      index > (fact.revisions?.length ?? 0) ||
      stamp(row) > issued ||
      (legacy
        ? !legacyKnownAt(fact, row, index, known, issued)
        : (row.firstKnownAt ?? null) !== known) ||
      (fact.revisions?.[index - 1]?.until ?? -Infinity) > issued ||
      (known !== null && known > issued) ||
      (row.editedAt !== undefined && row.editedAt > issued) ||
      (revision && revision.until < issued) ||
      (until !== undefined && until < issued)
    ) {
      throw new Error('预测验证找不到当时的记录版本。')
    }
    const image =
      (row.firstKnownAt ?? null) === known ? row : { ...row, firstKnownAt: known ?? undefined }
    const selected = index ? { ...image, revisions: fact.revisions?.slice(0, index) } : image
    if ('level' in selected) snapshot.observations.push(selected)
    else snapshot.events.push(selected)
  }
  return snapshot
}

export function knowledgeAt(row: Observation) {
  return Math.max(row.firstKnownAt ?? row.time.timestamp, row.time.timestamp)
}

/** A batch signs only the last observation. Restore the player evidence for
 * other rows at first knowledge, bounded by the original source position. */
export function playerPrefix(h: History) {
  const hasId = (f: Fact) => 'level' in f && !!f.playerId
  const tracked = (f: Fact) => hasId(f) || f.revisions?.some(({ row }) => hasId(row))
  const identities: History = {
    settings: h.settings,
    events: [],
    observations: h.observations.filter(tracked),
    deletions: h.deletions.filter((d) => d.row && tracked(d.row)),
  }
  if (!identities.observations.length && !identities.deletions.length) return () => []
  const ordered = (a: Observation, b: Observation) =>
    a.time.timestamp - b.time.timestamp || compareOrder(a, b)
  const batches = new Map<number, Observation[]>()
  return (row: Observation) => {
    const initial = row.revisions?.[0]?.row ?? row
    if (!('level' in initial)) return []
    const known = knowledgeAt(initial)
    let witnesses = batches.get(known)
    if (!witnesses) {
      // The earliest occurrence of two distinct IDs suffices for every
      // source cutoff in this batch. Never replay a full history per pair.
      const visible = historyAt(identities, known).observations.sort(ordered)
      witnesses = []
      for (const fact of visible) {
        if (!fact.playerId || fact.playerId === witnesses[0]?.playerId) continue
        witnesses.push(fact)
        if (witnesses.length === 2) break
      }
      batches.set(known, witnesses)
    }
    return witnesses.flatMap((f) =>
      f.playerId && ordered(f, initial) <= 0 ? [f.playerId] : [],
    )
  }
}

export function anchorsForReplay(h: History, asOf: number) {
  return facts(h)
    .flatMap((f) => {
      const initial = f.revisions?.[0]?.row ?? f
      return 'level' in initial && knowledgeAt(initial) <= asOf ? [initial] : []
    })
    .sort(
      (a, b) =>
        knowledgeAt(a) - knowledgeAt(b) ||
        a.time.timestamp - b.time.timestamp ||
        compareOrder(a, b),
    )
}

export function replayCuts(h: History) {
  const incomplete = facts(h)
    .map((f) => f.revisions?.[0]?.row ?? f)
    .filter((f) => f.editedAt !== undefined)
  const lost = h.deletions.filter((d) => !d.row)
  let cache: { known: number; visible: History } | undefined
  return (row: Observation) => {
    const known = knowledgeAt(row)
    if (lost.some((d) => d.deletedAt === undefined || d.deletedAt > known)) return
    if (incomplete.some((f) => f.editedAt! > known && (f.firstKnownAt ?? stamp(f)) <= known))
      return
    // A batch import shares a knowledge snapshot, not an observation cutoff.
    if (cache?.known !== known) cache = { known, visible: historyAt(h, known) }
    const visible = cache.visible
    const origin = visible.observations.find((f) => f.id === row.id)
    if (!origin || origin.time.timestamp !== row.time.timestamp) return
    return through(visible, {
      id: origin.id,
      at: origin.time.timestamp,
      sequence: origin.sequence,
    })
  }
}
