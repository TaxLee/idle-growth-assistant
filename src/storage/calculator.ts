import {
  measurementMismatch,
  workbookZone,
} from '../domain/calculatorMeasurement'
import { reviseRecord } from '../domain/history'
import { segmentCycles } from '../domain/cycles'
import type {
  HistoryEvent,
  HistoryRecord,
  Observation,
} from '../domain/history'
import { parseInstant } from '../domain/historyTime'
import {
  validateWorkbookMeasurement,
  type WorkbookScenario,
} from '../domain/workbookScenario'
import { positionRecord, type RecordPosition } from '../domain/recordOrder'
import { jsonEqual } from './jsonEqual'
import { db } from './db'
import { advanceRevision, readHistory, requireRevision } from './history'
import { validateObservation } from './validation'

/** Store the confirmed reset and measured level together, reusing existing history at both instants. */
export async function saveCalculatorObservation(
  input: WorkbookScenario,
  asOf: number,
  database = db,
  confirmation?: { revision: number; recordId?: string },
) {
  validateWorkbookMeasurement(input)
  const zone = workbookZone
  const time = parseInstant(input.observedAt, zone)
  const reset = parseInstant(input.rebirthAt, zone)
  const level = BigInt(input.level).toString()
  if (time.timestamp > asOf)
    throw new Error('观测时间晚于现在，请核对实测时间。')
  if (level === '1' && reset.timestamp !== time.timestamp)
    throw new Error('1 级记录会开启新一轮，请核对转生时间与观测时间。')
  return database.transaction('rw', database.tables, async () => {
    if (confirmation) await requireRevision(database, confirmation.revision)
    const history = await readHistory(database)
    const groups = segmentCycles(history.observations, history.events)
    const starts = groups.cycles.filter((c) => c.startTime === reset.timestamp)
    if (
      starts.length > 1 ||
      groups.cycles.some(
        (c) =>
          c.startTime !== undefined &&
          c.startTime > reset.timestamp &&
          c.startTime < time.timestamp,
      )
    )
      throw new Error('填写的转生时间与已有周期冲突，请在记录页核对。')
    const sameTime = history.observations.filter(
      (o) => o.time.timestamp === time.timestamp,
    )
    const matches = sameTime.filter((o) => o.level === level)
    if (
      matches.length > 1 ||
      (!matches.length && sameTime.length && reset.timestamp !== time.timestamp)
    )
      throw new Error('同一时刻已有其他等级，请在记录页核对。')
    const existing = matches[0]
    if (confirmation?.recordId && confirmation.recordId !== existing?.id)
      throw new Error('待核对实测已改变，请刷新。')
    if (existing?.calculator) {
      const cycle = groups.cycles.find((c) =>
        c.observations.some((o) => o.id === existing.id),
      )
      const mismatch = measurementMismatch(existing, cycle?.startTime)
      if (!mismatch && jsonEqual(existing.calculator, input)) return false
      if (!confirmation || confirmation.recordId !== existing.id || !mismatch)
        throw new Error('这次观测已保存过计算器数据，请核对观测时间。')
    }
    const timeline = [...history.observations, ...history.events]
    async function place(value: HistoryRecord, position: RecordPosition) {
      const { row, reordered } = positionRecord(value, timeline, position)
      for (const item of [
        ...reordered.map((r) =>
          reviseRecord(
            r,
            timeline.find((old) => old.id === r.id)!,
            asOf,
          ),
        ),
        row,
      ]) {
        if ('level' in item) await database.observations.put(item)
        else await database.events.put(item)
        const idx = timeline.findIndex((r) => r.id === item.id)
        if (idx < 0) timeline.push(item)
        else timeline[idx] = item
      }
    }
    if (!starts.length && level !== '1') {
      const event: HistoryEvent = {
        id: crypto.randomUUID(),
        sequence: 0,
        source: 'manual',
        time: reset,
        type: 'rebirth',
        note: '收益计算器确认的转生时间',
      }
      await place(event, 'last')
    }
    const observation: Observation = existing
      ? reviseRecord({ ...existing, calculator: input }, existing, asOf)
      : {
          id: crypto.randomUUID(),
          level,
          time,
          source: 'manual',
          sequence: 0,
          calculator: input,
        }
    const position = starts[0]?.startEventId
    // Pair a confirmed level 1 with its existing reset, including when there are other co-timed rows.
    validateObservation(observation)
    await place(
      observation,
      existing
        ? 'keep'
        : level === '1' && position
          ? { beforeId: position }
          : 'last',
    )
    const resolved = segmentCycles(
      timeline.filter((r) => 'level' in r),
      timeline.filter((r) => 'type' in r),
    )
    const cycle = resolved.cycles.find((c) =>
      c.observations.some((o) => o.id === observation.id),
    )
    if (
      cycle?.startTime !== reset.timestamp ||
      resolved.cycles.filter((c) => c.startTime === reset.timestamp).length !==
        1
    )
      throw new Error('同一时刻的转生顺序不明确，请在记录页核对。')
    if (
      cycle.observations.some(
        (o) =>
          o.calculator &&
          parseInstant(o.calculator.rebirthAt, zone).timestamp !==
            reset.timestamp,
      )
    )
      throw new Error('这个转生时间会改变已保存实测的周期，请核对。')
    if (
      resolved.suggestions.some(
        (s) => s.afterId === observation.id || s.beforeId === observation.id,
      )
    )
      throw new Error('观测等级与相邻记录之间出现下降，请核对等级和转生时间。')
    await advanceRevision(database)
    return true
  })
}
