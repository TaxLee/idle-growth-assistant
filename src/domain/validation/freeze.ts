import { replayOptions, type Options } from '../forecast'
import type { Entry, History, Observation, Timeline } from '../model'
import { compareOrder, historyAt, timeline } from '../timeline'
import {
  anchorsForReplay,
  replayCuts,
  facts,
  fromVersions,
  stamp,
  through,
  versions,
  versionIndex,
} from './evidence'
import { previousRuns } from './legacy'
import { fit, projections, sameSegment, targets, type LearningCache } from './models'
import { encode, receipt, receiptId, sameEvidence } from './receipt'
import {
  matchesSegment,
  readSegment,
  segmentOf,
  unchangedPrefix,
  type SignedSegments,
} from './segments'
import type { Evidence, Frozen, Goal } from './types'

function sameRows(a: readonly unknown[], b: readonly unknown[]) {
  return a.length === b.length && a.every((row, i) => row === b[i])
}
function replayTraining() {
  let cached: { at: number; prefix: History; options: Options } | undefined
  return (prefix: History, at: number) => {
    // A revised or newly available row invalidates the fit even if its id
    // and the size of the training set are unchanged.
    if (
      cached?.at === at &&
      sameRows(cached.prefix.observations, prefix.observations) &&
      sameRows(cached.prefix.events, prefix.events)
    )
      return cached.options
    const options = replayOptions(timeline(prefix, at))
    cached = { at, prefix, options }
    return options
  }
}
type Context = {
  goal?: string | Goal
  line?: Timeline
  training?: ReturnType<typeof replayTraining>
  movable?: Set<string>
  learned?: LearningCache
  signed?: SignedSegments
  inputs?: Evidence[]
}

function build(
  h: History,
  issued: number,
  prior: Map<string, Frozen>,
  context: Context,
): Frozen | undefined {
  const { goal, training, movable, line = timeline(h, issued) } = context
  const mode = training ? 'replay' : 'saved'
  const point = line.latest
  const first = line.current?.points[0]
  if (!point?.observation || !first || line.mixedPlayers) return
  // The prior may include the closing observation at the same second as a
  // reset. Explicitly bound it by the source position of the new first point.
  const boundary =
    first.event && compareOrder(first.event, first) < 0
      ? { ...first.event, at: first.at }
      : first
  const options = training?.(through(h, boundary, false), first.at)
  const { signed } = context
  const segment = signed && segmentOf(h, line, point)
  const unchanged =
    signed && segment && ((run: Frozen) => matchesSegment(signed.get(run), segment))
  const model = fit(h, line, prior, options, context.learned, unchanged)
  const selected = targets(point.level, goal)
  const projection = { ...model, at: point.at, level: point.level }
  const run: Frozen = {
    version: 'eta-1.0',
    mode,
    origin: point.id,
    cycle: first.id,
    round: point.round,
    at: point.at,
    issued,
    level: point.level,
    sequence: point.sequence,
    context: point.environment ?? '',
    inputs:
      context.inputs ??
      versions(
        movable
          ? { ...h, events: [], observations: h.observations.filter((o) => movable.has(o.id)) }
          : h,
      ),
    ...model,
    ...selected,
    targets: selected.targets.map((t) => ({ ...t, eta: projections(projection, t.level) })),
  }
  if (segment) signed?.set(run, segment)
  return run
}

/** Called after adding a new latest observation within the caller's transaction. */
export function freeze(
  history: History,
  asOf: number,
  goal?: string | Goal,
  previous: Entry[] = [],
): Entry | undefined {
  const known = historyAt(history, asOf)
  const current: History = {
    observations: known.observations.filter((o) => o.time.timestamp <= asOf),
    events: known.events.filter((e) => stamp(e) <= asOf),
    settings: known.settings,
    deletions: [],
  }
  const line = timeline(current, asOf)
  const point = line.latest
  if (!point?.observation || line.mixedPlayers || !line.current) return
  // Only forecasts on the active segment can contribute learning intervals.
  // Avoid parsing every historical curve on the daily recording path.
  const active = line.current.points.filter((p) => sameSegment(p, point))
  const origins = new Set(active.map((p) => p.id))
  const relevant = new Set(active.map((p) => receiptId('saved', p.id)))
  const signed: SignedSegments = new WeakMap()
  const runs = previousRuns(history, asOf, { origins, signed })
  const inputs = versions(current)
  const segment = segmentOf(current, line, point)
  let index: ReturnType<typeof versionIndex> | undefined
  for (const entry of previous) {
    if (entry.kind !== 'validation' || entry.createdAt > asOf || !relevant.has(entry.id))
      continue
    const run = receipt(entry)
    if (run.mode !== 'saved') continue
    signed.set(
      run,
      unchangedPrefix(run, inputs)
        ? segment
        : readSegment(history, run, (index ??= versionIndex(history))),
    )
    runs.push(run)
  }
  const prior = new Map(runs.map((r) => [r.origin, r]))
  if (prior.has(point.id)) return
  const run = build(current, asOf, prior, { goal, line, signed, inputs })
  if (run) return encode(run)
}

// With only ordered level readings there is no cross-round environment or
// player state. Earlier rounds affect M1 solely via the frozen training fit.
// An edit that never changed any forecasting field (e.g. a note) can use
// the initial row. Compare every revision, including intermediate reversions.
function unchangedLevel(o: Observation) {
  if (o.playerId || o.observedRealm) return false
  const past = o.revisions
  if (!past?.length) return o.editedAt === undefined
  if (past[0].row.editedAt !== undefined) return false
  return past.every(
    ({ row }) =>
      'level' in row &&
      !row.playerId &&
      !row.observedRealm &&
      row.id === o.id &&
      row.firstKnownAt === o.firstKnownAt &&
      row.sequence === o.sequence &&
      row.time.timestamp === o.time.timestamp &&
      row.level === o.level &&
      row.confirmedFinalLevel === o.confirmedFinalLevel,
  )
}
function plainLevels(h: History, rows: Observation[]) {
  return (
    !h.events.length &&
    !h.deletions.length &&
    h.observations.every(unchangedLevel) &&
    rows.every(
      (row, i) =>
        !i ||
        row.time.timestamp > rows[i - 1].time.timestamp ||
        (row.time.timestamp === rows[i - 1].time.timestamp &&
          compareOrder(row, rows[i - 1]) > 0),
    )
  )
}
function plainRuns(history: History, rows: Observation[], signed: SignedSegments) {
  const completed: History = {
    settings: history.settings,
    observations: [],
    events: [],
    deletions: [],
  }
  const active: History = { ...completed, observations: [] }
  const prior = new Map<string, Frozen>()
  const context: Context = { movable: new Set(), learned: new WeakMap(), signed }
  let round = 0
  for (const row of rows) {
    const at = row.time.timestamp
    if (!active.observations.length || row.level === '1') {
      for (const observed of active.observations) completed.observations.push(observed)
      active.observations = []
      const options = replayOptions(timeline(completed, at))
      context.training = () => options
      round++
    }
    active.observations.push(row)
    const result = build(active, at, prior, context)
    if (result) {
      result.round = round
      prior.set(row.id, result)
    }
  }
  return [...prior.values()]
}

// Temporary reports never need to persist a full copy of every prefix.
// Only revised records can move from the training prefix into the follow-up
// window. Retain every reference when producing actual standalone receipts.
export function historicalRuns(
  history: History,
  asOf: number,
  forReport: boolean,
  signed: SignedSegments = new WeakMap(),
) {
  const rows = anchorsForReplay(history, asOf)
  if (forReport && plainLevels(history, rows)) return plainRuns(history, rows, signed)
  const movable = forReport
    ? new Set(
        facts(history)
          .filter((f) => f.revisions?.length || f.editedAt !== undefined)
          .map((f) => f.id),
      )
    : undefined
  const visible = historyAt(history, asOf)
  const ids = new Set(
    visible.observations.filter((o) => o.time.timestamp <= asOf).map((o) => o.id),
  )
  const prior = new Map<string, Frozen>()
  const cut = replayCuts(history)
  const context: Context = {
    training: replayTraining(),
    movable,
    learned: new WeakMap(),
    signed,
  }
  for (const row of rows) {
    const snapshot = cut(row)
    if (!snapshot) continue
    const result = build(snapshot, row.time.timestamp, prior, context)
    if (result?.origin === row.id) prior.set(result.origin, result)
  }
  // Previously visible, now deleted rows were still needed by earlier fits.
  return [...prior.values()].filter((r) => ids.has(r.origin)).sort(order)
}
export function replay(history: History, asOf: number): Entry[] {
  return historicalRuns(history, asOf, false).map(encode)
}
export function order(a: Frozen, b: Frozen) {
  return (
    a.at - b.at ||
    compareOrder(
      { sequence: a.sequence, id: a.origin },
      { sequence: b.sequence, id: b.origin },
    ) ||
    a.issued - b.issued
  )
}

/** Check each archived native prediction against its own immutable input images. */
export function validateReceipts(
  history: History,
  entries: Entry[],
  checkedOrigins?: ReadonlySet<string>,
) {
  const runs = entries
    .filter((e) => e.kind === 'validation')
    .map(receipt)
    .sort(order)
  if (!runs.length) return
  const index = versionIndex(history)
  const signed: SignedSegments = new WeakMap()
  const learned: LearningCache = new WeakMap()
  const origins = new Map<string, Frozen[]>()
  const byIssue = new Map<string, Frozen>()
  function remember(run: Frozen) {
    const issues = origins.get(run.origin) ?? []
    issues.push(run)
    origins.set(run.origin, issues)
    byIssue.set(run.issued + ':' + run.origin, run)
  }
  // Full journal validation already checked every legacy input, curve and
  // link. Only build a second timeline where a native issue can refer to it.
  // Standalone callers have no such proof and keep the full pass.
  const remaining = checkedOrigins && new Set(checkedOrigins)
  if (!remaining)
    for (const run of previousRuns(history, Infinity, { index, signed })) remember(run)
  for (const run of runs) {
    if (run.mode !== 'saved' || origins.has(run.origin) || checkedOrigins?.has(run.origin))
      throw new Error('预测验证起点重复或不属于提前保存。')
    const snapshot = fromVersions(history, run.inputs, run.issued, false, index)
    const line = timeline(snapshot, run.issued)
    const points = line.current?.points.filter((p) => sameSegment(p, line.latest)) ?? []
    if (remaining?.size) {
      const needed = new Set<string>()
      for (const point of points) if (remaining.delete(point.id)) needed.add(point.id)
      for (const edge of run.edges) if (remaining.delete(edge.from)) needed.add(edge.from)
      if (needed.size)
        for (const prior of previousRuns(history, Infinity, { index, signed, origins: needed }))
          remember(prior)
    }
    const prior = new Map<string, Frozen>()
    for (const point of points) {
      for (const candidate of origins.get(point.id) ?? [])
        if (candidate.issued <= run.issued) prior.set(candidate.origin, candidate)
    }
    // Two old devices can issue independently for the same imported row.
    // Preserve exactly the signed curve used by each later learning interval.
    for (const edge of run.edges) {
      const source = byIssue.get(edge.issued + ':' + edge.from)
      if (!source || source.issued > run.issued) throw new Error('预测验证缺少当时的学习依据。')
      prior.set(edge.from, source)
    }
    const expected = build(snapshot, run.issued, prior, {
      goal: run.goal,
      line,
      signed,
      learned,
    })
    if (!expected) throw new Error('预测验证起点与签发依据不一致。')
    if (!sameEvidence(run, expected)) {
      // Version 2026-12-30.1 signed by label only. Accept its complete exact
      // reconstruction only when the new segment check excluded an edge.
      const older =
        run.edges.length > expected.edges.length &&
        build(snapshot, run.issued, prior, { goal: run.goal, line })
      if (!older || !sameEvidence(run, older))
        throw new Error('预测验证与原始记录或学习依据不一致。')
    }
    signed.set(run, signed.get(expected)!)
    remember(run)
  }
}
