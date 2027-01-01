import { legacyCurve, legacyRun, type LegacyRun } from '../legacy'
import type { History } from '../model'
import { record } from '../legacyFields'
import { cube } from '../power'
import { timeline } from '../timeline'
import { fromVersions, versionIndex, type VersionIndex } from './evidence'
import { segmentOf, type SignedSegments } from './segments'
import { identity } from './models'
import type { Frozen } from './types'

// Legacy targets are read as issued. Only auxiliary level checks or a new
// learning interval need projection through these older serialized parameters.
export function fromLegacy(
  run: LegacyRun,
  history: History,
  index = versionIndex(history),
  signed?: SignedSegments,
): Frozen {
  const snapshot = fromVersions(history, run.inputs, run.issued, true, index)
  const line = timeline(snapshot, run.issued)
  const point = line.points.find((r) => r.id === run.origin)
  if (!point) throw new Error('预测验证的旧档起点不可用。')
  const start = cube(BigInt(run.level))
  const curves = {
    M0: legacyCurve(run.curves.M0, start),
    M1: legacyCurve(run.curves.M1, start),
    M2: legacyCurve(run.curves.M2, start),
    timed: legacyCurve(run.curves.timed, start),
  }
  const frozen: Frozen = {
    ...run,
    mode: 'saved',
    // The old wire format prefixes the original rebirth ID with "cycle:".
    // Keep that encoding confined to the legacy archive.
    cycle: run.cycle.slice('cycle:'.length),
    round: point.round,
    curves,
    context: point.environment ?? '',
    players: identity(line.points),
  }
  signed?.set(frozen, segmentOf(snapshot, line, point))
  return frozen
}

type Selection = {
  origins?: ReadonlySet<string>
  signed?: SignedSegments
  index?: VersionIndex
}

// Archive import validates every run. A new observation only needs the active
// segment and the exact earlier issues from which it inherited player IDs.
function select(rows: unknown[], origins: ReadonlySet<string>) {
  const byIssue = new Map<string, unknown>()
  const queue: unknown[] = []
  for (const row of rows) {
    if (!record(row) || typeof row.origin !== 'string' || typeof row.issued !== 'number') {
      queue.push(row) // Let the regular decoder report invalid metadata.
      continue
    }
    byIssue.set(row.issued + ':' + row.origin, row)
    if (origins.has(row.origin)) queue.push(row)
  }
  const selected = new Set(queue)
  for (const row of queue) {
    if (!record(row) || !Array.isArray(row.edges)) continue
    for (const edge of row.edges) {
      if (!record(edge) || typeof edge.issued !== 'number' || typeof edge.from !== 'string')
        continue
      const source = byIssue.get(edge.issued + ':' + edge.from)
      if (source && !selected.has(source)) {
        selected.add(source)
        queue.push(source)
      }
    }
  }
  return rows.filter((r) => selected.has(r))
}

export function previousRuns(
  h: History & { validationRuns?: unknown[] },
  asOf: number,
  { origins, signed, index }: Selection = {},
) {
  const rows = (h.validationRuns ?? []).filter(
    (r) => !record(r) || typeof r.issued !== 'number' || r.issued <= asOf,
  )
  const selected = origins ? select(rows, origins) : rows
  if (!selected.length) return []
  const lookup = index ?? versionIndex(h)
  const runs = selected
    .map(legacyRun)
    .sort((a, b) => a.at - b.at || a.sequence - b.sequence || a.issued - b.issued)
    .map((r) => fromLegacy(r, h, lookup, signed))
  const byIssue = new Map(runs.map((r) => [r.issued + ':' + r.origin, r]))
  for (const run of runs) {
    for (const e of run.edges) {
      const source = byIssue.get(e.issued + ':' + e.from)
      for (const player of source?.players ?? [])
        if (!run.players.includes(player)) run.players.push(player)
    }
  }
  return origins ? runs.filter((run) => origins.has(run.origin)) : runs
}
