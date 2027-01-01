import type { History, Point, Timeline } from '../model'
import { compareOrder, timeline } from '../timeline'
import { fromVersions, knowledgeAt, stamp, type VersionIndex } from './evidence'
import type { Evidence, Frozen } from './types'

// The display state alone cannot distinguish returning to the same realm or
// explicitly changing to a same-named environment. Segment numbers are local
// to a timeline, so compare source identities, including the segment boundary.
type Segment = { first: string; paired?: string; changes: string }
export type SignedSegments = WeakMap<Frozen, Segment>

export function segmentOf(data: History, line: Timeline, point: Point): Segment {
  const first = line.rounds[point.round - 1].points.find(
    (p) => p.evidenceSegment === point.evidenceSegment,
  )!
  const changes: string[] = []
  for (const event of data.events) {
    if (event.type === 'rebirth') continue
    const at = stamp(event)
    if (
      at < point.at ||
      (at === point.at && (event.time.precision === 'date' || compareOrder(event, point) <= 0))
    )
      changes.push(event.id)
  }
  // A repeated observed label is not a change. The timeline marks the source
  // only when observing a realm actually sets or changes the environment.
  if (point.contextId) {
    for (const p of line.points) {
      if (p.observation?.observedRealm && p.contextId === p.id) changes.push(p.id)
      if (p === point) break
    }
  }
  return { first: first.id, paired: first.event?.id, changes: JSON.stringify(changes.sort()) }
}

export function matchesSegment(signed: Segment | undefined, current: Segment) {
  return (
    !!signed &&
    signed.changes === current.changes &&
    (signed.first === current.first || signed.first === current.paired)
  )
}

// A plain append keeps every signed version in the original order. Only
// backfills, edits and deletions require reconstructing the earlier line.
export function unchangedPrefix(run: Frozen, inputs: Evidence[]) {
  return run.inputs.every(
    ([id, revision, known], i) =>
      inputs[i]?.[0] === id && inputs[i][1] === revision && inputs[i][2] === known,
  )
}

// A receipt already stores the exact source versions. Rehydrate the evidence
// on read without adding fields to the v15 wire format or changing old ETAs.
export function readSegment(history: History, run: Frozen, index: VersionIndex) {
  let known = run.issued
  if (run.mode === 'replay') {
    // Replays simulate issue at observation time. An imported batch may only
    // have become known later, at the first version of its anchor.
    const row = index.records.get(run.origin)
    const initial = row?.revisions?.[0]?.row ?? row
    if (initial && 'level' in initial) known = knowledgeAt(initial)
  }
  const snapshot = fromVersions(history, run.inputs, known, false, index)
  const line = timeline(snapshot, run.issued)
  if (line.latest?.id !== run.origin) throw new Error('预测验证的起点与签发依据不符。')
  return segmentOf(snapshot, line, line.latest)
}
