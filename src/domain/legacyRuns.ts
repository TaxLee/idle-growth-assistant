import { verifyRunMath } from './legacyCurves'
import {
  bool,
  decode,
  digits,
  fields,
  integer,
  list,
  levelText,
  moment,
  requireField,
  sameDecoded,
  text,
} from './legacyFields'

type Interval = { gainRaw: string; elapsedMs: number }
type Personal = {
  reference: string
  version: string
  sampleIds: string[]
  updates: number
  timeScale: number
  selectionLogError: number
  lastErrorHours: number
  bands: { endLevel: number; rateAaPerDay: number }[]
  floor?: Interval
  tailRate?: number
}
export type LegacyCurve = {
  rateAaPerDay: number
  modelId?: string
  slopeAaPerDaySquared?: number
  personalRound?: Personal
  intervalRate?: Interval
}
type Inputs = [id: string, version: number, knownAt: number | null][]
type Goal = { source: '手填' | '计算器' | '未设置'; level?: string }
type Target = {
  level: string
  rank: number
  player: boolean
  eta: Record<'M0' | 'M1' | 'M2' | 'M3' | 'M4', number | null>
}
type Edge = {
  from: string
  to: string
  issued: number
  ms: number
  predicted: number[]
  loss: number[]
}
export type LegacyRun = {
  id: string
  version: 'eta-1.0'
  origin: string
  sequence: number
  at: number
  issued: number
  level: string
  cycle: string
  inputs: Inputs
  goal: Goal
  goalStatus: string
  targets: Target[]
  weights: { M3: number; M4: number }
  edges: Edge[]
  policy: string
  context: string
  reason: string
  curves: Record<'M0' | 'M1' | 'M2' | 'timed', LegacyCurve | null> & { adjusted: boolean }
  calibration: {
    samples: { cycle: string; ratio: number; missingTalent: boolean }[]
    factor: number | null
    reason: string
  }
}

function finite(value: unknown) {
  requireField(typeof value === 'number' && Number.isFinite(value), '模型参数须为有限数')
  return value
}
function positive(value: unknown) {
  const n = finite(value)
  requireField(n > 0, '模型参数须大于零')
  return n
}
function interval(value: unknown): Interval {
  const item = fields(value)
  return { gainRaw: digits(item.gainRaw, true), elapsedMs: integer(item.elapsedMs, 1) }
}
function personal(value: unknown): Personal {
  const p = fields(value)
  const bands = list(p.bands).map((x) => {
    const band = fields(x)
    return { endLevel: integer(band.endLevel, 1), rateAaPerDay: positive(band.rateAaPerDay) }
  })
  requireField(
    bands.every((b, i) => !i || b.endLevel > bands[i - 1].endLevel),
    '分段等级未递增',
  )
  return {
    reference: text(p.reference),
    version: text(p.version),
    sampleIds: list(p.sampleIds).map(text),
    updates: integer(p.updates),
    timeScale: positive(p.timeScale),
    selectionLogError: finite(p.selectionLogError),
    lastErrorHours: finite(p.lastErrorHours),
    bands,
    ...(p.floor !== undefined && { floor: interval(p.floor) }),
    ...(p.tailRate !== undefined && { tailRate: positive(p.tailRate) }),
  }
}
function curve(value: unknown): LegacyCurve | null {
  if (value === null) return null
  const c = fields(value)
  return {
    rateAaPerDay: positive(c.rateAaPerDay),
    ...(c.modelId !== undefined && { modelId: text(c.modelId) }),
    ...(c.intervalRate !== undefined && { intervalRate: interval(c.intervalRate) }),
    ...(c.personalRound !== undefined && { personalRound: personal(c.personalRound) }),
    ...(c.slopeAaPerDaySquared !== undefined && {
      slopeAaPerDaySquared: finite(c.slopeAaPerDaySquared),
    }),
  }
}

function inputs(value: unknown): Inputs {
  const seen = new Set<string>()
  return list(value).map((item) => {
    const triple = list(item)
    const id = text(triple[0])
    requireField(!seen.has(id) && triple.length === 3, '输入版本重复或缺失')
    seen.add(id)
    return [id, integer(triple[1]), triple[2] === null ? null : moment(triple[2])]
  })
}

function goal(value: unknown): Goal {
  const { source, level } = fields(value)
  requireField(
    source === '手填' || source === '计算器' || source === '未设置',
    '原目标来源有误',
  )
  requireField(source !== '未设置' || level === undefined, '原目标与来源不符')
  return { source, ...(level !== undefined && { level: levelText(level) }) }
}

function targets(value: unknown, level: string, goal: Goal, at: number): Target[] {
  const base = BigInt(level) / 1_000_000n
  const levels = [1n, 2n, 3n].map((i) => String((base + i) * 1_000_000n))
  const ranks = [1, 2, 3]
  if (goal.level && BigInt(goal.level) > BigInt(level) && !levels.includes(goal.level)) {
    ranks.unshift(0)
    levels.unshift(goal.level)
  }
  const rows = list(value)
  requireField(rows.length === levels.length, '目标数目有误')
  function arrival(ms: unknown) {
    if (ms === null) return null
    const time = moment(ms)
    requireField(time >= at, '到达时刻早于实测')
    return time
  }
  return rows.map((row, i) => {
    const target = fields(row)
    const player = levels[i] === goal.level
    requireField(
      target.level === levels[i] && target.rank === ranks[i] && target.player === player,
      '目标与当时的实测或玩家目标不符',
    )
    const { M0, M1, M2, M3, M4 } = fields(target.eta)
    return {
      level: levels[i],
      rank: ranks[i],
      player,
      eta: {
        M0: arrival(M0),
        M1: arrival(M1),
        M2: arrival(M2),
        M3: arrival(M3),
        M4: arrival(M4),
      },
    }
  })
}
function calibration(value: unknown) {
  const c = fields(value)
  const samples = list(c.samples).map((x) => {
    const sample = fields(x)
    return {
      cycle: text(sample.cycle),
      ratio: positive(sample.ratio),
      missingTalent: bool(sample.missingTalent),
    }
  })
  const factor = c.factor === null ? null : positive(c.factor)
  return { samples, factor, reason: text(c.reason) }
}
function edge(value: unknown): Edge {
  const sample = fields(value)
  const predicted = list(sample.predicted).map((ms) => integer(ms, 1))
  const loss = list(sample.loss).map(finite)
  requireField(predicted.length === 3 && loss.length === 3, '学习样本不完整')
  return {
    from: text(sample.from),
    to: text(sample.to),
    issued: moment(sample.issued),
    ms: integer(sample.ms, 1),
    predicted,
    loss,
  }
}

export function legacyRun(value: unknown): LegacyRun {
  return decode('预测验证', (): LegacyRun => {
    const r = fields(value)
    const { version, reason } = r
    const origin = text(r.origin)
    const issued = moment(r.issued)
    const at = moment(r.at)
    const id = text(r.id)
    requireField(
      version === 'eta-1.0' && id === version + ':' + issued + ':' + origin && at <= issued,
      '编号、版本或签发时间不符',
    )
    requireField(typeof reason === 'string', '缺少模型说明')
    const c = fields(r.curves)
    const weights = fields(r.weights)
    const level = levelText(r.level)
    const original = goal(r.goal)
    const run: LegacyRun = {
      id,
      version,
      origin,
      issued,
      at,
      level,
      reason,
      sequence: integer(r.sequence),
      cycle: text(r.cycle),
      inputs: inputs(r.inputs),
      goal: original,
      goalStatus: text(r.goalStatus),
      targets: targets(r.targets, level, original, at),
      context: text(r.context),
      policy: text(r.policy),
      edges: list(r.edges).map(edge),
      calibration: calibration(r.calibration),
      weights: { M3: finite(weights.M3), M4: finite(weights.M4) },
      curves: {
        M0: curve(c.M0),
        M1: curve(c.M1),
        M2: curve(c.M2),
        timed: curve(c.timed),
        adjusted: bool(c.adjusted),
      },
    }
    requireField(
      run.inputs.some(([id]) => id === origin),
      '缺少起点实测',
    )
    requireField(sameDecoded(value, run), '含无法识别的验证字段')
    verifyRunMath(run)
    return run
  })
}

// Only remap reference-bearing fields. A player's label or an arbitrary string
// matching a record id is not an alias. The decoder always returns a detached copy.
export function remapLegacyRun(
  value: unknown,
  aliases: ReadonlyMap<string, string>,
): LegacyRun {
  const run = legacyRun(value)
  const resolve = (id: string) => aliases.get(id) ?? id
  const cycle = (id: string) => (id.startsWith('cycle:') ? 'cycle:' + resolve(id.slice(6)) : id)
  run.origin = resolve(run.origin)
  run.id = run.version + ':' + run.issued + ':' + run.origin
  run.cycle = cycle(run.cycle)
  // The original snapshot appends events after observations. ID order can
  // change under aliases, but the signed tuple order must survive a merge.
  for (const input of run.inputs) input[0] = resolve(input[0])
  for (const item of run.edges) {
    item.from = resolve(item.from)
    item.to = resolve(item.to)
  }
  for (const sample of run.calibration.samples) sample.cycle = cycle(sample.cycle)
  for (const c of [run.curves.M0, run.curves.M1, run.curves.M2, run.curves.timed]) {
    if (c?.personalRound) c.personalRound.sampleIds = c.personalRound.sampleIds.map(resolve)
  }
  run.context = decode('预测验证', () => {
    const [events, uncertain, environment, first] = list(JSON.parse(run.context))
    return JSON.stringify([
      list(events).map(text).map(resolve).sort(),
      list(uncertain).map(text).map(resolve).sort(),
      fields(environment),
      resolve(text(first)),
    ])
  })
  return run
}
