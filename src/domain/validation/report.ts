import type { Entry, History, Point, Timeline } from '../model'
import { cube, integerCubeRoot } from '../power'
import { DAY, HOUR } from '../time'
import { historyAt, timeline } from '../timeline'
import { playerPrefix, versionIndex, versions, type VersionIndex } from './evidence'
import {
  matchesSegment,
  readSegment,
  segmentOf,
  unchangedPrefix,
  type SignedSegments,
} from './segments'
import { historicalRuns, order } from './freeze'
import { previousRuns } from './legacy'
import { conflict, levelAfter, sameCycle, sameSegment } from './models'
import { receipt } from './receipt'
import { summarize } from './summary'
import {
  models,
  type Bracket,
  type Edge,
  type Learning,
  type Frozen,
  type Horizon,
  type LevelResult,
  type Mode,
  type OriginResult,
  type Scored,
  type ValidationReport,
} from './types'

const changed = '转生、环境变化或下降'
const wide = '间隔为零或超过 24 小时'
const waiting = '等待后续实测'
const identityConflict = '玩家身份冲突'
const expired = '生成时已过期'
const spans = '跨越区间包含生成时刻'
type Window = { start?: Point; observations: Point[]; stop: string; stopAt?: number }

function followup(
  run: Frozen,
  line: Timeline,
  index: number | undefined,
  playersAt: (point: Point) => string[],
  unchanged: (point: Point) => boolean,
): Window {
  const fail = (stop: string) => ({ stop, observations: [] })
  const start = index === undefined ? undefined : line.points[index]
  if (
    !start ||
    index === undefined ||
    start.level !== run.level ||
    start.at !== run.at ||
    start.sequence !== run.sequence
  )
    return fail('起点已修订或删除')
  if (!sameCycle(line.rounds[start.round - 1]?.points[0], run)) return fail('起点轮次已修订')
  if (start.uncertain) return fail('环境不确定')
  if ((start.environment ?? '') !== run.context || !unchanged(start))
    return fail('起点环境已修订')
  const players = run.players.slice()
  const remember = (values: string[]) => {
    if (conflict(players, values)) return false
    if (!players.length && values.length) players.push(values[0])
    return true
  }
  if (!remember(start.observation?.playerId ? [start.observation.playerId] : []))
    return fail(identityConflict)
  const used = new Set(run.inputs.map(([id]) => id))
  const observations: Point[] = []
  for (let i = index + 1; i < line.points.length; i++) {
    const p = line.points[i]
    if (used.has(p.id)) continue
    if (
      !remember(p.observation?.playerId ? [p.observation.playerId] : []) ||
      !remember(playersAt(p))
    )
      return { start, observations, stop: identityConflict, stopAt: p.at }
    if (!sameSegment(p, start) || p.uncertain) {
      return { start, observations, stop: changed, stopAt: p.at }
    }
    observations.push(p)
  }
  return { start, observations, stop: line.environmentChanged ? changed : waiting }
}

function crossing(w: Window, level: string, issued: number) {
  let left = w.start
  let bracket: Bracket | null = null
  let basis = w.stop
  if (left) {
    const goal = cube(BigInt(level))
    for (const right of w.observations) {
      if (right.power >= goal) {
        const duration = right.at - left.at
        bracket = {
          left: left.at,
          right: right.at,
          leftLevel: left.level,
          rightLevel: right.level,
          actual: null,
        }
        if (duration <= 0 || duration > DAY || right.power <= left.power) basis = wide
        else if (right.at <= issued) basis = expired
        else if (left.at < issued) basis = spans
        else {
          basis = right.power === goal ? '实测命中' : '神力插值'
          bracket.actual =
            left.at +
            Number(((goal - left.power) * BigInt(duration)) / (right.power - left.power))
        }
        break
      }
      left = right
    }
  }
  return { basis, bracket, usable: bracket?.actual != null }
}

function score(run: Frozen, w: Window, origin: number, round: number): Scored[] {
  return run.targets.map(({ level, rank, player, eta }) => {
    const result = crossing(w, level, run.issued)
    const bracket = result.bracket
    const scores = models.map((model) => {
      const at = eta[model]
      let status = result.basis
      let errorMs: number | null = null,
        outsideMs: number | null = null
      if (at === null) status = model === 'M0' ? '缺少正增长' : run.reason || '超出预测范围'
      else if (at <= run.issued) status = expired
      else if (bracket && bracket.actual !== null) {
        errorMs = at - bracket.actual
        outsideMs = Math.max(0, bracket.left - at, at - bracket.right)
      }
      return { model, eta: at, status, errorMs, outsideMs }
    })
    return { origin, round, level, rank, player, ...result, scores }
  })
}

function reading(w: Window, run: Frozen, hours: Horizon) {
  if (hours === '下一条') {
    const next = w.observations.find((p) => p.at > run.at)
    if (!next) return { status: w.stop, actual: null }
    return next.at <= run.issued
      ? { status: expired, actual: null, when: next.at }
      : { status: '实测', actual: next.level, when: next.at }
  }
  const when = run.at + hours * HOUR
  const none = (status: string) => ({ status, actual: null, when })
  if (when <= run.issued) return none(expired)
  if (!w.start || (w.stopAt !== undefined && w.stopAt <= when)) return none(w.stop)
  let left = w.start
  for (const right of w.observations) {
    if (right.at <= when) {
      left = right
      continue
    }
    if (left.at === when) break
    const duration = right.at - left.at
    if (duration <= 0 || duration > DAY) return none(wide)
    if (left.at < run.issued) return none(spans)
    const raw =
      left.power + ((right.power - left.power) * BigInt(when - left.at)) / BigInt(duration)
    return { status: '神力插值', actual: String(integerCubeRoot(raw)), when }
  }
  return left.at === when ? { status: '实测', actual: left.level, when } : none(w.stop)
}

function levelScores(run: Frozen, w: Window): LevelResult[] {
  return (['下一条', 6, 12, 24] as const).map((hours) => {
    const result = reading(w, run, hours)
    const scores = models.map((model) => {
      const estimated =
        result.when === undefined ? null : levelAfter(run, model, result.when - run.at)
      const error =
        estimated === null || result.actual === null
          ? null
          : String(BigInt(estimated) - BigInt(result.actual))
      return { model, estimated, error }
    })
    return { hours, ...result, scores }
  })
}

/** Project a privacy-safe report. Do not spread a receipt into a result object.
 * IDs, source strings, training inputs and personal identities stay in backups. */
export function report(
  history: History,
  asOf: number,
  entries: Entry[],
  mode?: Mode,
): ValidationReport {
  const selected = entries
    .filter((e) => e.kind === 'validation' && e.createdAt <= asOf)
    .map(receipt)
  const scope = mode ?? selected[0]?.mode ?? 'saved'
  const runs = selected.filter((r) => r.mode === scope)
  const signed: SignedSegments = new WeakMap()
  const index = versionIndex(history)
  if (scope === 'saved') runs.push(...previousRuns(history, asOf, { signed, index }))
  return fromRuns(history, asOf, runs.sort(order), scope, signed, index)
}

export function replayReport(history: History, asOf: number) {
  const signed: SignedSegments = new WeakMap()
  return fromRuns(history, asOf, historicalRuns(history, asOf, true, signed), 'replay', signed)
}
function fromRuns(
  history: History,
  asOf: number,
  runs: Frozen[],
  scope: Mode,
  signed: SignedSegments,
  index?: VersionIndex,
): ValidationReport {
  const visible = historyAt(history, asOf)
  const line = timeline(visible, asOf)
  const indices = new Map(line.points.map((p, i) => [p.id, i]))
  const linked = new Map(runs.map((r) => [r.origin, r.players]))
  let prefix: ReturnType<typeof playerPrefix> | undefined
  function playersAt(point: Point) {
    const signed = linked.get(point.id)
    if (signed || !point.observation) return signed ?? []
    prefix ??= playerPrefix(visible)
    const players = prefix(point.observation)
    linked.set(point.id, players)
    return players
  }
  const published = new WeakMap<Edge, Learning>()
  function learning(edge: Edge) {
    const previous = published.get(edge)
    if (previous) return previous
    const { ms, predicted, loss } = edge
    const sample = { ms, predicted, loss }
    published.set(edge, sample)
    return sample
  }
  const segments = new Map<number, ReturnType<typeof segmentOf>>()
  let inputs: ReturnType<typeof versions> | undefined
  const origins = runs.map((run, i): OriginResult => {
    const origin = i + 1
    const w = followup(run, line, indices.get(run.origin), playersAt, (point) => {
      let original = signed.get(run)
      if (!original && index) {
        if (unchangedPrefix(run, (inputs ??= versions(visible)))) return true
        original = readSegment(history, run, index)
      }
      const key = point.evidenceSegment ?? point.segment
      const segment = segments.get(key) ?? segmentOf(visible, line, point)
      segments.set(key, segment)
      return matchesSegment(original, segment)
    })
    const round = w.start?.round ?? run.round
    const { factor, reason, samples } = run.calibration
    return {
      origin,
      round,
      at: run.at,
      level: run.level,
      issued: run.issued,
      goal: { source: run.goal.source, level: run.goal.level },
      goalStatus: run.goalStatus,
      weights: { M3: run.weights.M3, M4: run.weights.M4 },
      policy: run.policy,
      reason: run.reason,
      calibration: {
        factor,
        reason,
        count: samples.length,
        missing: samples.filter((s) => s.missingTalent).length,
      },
      learning: run.edges.map(learning),
      targets: score(run, w, origin, round),
      levels: levelScores(run, w),
    }
  })
  return {
    format: 'idle-growth-eta-report',
    version: 'eta-1.0',
    mode: scope === 'saved' ? '提前保存' : '历史回放',
    asOf,
    origins,
    summary: summarize(origins),
  }
}
