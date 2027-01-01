import { powerAfter, type Curve } from '../abc'
import { estimate, project } from '../forecast'
import type { Timeline } from '../model'
import { cube, integerCubeRoot } from '../power'
import { check, list, object, raw, text } from '../validateFields'
import type { PlanStep } from './model'

// A first reset can happen a few minutes early or late. Only a fixed-time
// prediction made from the original measured level can be re-timed safely.
// Persist the rates and breakpoints instead of fitting today's history.
export function firstCurve(line: Timeline, first: PlanStep): Curve | undefined {
  if (!line.latest || first.kind !== 'reset' || first.at <= line.latest.at) return
  const fit = estimate(line)
  const prediction = project(fit, { kind: 'time', timestamp: first.at })
  if (!fit.fixed || prediction.level !== first.level) return
  const { start, pieces, rate, ids } = fit.fixed
  const sourceIds = new Set(first.evidence)
  if (!ids.every((id) => sourceIds.has(id))) return
  return { start, pieces, rate, ids }
}

function positive(n: unknown) {
  check(typeof n === 'number' && Number.isFinite(n) && n > 0, '冻结增速无效。')
}

export function validateCurve(
  value: unknown,
  origin: string,
  ids: Set<string>,
): asserts value is Curve {
  object(value, ['start', 'rate', 'ids', 'pieces'])
  let previous = cube(origin)
  check(value.start === String(previous), '冻结曲线的起点不符。')
  positive(value.rate)
  list(value.ids)
  for (const id of value.ids) {
    text(id, '测量编号')
    check(ids.has(id), '缺少首转曲线依据。')
  }
  list(value.pieces)
  check(value.pieces.length > 0, '缺少首转预测速度。')
  for (const [index, piece] of value.pieces.entries()) {
    object(piece, ['num', 'den', 'rate', 'end'])
    positive(piece.rate)
    raw(piece.num)
    raw(piece.den)
    check(piece.num !== '0' && piece.den !== '0', '单位时间内应有正增长。')
    if (piece.end === undefined) check(index === value.pieces.length - 1, '缺少预测分段终点。')
    else {
      raw(piece.end)
      check(BigInt(piece.end) > previous, '预测分段顺序有误。')
      previous = BigInt(piece.end)
    }
  }
}
export function timedLevel(curve: Curve, elapsed: number) {
  return integerCubeRoot(powerAfter(curve, elapsed))
}
