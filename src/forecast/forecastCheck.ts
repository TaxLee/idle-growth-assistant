import { canCompare } from '../domain/cycles'
import { compareTimed, panelChanged, type Observation } from '../domain/history'
import { dateBounds } from '../domain/historyTime'
import { observedChanges } from '../domain/environments'
import { integerCubeRoot } from '../domain/power'
import type { HistoryTimeline } from '../domain/timeline'
import { evaluationPolicy } from './backtest'
import { bracketedPower } from './multiRound'
import { overviewDayTarget } from './horizons'
import { dayMs, hourMs } from './rates'
import type { ForecastResult } from './types'

export interface CheckDraft {
  basis: 'view' | 'observation'
  issuedAt: number
  targetAt: number
  originAt: number
  originId: string
  originLevel: string
  model: string
  predictedLevel: string
}
export interface ForecastCheck extends CheckDraft {
  id: string
  savedAt: number
}
export function checkId(draft: CheckDraft) {
  return JSON.stringify([
    draft.basis,
    draft.targetAt,
    draft.originId,
    draft.originAt,
    draft.originLevel,
    draft.model,
    draft.predictedLevel,
  ])
}

export function forecastCheckDraft(
  result: ForecastResult,
  basis: CheckDraft['basis'],
): CheckDraft | undefined {
  const {
    lastObservationId: originId,
    lastObservedAt: originAt,
    estimatedAt: targetAt,
    lastObservedLevel: originLevel,
    estimatedLevel: predictedLevel,
    modelId: model,
    asOf: issuedAt,
  } = result
  if (
    !originId ||
    originAt === undefined ||
    !originLevel ||
    !predictedLevel ||
    !model ||
    targetAt !==
      (basis === 'view' ? overviewDayTarget(issuedAt) : originAt + dayMs)
  )
    return undefined
  return {
    originId,
    originAt,
    originLevel,
    targetAt,
    predictedLevel,
    model,
    issuedAt,
    basis,
  }
}

interface CheckReading {
  status: string
  notes: string[]
  points: Observation[]
  source?: '实测' | '插值' | '转生起点'
  level?: bigint
  difference?: bigint
}
export function checkForecast(
  saved: ForecastCheck,
  timeline: HistoryTimeline,
  originId = saved.originId,
  changes = observedChanges(timeline.obs, timeline.known),
): CheckReading {
  const { observations, cycles, segments } = timeline.grouping
  const origin = observations.find((o) => o.id === originId)
  const notes: string[] = []
  const reading: CheckReading = { status: '', notes, points: [] }
  if (
    !origin ||
    origin.time.timestamp !== saved.originAt ||
    origin.level !== saved.originLevel
  )
    notes.push('预测起点已修订或缺失')
  const end = Math.min(timeline.asOf, saved.targetAt)
  const left = observations.findLast((o) => o.time.timestamp <= saved.targetAt)
  const exact = left?.time.timestamp === saved.targetAt
  const within = (row: Pick<Observation, 'time' | 'id' | 'sequence'>) =>
    row.time.timestamp <= end &&
    (origin && origin.time.timestamp === saved.originAt
      ? compareTimed(row, origin) > 0
      : row.time.timestamp > saved.originAt) &&
    (!exact || compareTimed(row, left) <= 0)
  if (
    cycles.some((c) => c.startTime !== undefined && within(c.observations[0]))
  )
    notes.push('中途转生')
  const names = new Set<string>()
  for (const event of changes) {
    const time = event.time
    const dated = time.precision === 'date'
    if (dated) {
      const { start, end: until } = dateBounds(time.date, time.timeZone)
      if (until <= saved.originAt || start > end) continue
    } else if (!within({ id: event.id, time, sequence: event.sequence }))
      continue
    const kind = {
      realm_change: '秘境变化',
      talent_change: '异能变化',
      upgrade: '强化记录',
      version_change: '版本变化',
    }[event.type]
    names.add(dated ? kind + '（具体时间待核实）' : kind)
  }
  notes.push(...names)
  if (timeline.asOf < saved.targetAt)
    return { ...reading, status: '等待目标时刻' }
  if (!left) return { ...reading, status: '缺少目标时刻附近的记录' }
  if (exact) {
    const synthetic = cycles.some((c) => c.startEventId === left.id)
    const level = BigInt(left.level)
    return {
      ...reading,
      status: '已有读数',
      source: synthetic ? '转生起点' : '实测',
      level,
      points: [left],
      difference: level - BigInt(saved.predictedLevel),
    }
  }
  const right = observations.find((o) => o.time.timestamp > saved.targetAt)
  if (!right) return { ...reading, status: '等待目标时刻之后的等级记录' }
  const points = [left, right]
  const segment = segments.find((s) => s.observations.includes(left))
  if (
    !segment ||
    !canCompare(segment, left, right) ||
    panelChanged(left, right)
  )
    return {
      ...reading,
      points,
      status: '目标前后跨轮、环境变化或等级不连续，无法插值',
    }
  if (
    right.time.timestamp - left.time.timestamp >
    evaluationPolicy.maxBracketHours * hourMs
  )
    return {
      ...reading,
      points,
      status: '目标前后两条记录相隔超过 24 小时，无法插值',
    }
  const level = integerCubeRoot(bracketedPower(left, right, saved.targetAt))
  return {
    ...reading,
    status: '已有读数',
    source: '插值',
    level,
    points,
    difference: level - BigInt(saved.predictedLevel),
  }
}
