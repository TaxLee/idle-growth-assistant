import type { Observation, Snapshot, Timeline } from '../../domain/model'
import { worksheetMismatch } from '../records/measurements'
import { formatLocal, parseLocal } from '../../domain/time'
import { fromObservation, sameReading, worksheetZone, type Inputs } from './form'

export function version(row: Observation) {
  return JSON.stringify([
    row.id,
    row.sequence,
    row.level,
    row.time.timestamp,
    row.firstKnownAt,
    row.editedAt,
    row.revisions?.length,
  ])
}

function revision(snapshot: Snapshot) {
  return JSON.stringify([snapshot.slot, snapshot.generation, snapshot.revision])
}

export function recheckFields(
  query: URLSearchParams,
  snapshot: Snapshot,
  line: Timeline,
): Inputs | undefined {
  const row = snapshot.data.observations.find((o) => o.id === query.get('review'))
  if (
    !row?.calculator ||
    query.get('slot') !== snapshot.slot ||
    query.get('revision') !== String(snapshot.revision) ||
    query.get('generation') !== String(snapshot.generation)
  )
    return
  const point = line.points.find((p) => p.id === row.id)
  if (!point) return
  const round = line.rounds[point.round - 1]
  if (!worksheetMismatch(row, round.start)) return
  const fields = fromObservation(row)
  if (round.start !== undefined) {
    const first = round.points[0]
    const time = first.observation?.time ?? first.event?.time
    fields.rebirthAt = formatLocal(
      round.start,
      worksheetZone,
      time?.precision === 'minute' ? 'minute' : 'second',
    )
  }
  return {
    ...fields,
    editId: row.id,
    editVersion: version(row),
    reviewVersion: revision(snapshot),
    reviewStart: fields.rebirthAt ?? '',
  }
}

// The record and the timeline must still be the ones presented for review.
// A different level or timestamp belongs in a new edit of the record itself.
export function invalidEdit(snapshot: Snapshot, row: Observation | undefined, f: Inputs) {
  if (!row || f.editVersion !== version(row)) return true
  if (!f.reviewVersion) return false
  if (f.reviewVersion !== revision(snapshot) || !sameReading(f, row)) return true
  if (!f.reviewStart) return false
  try {
    return (
      parseLocal(f.rebirthAt, worksheetZone).timestamp !==
      parseLocal(f.reviewStart, worksheetZone).timestamp
    )
  } catch {
    return true
  }
}
