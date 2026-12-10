import {
  attributeOcrFields,
  withAttributeOcr,
  type AttributeOcrEvidence,
  measurementMismatch,
  workbookInstant,
} from '../domain/calculatorMeasurement'
import { panelFields, reviseRecord } from '../domain/history'
import { segmentCycles } from '../domain/cycles'
import type {
  AttributePanel,
  CalculatorReading,
  HistoryEvent,
  HistoryRecord,
  Observation,
} from '../domain/history'
import { parseLevel } from '../domain/power'
import {
  attributeNames,
  workbookExperienceRate,
  type WorkbookScenario,
} from '../domain/workbookScenario'
import { positionRecord, type RecordPosition } from '../domain/recordOrder'
import { jsonEqual } from './jsonEqual'
import { db } from './db'
import { advanceRevision, readHistory, requireRevision } from './history'
import { validateObservation } from './validation'

export function measurementKey(
  input: WorkbookScenario,
  attributeOcr?: AttributeOcrEvidence,
) {
  return JSON.stringify([
    input.observedAt,
    input.level,
    input.rebirthAt,
    input.current,
    input.experiencePerMinute,
    input.experiencePerMinute && input.experienceUnit,
    attributeOcrFields.map((field) => attributeOcr?.[field]),
  ])
}

export class CalculatorDeclineError extends Error {
  readonly revision: number
  readonly measurement: string

  constructor(
    revision: number,
    measurement: string,
    before: string,
    after: string,
  ) {
    super(
      `同一轮的相邻等级出现下降，从 ${before} 级降到 ${after} 级。请核对等级、观测时间和转生时间。`,
    )
    this.revision = revision
    this.measurement = measurement
  }
}

function readingFrom(input: WorkbookScenario) {
  if (input.current.length !== panelFields.length)
    throw Error('属性原值栏数无效。')
  const panel: AttributePanel = {}
  panelFields.forEach((field, i) => {
    const value = input.current[i]
    if (value === '') return
    if (!/^\d+$/.test(value))
      throw Error(attributeNames[i] + '原值须为非负整数。')
    panel[field] = String(BigInt(value))
  })
  const reading: CalculatorReading = {}
  if (input.experiencePerMinute !== '') {
    workbookExperienceRate(input.experiencePerMinute, input.experienceUnit)
    reading.experiencePerMinute = input.experiencePerMinute
    reading.experienceUnit = input.experienceUnit
  }
  if (input.rebirthAt) reading.rebirthAt = input.rebirthAt
  return { reading, panel }
}

// Empty optional fields make no claim about an existing reading.
function updatedMeasurement(
  input: WorkbookScenario,
  row: Observation,
  correcting: boolean,
): Observation {
  const { reading, panel } = readingFrom(input)
  const prior = row.calculator ?? row.calculatorReading
  const conflict = '这次观测已保存过不同的实测值，请在记录页核对。'
  if (!correcting && prior) {
    if (
      reading.rebirthAt &&
      prior.rebirthAt &&
      workbookInstant(reading.rebirthAt).timestamp !==
        workbookInstant(prior.rebirthAt).timestamp
    )
      throw Error(conflict)
    if (
      reading.experiencePerMinute !== undefined &&
      prior.experiencePerMinute !== undefined &&
      (reading.experiencePerMinute !== prior.experiencePerMinute ||
        reading.experienceUnit !== prior.experienceUnit)
    )
      throw Error(conflict)
  }
  for (const [i, field] of panelFields.entries()) {
    const stored =
      row.observedPanel?.[field] ??
      (!correcting ? row.calculator?.current[i] : undefined)
    if (
      stored !== undefined &&
      panel[field] !== undefined &&
      BigInt(stored) !== BigInt(panel[field]!)
    )
      throw Error(conflict)
  }
  if (row.calculator && !correcting) return row
  // Only combine readings attached to this exact observation. An explicit snapshot
  // correction must get all its values from the reviewed form.
  const mergedReading = { ...row.calculatorReading, ...reading }
  const mergedPanel = { ...row.observedPanel, ...panel }
  const current = panelFields.map(
    (field, i) =>
      input.current[i] || (!correcting ? mergedPanel[field] : undefined),
  )
  if (
    mergedReading.rebirthAt &&
    mergedReading.experiencePerMinute !== undefined &&
    mergedReading.experienceUnit !== undefined &&
    current.every((value): value is string => value !== undefined)
  ) {
    const result = {
      ...row,
      calculator: {
        ...input,
        level: row.level,
        current,
        rebirthAt: mergedReading.rebirthAt,
        experiencePerMinute: mergedReading.experiencePerMinute,
        experienceUnit: mergedReading.experienceUnit,
      },
    }
    delete result.calculatorReading
    return result
  }
  if (correcting)
    throw Error('重新核对原快照时须填写转生时间、经验收益和五项属性原值。')
  return {
    ...row,
    calculatorReading: mergedReading,
    ...(Object.keys(mergedPanel).length > 0 && { observedPanel: mergedPanel }),
  }
}

export async function commitCalculatorObservation(
  input: WorkbookScenario,
  asOf: number,
  database = db,
  confirmation?: {
    revision: number
    recordId?: string
    screenshot?: { at: string; text: string }
    attributeOcr?: AttributeOcrEvidence
    declineMeasurement?: string
  },
) {
  if (!Number.isSafeInteger(asOf) || asOf < 0 || asOf > 8640000000000000)
    throw new Error('实测获知时刻无效。')
  const time = workbookInstant(input.observedAt)
  const reset = input.rebirthAt ? workbookInstant(input.rebirthAt) : undefined
  if (reset && reset.timestamp > time.timestamp)
    throw Error('观测时间须在转生时间或之后。')
  const level = String(parseLevel(input.level))
  if (time.timestamp > asOf)
    throw new Error('观测时间晚于现在，请核对实测时间。')
  if (level === '1' && reset && reset.timestamp !== time.timestamp)
    throw new Error('1 级记录会开启新一轮，请核对转生时间与观测时间。')
  return database.writeTransaction(database.tables, async () => {
    if (confirmation) await requireRevision(database, confirmation.revision)
    const history = await readHistory(database)
    const groups = segmentCycles(history.observations, history.events)
    const boundary =
      reset?.timestamp ?? (level === '1' ? time.timestamp : undefined)
    const starts =
      boundary === undefined
        ? []
        : groups.cycles.filter((c) => c.startTime === boundary)
    if (
      starts.length > 1 ||
      groups.cycles.some(
        (c) =>
          reset !== undefined &&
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
      (!matches.length && sameTime.length && boundary !== time.timestamp)
    )
      throw new Error('同一时刻已有其他等级，请在记录页核对。')
    const existing = matches[0]
    if (confirmation?.recordId && confirmation.recordId !== existing?.id)
      throw new Error('待核对实测已改变，请刷新。')
    let correcting = false
    if (existing?.calculator) {
      const cycle = groups.cycles.find((c) =>
        c.observations.some((o) => o.id === existing.id),
      )
      if (measurementMismatch(existing, cycle?.startTime)) {
        if (confirmation?.recordId !== existing.id)
          throw Error('请从记录页重新核对原实测。')
        correcting = true
      }
    }
    const base = existing ?? {
      id: crypto.randomUUID(),
      firstKnownAt: asOf,
      level,
      time,
      ...(confirmation?.screenshot &&
      confirmation.screenshot.at === input.observedAt
        ? {
            source: 'screenshot' as const,
            screenshotText: confirmation.screenshot.text,
          }
        : { source: 'manual' as const }),
      sequence: 0,
    }
    const measured = updatedMeasurement(input, base, correcting)
    const evidence = { ...existing?.attributeOcr }
    for (const field of attributeOcrFields) {
      const source = confirmation?.attributeOcr?.[field]
      if (source && source.value === input.current[panelFields.indexOf(field)])
        evidence[field] = source
    }
    let observation = withAttributeOcr(measured, evidence)
    if (existing && jsonEqual(existing, observation)) return { changed: false }
    let boundaryId =
      !existing && !starts.length && level === '1' ? observation.id : undefined
    if (existing) observation = reviseRecord(observation, existing, asOf)
    validateObservation(observation)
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
    if (reset && !starts.length && level !== '1') {
      const event: HistoryEvent = {
        id: crypto.randomUUID(),
        firstKnownAt: asOf,
        sequence: 0,
        source: 'manual',
        time: reset,
        type: 'rebirth',
        note: '收益计算器确认的转生时间',
      }
      await place(event, 'last')
      boundaryId = event.id
    }
    const position = starts[0]?.startEventId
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
      !cycle ||
      (boundary !== undefined &&
        (cycle.startTime !== boundary ||
          resolved.cycles.filter((c) => c.startTime === boundary).length !== 1))
    )
      throw new Error('同一时刻的转生顺序不明确，请在记录页核对。')
    if (
      boundary !== undefined &&
      cycle.observations.some((o) => {
        const savedStart = (o.calculator ?? o.calculatorReading)?.rebirthAt
        return savedStart && workbookInstant(savedStart).timestamp !== boundary
      })
    )
      throw new Error('这个转生时间会改变已保存实测的周期，请核对。')
    if (
      observation.calculator &&
      measurementMismatch(observation, cycle.startTime)
    )
      throw Error('已保存的转生起点和当前周期不一致，请在记录页核对。')
    const decline = resolved.suggestions.find(
      (s) => s.afterId === observation.id || s.beforeId === observation.id,
    )
    if (
      decline &&
      confirmation?.declineMeasurement !==
        measurementKey(input, confirmation?.attributeOcr)
    ) {
      const before = cycle.observations.find((o) => o.id === decline.beforeId)!
      const after = cycle.observations.find((o) => o.id === decline.afterId)!
      throw new CalculatorDeclineError(
        history.revision,
        measurementKey(input, confirmation?.attributeOcr),
        before.level,
        after.level,
      )
    }
    await advanceRevision(database)
    return { changed: true, boundaryId }
  })
}

export async function saveCalculatorObservation(
  ...args: Parameters<typeof commitCalculatorObservation>
) {
  return (await commitCalculatorObservation(...args)).changed
}
