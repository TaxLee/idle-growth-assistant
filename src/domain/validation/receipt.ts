import { fittedPiece } from '../abc'
import {
  bool,
  decode,
  digits,
  fields,
  integer,
  list,
  moment,
  record,
  requireField,
  text,
} from '../legacyFields'
import type { Entry } from '../model'
import { cube } from '../power'
import { projections, targets, weights } from './models'
import { models, type Frozen } from './types'

export function receiptId(mode: Frozen['mode'], origin: string) {
  return 'validation:' + mode + ':' + origin
}
export function encode(run: Frozen): Entry {
  return {
    kind: 'validation',
    id: receiptId(run.mode, run.origin),
    createdAt: run.issued,
    payload: JSON.stringify(run),
  }
}
// Math.log and Math.exp can differ by a few ulps between browsers. Keep
// integer timestamps, measured power fractions, versions and IDs exact.
function close(a: number, b: number) {
  return Math.abs(a - b) <= 32 * Number.EPSILON * Math.max(1, Math.abs(a), Math.abs(b))
}

function fitted(value: Record<string, unknown>) {
  if (typeof value.rate !== 'number' || value.rate <= 0 || typeof value.num !== 'string')
    return false
  const part = fittedPiece(value.rate)
  return value.num === part.num && value.den === part.den
}
export function sameEvidence(actual: unknown, expected: unknown): boolean {
  if (actual === expected) return true
  if (typeof actual === 'number' && typeof expected === 'number') {
    return (
      (!Number.isSafeInteger(actual) || !Number.isSafeInteger(expected)) &&
      close(actual, expected)
    )
  }
  if (Array.isArray(actual) && Array.isArray(expected)) {
    return (
      actual.length === expected.length &&
      actual.every((item, i) => sameEvidence(item, expected[i]))
    )
  }
  if (!record(actual) || !record(expected)) return false
  const rounding = actual.rate !== expected.rate && fitted(actual) && fitted(expected)
  const keys = new Set([...Object.keys(actual), ...Object.keys(expected)])
  for (const key of keys) {
    if (rounding && (key === 'num' || key === 'den')) continue
    if (!sameEvidence(actual[key], expected[key])) return false
  }
  return true
}

function finite(n: unknown) {
  requireField(typeof n === 'number' && Number.isFinite(n), '模型参数不完整')
  return n
}
function positive(n: unknown) {
  requireField(finite(n) > 0, '速率须为正')
}
function string(value: unknown) {
  requireField(typeof value === 'string', '说明格式不正确')
}

function checkCurves(raw: unknown, level: string) {
  const curves = fields(raw)
  for (const [key, value] of Object.entries(curves)) {
    requireField(['M0', 'M1', 'M2', 'timed'].includes(key), '曲线名称不符')
    const curve = fields(value)
    let start = cube(BigInt(level))
    requireField(curve.start === String(start), '曲线起点不符')
    positive(curve.rate)
    list(curve.ids).forEach(text)
    const parts = list(curve.pieces)
    requireField(parts.length > 0, '缺少分段速度')
    for (const [i, rawPart] of parts.entries()) {
      const p = fields(rawPart)
      positive(p.rate)
      digits(p.num, true)
      digits(p.den, true)
      if (p.end !== undefined) {
        const end = BigInt(digits(p.end, true))
        requireField(end > start, '分段终点不递增')
        start = end
      } else requireField(i === parts.length - 1, '分段终点缺失')
    }
    if (curve.abc !== undefined) {
      const abc = fields(curve.abc)
      text(abc.name)
      text(abc.version)
      positive(abc.scale)
      finite(abc.error)
      integer(abc.updates)
      digits(abc.limit, true)
      if (abc.bias !== undefined) finite(abc.bias)
    }
  }
}

function checkShape(value: unknown): asserts value is Frozen {
  const r = fields(value)
  requireField(
    r.version === 'eta-1.0' && (r.mode === 'saved' || r.mode === 'replay'),
    '版本不兼容',
  )
  text(r.origin)
  text(r.cycle)
  integer(r.round, 1)
  integer(r.sequence)
  const level = digits(r.level, true)
  requireField(moment(r.at) <= moment(r.issued), '签发早于实测')
  string(r.reason)
  text(r.policy)
  string(r.context)
  list(r.players).forEach(text)
  const ids = new Set<string>()
  for (const item of list(r.inputs)) {
    const ref = list(item)
    const id = text(ref[0])
    requireField(ref.length === 3 && !ids.has(id), '输入版本不完整或重复')
    ids.add(id)
    integer(ref[1])
    if (ref[2] !== null) moment(ref[2])
  }
  requireField(ids.has(text(r.origin)), '缺少起点凭据')
  checkCurves(r.curves, level)
  const c = fields(r.calibration)
  text(c.reason)
  if (c.factor !== null) requireField(finite(c.factor) >= 1, '首段倍率无效')
  for (const sample of list(c.samples)) {
    const s = fields(sample)
    text(s.cycle)
    positive(s.ratio)
    bool(s.missingTalent)
  }
  const w = fields(r.weights)
  for (const x of [w.M3, w.M4]) requireField(finite(x) >= 0 && finite(x) <= 1, '权重超出范围')
  for (const item of list(r.edges)) {
    const e = fields(item)
    requireField(ids.has(text(e.from)) && ids.has(text(e.to)), '学习记录丢失')
    moment(e.issued)
    const actual = integer(e.ms, 1)
    const loss = list(e.loss)
    const predicted = list(e.predicted)
    requireField(predicted.length === 3 && loss.length === 3, '学习样本不完整')
    predicted.forEach((value, i) => {
      requireField(
        close(finite(loss[i]), Math.abs(Math.log(integer(value, 1) / actual))),
        '学习误差不符',
      )
    })
  }
  const goal = fields(r.goal)
  requireField(
    goal.source === '手填' || goal.source === '计算器' || goal.source === '未设置',
    '目标来源无效',
  )
  if (goal.level !== undefined) digits(goal.level, true)
  text(r.goalStatus)
  for (const item of list(r.targets)) {
    const t = fields(item)
    integer(t.rank)
    bool(t.player)
    digits(t.level, true)
    const scores = fields(t.eta)
    for (const model of models) if (scores[model] !== null) moment(scores[model])
  }
}

export function receipt(entry: Entry): Frozen {
  return decode('预测验证', () => {
    requireField(entry.kind === 'validation', '保存类型不符')
    const run: unknown = JSON.parse(entry.payload)
    checkShape(run)
    requireField(
      entry.id === receiptId(run.mode, run.origin) && entry.createdAt === run.issued,
      '签发信息不一致',
    )
    const expected = targets(run.level, run.goal)
    requireField(
      expected.goalStatus === run.goalStatus && expected.targets.length === run.targets.length,
      '目标数量或状态不符',
    )
    const w = weights(run.edges)
    requireField(close(w.M3, run.weights.M3) && close(w.M4, run.weights.M4), '学习权重不符')
    for (const [i, t] of run.targets.entries()) {
      const target = expected.targets[i]
      requireField(
        t.level === target.level && t.player === target.player && t.rank === target.rank,
        '目标顺序或内容不符',
      )
      const projected = projections(run, t.level)
      requireField(
        models.every((m) => projected[m] === t.eta[m]),
        '预测时刻与冻结曲线不符',
      )
    }
    return run
  })
}

export function validateReceipt(entry: Entry) {
  receipt(entry)
}

// Resolve only references. In particular, an observation id can be identical to
// a player's name, level, realm label or ID without referring to that value.
export function remapValidation(entry: Entry, ids: ReadonlyMap<string, string>): Entry {
  if (entry.kind !== 'validation' || !ids.size) return entry
  const run = receipt(entry)
  const resolve = (id: string) => ids.get(id) ?? id
  if (!run.inputs.some(([id]) => resolve(id) !== id)) return entry
  run.origin = resolve(run.origin)
  run.cycle = resolve(run.cycle)
  for (const input of run.inputs) input[0] = resolve(input[0])
  for (const edge of run.edges) {
    edge.from = resolve(edge.from)
    edge.to = resolve(edge.to)
  }
  for (const sample of run.calibration.samples) sample.cycle = resolve(sample.cycle)
  for (const curve of Object.values(run.curves)) curve.ids = curve.ids.map(resolve)
  if (run.context)
    run.context = decode('预测验证', () => {
      const state = list(JSON.parse(run.context))
      // Environment.snapshot stores a realm label as [name], an unnamed
      // event as [null, id] and the last upgrade as the fourth context value.
      if (typeof state[0] === 'string') {
        const realm = list(JSON.parse(state[0]))
        if (realm[0] === null && typeof realm[1] === 'string')
          state[0] = JSON.stringify([null, resolve(realm[1])])
      }
      if (typeof state[3] === 'string') state[3] = resolve(state[3])
      return JSON.stringify(state)
    })
  return encode(run)
}
