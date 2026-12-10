import { type Cycle, type EnvironmentSegment } from '../domain/cycles'
import { panelChanged, type Observation } from '../domain/history'
import { integerCubeRoot } from '../domain/power'
import type { HistoryTimeline } from '../domain/timeline'
import { bracketedPower } from '../forecast/multiRound'

type Source = '实测' | '转生起点'
type Evidence = { row: Observation; source: Source }
export interface RoundComparison {
  current: Observation
  currentSource: Source
  age?: number
  previous?: { level: bigint; source: Source | '插值' }
  difference?: bigint
  evidence: Evidence[]
  reason?: string
  conditions: string[]
}

function sourceOf(row: Observation, cycle: Cycle): Source {
  return row.id === cycle.startEventId ? '转生起点' : '实测'
}

export function compareLastRounds(
  timeline: HistoryTimeline,
): RoundComparison | undefined {
  const { cycles, segments } = timeline.grouping
  const active = cycles.at(-1),
    prior = cycles.at(-2)
  const current = active?.observations.at(-1)
  if (!active || !current) return undefined
  const result: RoundComparison = {
    current,
    currentSource: sourceOf(current, active),
    evidence: [],
    conditions: [],
  }
  if (active.startTime === undefined)
    return { ...result, reason: '本轮转生时刻未记录。' }
  const age = current.time.timestamp - active.startTime
  result.age = age
  if (!prior) return { ...result, reason: '尚无上轮历史可供对照。' }
  const evidenceFor = (rows: Observation[]) =>
    rows.map((row) => ({ row, source: sourceOf(row, prior) }))
  if (prior.startTime === undefined)
    return {
      ...result,
      reason: '上轮转生时刻未记录。',
      evidence: evidenceFor(prior.observations.slice(-2)),
    }
  const at = prior.startTime + age
  const rows = prior.observations
  const left = rows.findLast((r) => r.time.timestamp <= at)
  const exact = left?.time.timestamp === at
  const right = exact ? left : rows.find((r) => r.time.timestamp > at)
  const points =
    exact && left ? [left] : left && right ? [left, right] : rows.slice(-2)
  result.evidence = evidenceFor(points)
  if (!left || !right) return { ...result, reason: '上轮记录未覆盖这个轮龄。' }

  const segmentOf = (row: Observation) =>
    segments.find((segment) => segment.observations.includes(row))
  const priorSegment = segmentOf(left)!
  if (!exact) {
    if (BigInt(right.level) < BigInt(left.level))
      return { ...result, reason: '上轮这两条记录之间等级下降，需先核对。' }
    if (panelChanged(left, right))
      return { ...result, reason: '上轮这两条记录的属性面板不同，无法插值。' }
    if (priorSegment.uncertain || !priorSegment.observations.includes(right))
      return {
        ...result,
        reason:
          '上轮这两条记录之间的成长环境已变化或变更时间待核实，无法插值。',
      }
  }

  const level = exact
    ? BigInt(left.level)
    : integerCubeRoot(bracketedPower(left, right, at))
  result.previous = { level, source: exact ? sourceOf(left, prior) : '插值' }
  result.difference = BigInt(current.level) - level

  const currentSegment = segmentOf(current)!
  const addChanges = (
    name: string,
    cycle: Cycle,
    segment: EnvironmentSegment,
  ) => {
    const initial = segmentOf(cycle.observations[0])!
    const initialIds = new Set(initial.eventIds)
    const since = new Set(segment.eventIds.filter((id) => !initialIds.has(id)))
    if (since.size) {
      const changes = timeline.known.filter((e) => since.has(e.id))
      if (changes.some((e) => e.type === 'upgrade'))
        result.conditions.push(name + '有强化记录')
      if (
        changes.some((e) => e.type === 'realm_change') ||
        cycle.observations.some((o) => o.observedRealm && since.has(o.id))
      )
        result.conditions.push(name + '有秘境更新')
    }
    if (segment.uncertain) result.conditions.push(name + '环境时刻待核实')
  }
  addChanges('本轮', active, currentSegment)
  addChanges('上轮', prior, priorSegment)
  const currentRealm = currentSegment.state.realmName,
    priorRealm = priorSegment.state.realmName
  if (currentRealm && priorRealm && currentRealm !== priorRealm)
    result.conditions.push('两轮秘境不同')
  return result
}
