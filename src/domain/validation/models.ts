import priorMetadata from '../../model-data/author-prior.json'
import { median } from './summary'
import { elapsed, flatCurve, growthFloor, powerAfter, type Curve } from '../abc'
import { estimate, type Options } from '../forecast'
import type { History, Observation, Point, Timeline } from '../model'
import { cube, integerCubeRoot, parseLevel } from '../power'
import { DAY, HOUR } from '../time'
import { confirmedRealm, timeline } from '../timeline'
import type {
  Base,
  Calibration,
  Edge,
  Eta,
  Frozen,
  Goal,
  Model,
  Target,
  Weights,
} from './types'

/** Only effective levels are recorded. Invalid player text must not appear in an export. */
export function targets(level: string, input: string | Goal = '') {
  const now = BigInt(level)
  const goal: Goal = {
    source: typeof input === 'string' ? (input.trim() ? '手填' : '未设置') : input.source,
  }
  let goalStatus = '未设置'
  if (goal.source !== '未设置') {
    try {
      const requested = parseLevel(typeof input === 'string' ? input : (input.level ?? ''))
      goal.level = String(requested)
      goalStatus = requested > now ? '已记录' : '已达标'
    } catch {
      goalStatus = '输入无效'
    }
  }
  const million = 1000000n
  const targets: Target[] = [1, 2, 3].map((rank) => {
    const next = String((now / million + BigInt(rank)) * million)
    return { rank, level: next, player: next === goal.level }
  })
  if (goal.level && BigInt(goal.level) > now && !targets.some((t) => t.player)) {
    targets.unshift({ rank: 0, level: goal.level, player: true })
  }
  return { goal, goalStatus, targets }
}

// A shared timestamp contributes a single final reading to a speed estimate.
function anchors(points: Point[]) {
  return points.filter((p, i) => p.at !== points[i + 1]?.at)
}
export function sameSegment(a: Point, b?: Point) {
  return (
    b !== undefined &&
    a.round === b.round &&
    a.environment === b.environment &&
    (a.evidenceSegment ?? a.segment) === (b.evidenceSegment ?? b.segment)
  )
}
function speed(a: Point, b: Point) {
  const dt = b.at - a.at
  if (
    dt < HOUR ||
    dt > DAY ||
    !sameSegment(a, b) ||
    a.uncertain ||
    b.uncertain ||
    a.power >= b.power
  )
    return
  const v = Number(b.power - a.power) / dt
  return Number.isFinite(v) ? v : undefined
}
function comparable(a: Point, b: Point) {
  return (
    !!a.realm &&
    a.realm === b.realm &&
    (!a.talent || !b.talent || a.talent === b.talent) &&
    (!a.version || !b.version || a.version === b.version)
  )
}
export function calibrate(data: History, line: Timeline): Calibration {
  const samples: Calibration['samples'] = []
  const omit = (reason: string) => ({ reason, samples, factor: null })
  if (line.mixedPlayers || line.latest?.uncertain || line.environmentChanged)
    return omit('环境不确定')
  if (line.current?.start === undefined) return omit('非转生首段')
  if (anchors(line.current.points).length !== 2) return omit('非转生首段')
  // The confirmed alias belongs to one particular dated event. Normalizing
  // every text match would accidentally admit unrelated personal records.
  const canonical = confirmedRealm()
  const events = data.events.map((e) =>
    e.type === 'realm_change' &&
    e.id === canonical.id &&
    e.source === 'confirmed_history' &&
    e.time.precision === 'date' &&
    e.time.date === '2026-10-19' &&
    e.realmName === '遗忘 IV'
      ? { ...e, realmName: '遗忘次元 · 异能 IV' }
      : e,
  )
  const training = events.some((e, i) => e !== data.events[i])
    ? timeline({ ...data, events }, line.asOf)
    : line
  const [start, first] = anchors(training.current?.points ?? [])
  if (!first || start.level !== '1' || !sameSegment(first, start)) return omit('非转生首段')
  if (!speed(start, first)) return omit('首段须为 1–24 小时正增长')
  if (!first.realm) return omit('秘境未知')
  for (const round of training.rounds) {
    if (round.end === undefined) continue
    const [a, b, c] = anchors(round.points)
    if (!c || a.level !== '1' || !comparable(b, first) || !comparable(c, first)) continue
    const s1 = speed(a, b),
      s2 = speed(b, c)
    if (!s1 || !s2 || !Number.isFinite(s2 / s1)) continue
    samples.push({ cycle: a.id, ratio: s2 / s1, missingTalent: !b.talent || !first.talent })
  }
  if (samples.length < 3) return omit('可比历史不足三轮')
  return {
    samples,
    factor: Math.max(1, median(samples.map((s) => s.ratio)) ?? 1),
    reason: '首段校准',
  }
}

// Earlier backfills can renumber every round. A paired level 1 can also
// replace its synthetic first point without changing the rebirth itself.
export function sameCycle(first: Point | undefined, run: Frozen) {
  return first?.id === run.cycle || first?.event?.id === run.cycle
}

function usable(point: Point, first: Point | undefined, run: Frozen) {
  return (
    sameCycle(first, run) &&
    point.at === run.at &&
    point.level === run.level &&
    point.sequence === run.sequence &&
    !point.uncertain &&
    (point.environment ?? '') === run.context
  )
}

export function identity(points: Point[]) {
  return [
    ...new Set(
      points.flatMap((p) => (p.observation?.playerId ? [p.observation.playerId] : [])),
    ),
  ].sort()
}
export function conflict(...sets: string[][]) {
  return new Set(sets.flat()).size > 1
}

export type LearningCache = WeakMap<Frozen, { observation: Observation; edge: Edge }>

// Rebuild evidence from adjacent current pairs on every issue. Never feed
// yesterday's average back into itself after a correction or duplicate save.
function learn(
  line: Timeline,
  prior: Map<string, Frozen>,
  players: string[],
  learned?: LearningCache,
  unchanged?: (run: Frozen) => boolean,
) {
  const edges: Edge[] = []
  const points = anchors(line.current?.points.filter((p) => sameSegment(p, line.latest)) ?? [])
  // After deleting explicit player rows the remaining readings may be
  // anonymous, but their previously issued curves still carry that identity.
  // There is no reliable way to choose between two such players.
  if (
    !players.length &&
    new Set(points.flatMap((p) => prior.get(p.id)?.players ?? [])).size > 1
  )
    return edges
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i]
    const run = prior.get(a.id)
    if (
      !run ||
      !usable(a, line.current?.points[0], run) ||
      (unchanged && !unchanged(run)) ||
      b.power <= a.power ||
      b.uncertain ||
      run.issued >= b.at
    )
      continue
    const next = prior.get(b.id)
    if (conflict(players, run.players, next?.players ?? [])) continue
    const cached = learned?.get(run)
    if (cached && cached.observation === b.observation) {
      edges.push(cached.edge)
      continue
    }
    if (run.inputs.some(([id]) => id === b.id)) continue
    const ms = b.at - a.at
    const predicted: number[] = []
    for (const model of ['M0', 'M1', 'M2'] as const) {
      const eta = arrival(run, model, b.level)
      if (eta !== null && eta > run.at) predicted.push(eta - run.at)
    }
    if (predicted.length !== 3) continue
    const loss = predicted.map((pred) => Math.abs(Math.log(pred / ms)))
    const edge = { from: a.id, to: b.id, issued: run.issued, ms, predicted, loss }
    edges.push(edge)
    if (b.observation) learned?.set(run, { observation: b.observation, edge })
  }
  return edges
}
export function weights(edges: Edge[]): Weights {
  if (!edges.length) return { M3: 1, M4: 1 }
  const loss = (i: number) => edges.reduce((sum, e) => sum + e.loss[i], 0) / edges.length
  const base = loss(0)
  // Normalize exp(-E) in log space to keep the published rounding convention.
  return { M3: 1 / (1 + Math.exp(loss(1) - base)), M4: 1 / (1 + Math.exp(loss(2) - base)) }
}

type Projection = Pick<Frozen, 'curves' | 'weights' | 'at' | 'level' | 'calibration'>
function duration(c: Curve | undefined, raw: bigint) {
  if (!c) return null
  try {
    return elapsed(c, raw)
  } catch {
    return null
  }
}
function time(run: Projection, model: Model, raw: bigint) {
  const { curves, weights } = run
  if (model !== 'M3' && model !== 'M4') return duration(curves[model], raw)
  const main = duration(model === 'M3' ? curves.M1 : curves.M2, raw)
  if (main === null || weights[model] === 1) return main
  const baseline = duration(curves.M0, raw)
  return baseline === null
    ? main
    : Math.round(main * weights[model] + baseline * (1 - weights[model]))
}
export function arrival(run: Projection, model: Model, level: string): number | null {
  const raw = cube(BigInt(level))
  if (raw <= cube(BigInt(run.level))) return run.at
  if (BigInt(level) > BigInt(Number.MAX_SAFE_INTEGER)) return null
  const dt = time(run, model, raw)
  return dt !== null && Number.isSafeInteger(dt) && run.at + dt <= 8640000000000000
    ? run.at + dt
    : null
}
export function projections(run: Projection, level: string): Eta {
  return {
    M0: arrival(run, 'M0', level),
    M1: arrival(run, 'M1', level),
    M2: arrival(run, 'M2', level),
    M3: arrival(run, 'M3', level),
    M4: arrival(run, 'M4', level),
  }
}

function safeLevel(level: bigint) {
  return level > BigInt(Number.MAX_SAFE_INTEGER) ? null : String(level)
}
function forward(curve: Curve | undefined, ms: number) {
  if (!curve) return null
  try {
    return safeLevel(integerCubeRoot(powerAfter(curve, ms)))
  } catch {
    return null
  }
}
export function levelAfter(run: Projection, model: Model, ms: number): string | null {
  if (!Number.isSafeInteger(ms) || ms < 0) return null
  if (!ms) return run.level
  if (!safeLevel(BigInt(run.level))) return null
  if (model === 'M1' || (model === 'M2' && !run.calibration.factor))
    return forward(run.curves.timed, ms)
  if (model === 'M2' && !run.curves.M2) return null
  if (model === 'M0' || model === 'M2') return forward(run.curves[model], ms)
  const primary = model === 'M3' ? run.curves.M1 : run.curves.M2
  if (!primary) return null
  // Blended ETA is monotonic. Search integer levels against the same rounded
  // duration used at issue, including any accelerated tail beyond the last band.
  let lo = BigInt(run.level),
    hi = lo * 2n
  const arrived = (level: bigint) => {
    const duration = time(run, model, cube(level))
    return duration !== null && duration <= ms
  }
  while (arrived(hi)) {
    lo = hi
    hi *= 2n
  }
  while (hi - lo > 1n) {
    const mid = (hi + lo) / 2n
    if (arrived(mid)) lo = mid
    else hi = mid
  }
  return safeLevel(lo)
}

export function fit(
  data: History,
  line: Timeline,
  prior: Map<string, Frozen>,
  options?: Options,
  learned?: LearningCache,
  unchanged?: (run: Frozen) => boolean,
) {
  const players = identity(line.points)
  const m1 = estimate(line, options)
  const calibration = calibrate(data, line)
  const enabled = !line.environmentChanged && !line.latest?.uncertain && !line.mixedPlayers
  const base = enabled
    ? growthFloor(line.current?.points.filter((p) => sameSegment(p, line.latest)) ?? [])
    : undefined
  const factor = calibration.factor
  let calibrated: Curve | undefined
  if (factor && base && Number.isFinite(base.rate * factor)) {
    calibrated = flatCurve(BigInt(base.start), base.rate * factor, base)
  }
  const curves: Partial<Record<Base | 'timed', Curve>> = {
    M0: base,
    M1: m1.eta,
    M2: calibrated ?? m1.eta,
    timed: m1.fixed,
  }
  const edges = enabled ? learn(line, prior, players, learned, unchanged) : []
  for (const edge of edges)
    for (const id of [edge.from, edge.to]) {
      const evidence = prior.get(id)
      if (evidence)
        for (const player of evidence.players)
          if (!players.includes(player)) players.push(player)
    }
  const policy = [m1.model ?? '无估速', priorMetadata.version]
  if (m1.eta?.abc) policy.push(m1.eta.abc.version, m1.eta.abc.name)
  return {
    players,
    curves,
    edges,
    weights: weights(edges),
    calibration,
    policy: policy.join('/'),
    reason: m1.eta ? '' : enabled ? '有效测速不足' : '当前环境不可用',
  }
}
