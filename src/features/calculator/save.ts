import { apply, preview, type Command } from '../../domain/actions'
import { implicitReset, matchesShot } from '../../domain/actions/reading'
import { calculatorResetNote } from '../../domain/archiveIdentity'
import {
  attributes,
  type Fact,
  type Journal,
  type Observation,
  type GrowthEvent,
} from '../../domain/model'
import { compareOrder } from '../../domain/timeline'
import { parseLocal } from '../../domain/time'
import { parseLevel } from '../../domain/power'
import { atTime, finalPrompt } from '../records/form'
import { battleKeys, correction, makeObservation, worksheetZone, type Inputs } from './form'

type Put = Extract<Command, { type: 'put' }>
export interface SavePlan {
  commands: Put[]
  peers: Fact[]
  warnings: string[]
  question?: { estimate?: string }
  fact: Observation
  keptExisting?: boolean
}

// A worksheet records the original reading. Editing that reading cannot
// move, delete or recreate the independently editable timeline event.
export function recordedStart(old?: Observation) {
  return old && !implicitReset(old)
    ? (old.calculator ?? old.calculatorReading)?.rebirthAt
    : undefined
}

function differentStart(a?: string, b?: string) {
  return (
    !!a &&
    !!b &&
    parseLocal(a, worksheetZone).timestamp !== parseLocal(b, worksheetZone).timestamp
  )
}

function conflicts(known: Observation, fresh: Observation) {
  const changed = (a?: string, b?: string) => !!a && !!b && a !== b
  const old = known.calculator ?? known.calculatorReading
  const next = fresh.calculator ?? fresh.calculatorReading
  return (
    (!!(known.screenshotText || known.battleScreenshotText) &&
      !!fresh.screenshotText &&
      !matchesShot(known, fresh.screenshotText)) ||
    battleKeys.some((k) => changed(known[k], fresh[k])) ||
    attributes.some((k, i) =>
      changed(
        known.observedPanel?.[k] ?? known.calculator?.current[i],
        fresh.observedPanel?.[k] ?? fresh.calculator?.current[i],
      ),
    ) ||
    changed(old?.experiencePerMinute, next?.experiencePerMinute) ||
    changed(old?.experienceUnit, next?.experienceUnit) ||
    differentStart(old?.rebirthAt, next?.rebirthAt)
  )
}

function resetFor(data: Journal, fact: Observation, match?: Fact) {
  const start = (fact.calculator ?? fact.calculatorReading)?.rebirthAt
  if (!start || fact.level === '1') return
  const time = parseLocal(start, worksheetZone)
  const ahead = (row: Fact) =>
    row.time.precision !== 'date' &&
    (row.time.timestamp < fact.time.timestamp ||
      (row.time.timestamp === fact.time.timestamp && (!match || compareOrder(row, match) < 0)))
  const markers = [
    ...data.observations.filter((r) => r.id !== fact.id && r.level === '1' && ahead(r)),
    ...data.events.filter((r) => r.type === 'rebirth' && ahead(r)),
  ]
  if (
    markers.some((row) => row.time.precision !== 'date' && row.time.timestamp > time.timestamp)
  )
    throw Error('转生时间与已存周期冲突，请核对观测前最近一次转生。')
  if (
    markers.some(
      (row) => row.time.precision !== 'date' && row.time.timestamp === time.timestamp,
    )
  )
    return
  const reset: GrowthEvent = {
    id: crypto.randomUUID(),
    type: 'rebirth',
    time,
    source: 'manual',
    sequence: 0,
    note: calculatorResetNote,
  }
  return reset
}

export function answerReset(commands: Put[], answer: string | null): Put[] {
  const value = answer === null ? null : String(parseLevel(answer))
  return commands.map((command) => {
    const fact = command.fact
    if ('level' in fact ? fact.level === '1' : fact.type === 'rebirth')
      return { ...command, fact: { ...fact, confirmedFinalLevel: value } }
    return command
  })
}

type Choice = { old?: Observation; matchId?: string | null }

// Save the optional reset and the reading as one transaction. Preview the
// reading against the post-reset view, without exposing either change to UI.
export function prepareSave(
  data: Journal,
  f: Inputs,
  now: number,
  { old, matchId }: Choice = {},
): SavePlan {
  const fact = old ? correction(old, f) : makeObservation(f, crypto.randomUUID())
  if (fact.time.timestamp > now) throw Error('观测时间不能晚于现在。')
  const peers = atTime(data, fact.time, fact.id)
  const same = peers.filter((r): r is Observation => 'level' in r && r.level === fact.level)
  if (!old && matchId === undefined && same.length === 1 && !conflicts(same[0], fact))
    matchId = same[0].id
  const recording: Put = { type: 'put', fact, matchId }
  const existing =
    old?.time.timestamp === fact.time.timestamp ? old : peers.find((r) => r.id === matchId)
  const chosen = !old && existing && 'level' in existing ? existing : undefined
  const keptExisting = !!chosen && conflicts(chosen, fact)
  const priorStart = (chosen?.calculator ?? chosen?.calculatorReading)?.rebirthAt
  const proposedStart = (fact.calculator ?? fact.calculatorReading)?.rebirthAt
  const originalStart = recordedStart(old)
  if (
    originalStart &&
    !f.reviewVersion &&
    fact.level !== '1' &&
    (!proposedStart || differentStart(originalStart, proposedStart))
  ) {
    throw Error('请在「记录」中修改原转生时间，避免重复分轮。')
  }
  // Supplementing a duplicate fills blanks only. A discarded draft date
  // cannot introduce an independent reset into the player's timeline.
  const reset =
    originalStart || differentStart(priorStart, proposedStart)
      ? undefined
      : resetFor(data, fact, existing)
  const draft = { ...data }
  const commands: Put[] = []
  const warnings: string[] = []
  let question = finalPrompt(data, recording)
  if (reset) {
    // A newly supplied start must precede the already-saved reading at
    // this exact tick. The same anchor determines the prior round prompt.
    const beforeId = reset.time.timestamp === fact.time.timestamp ? existing?.id : undefined
    const command: Put = { type: 'put', fact: reset, beforeId }
    const prompt: Observation = {
      id: reset.id,
      sequence: 0,
      source: 'manual',
      level: '1',
      time: reset.time,
    }
    question = finalPrompt(data, { type: 'put', fact: prompt, beforeId })
    commands.push(command)
    const result = apply(draft, { ...command, allowRisk: true }, now)
    warnings.push(...result.warnings)
    // In an old archive the first sequence can be 1. Inserting before
    // it then revises that observation. Edit first in this case so the
    // user's optimistic version check still refers to the existing row.
    if (
      old &&
      beforeId === old.id &&
      draft.observations.find((r) => r.id === old.id)?.sequence !== old.sequence
    ) {
      const reordered = { ...data }
      const edit = apply(reordered, { ...recording, allowRisk: true }, now)
      const start = preview(reordered, command, now)
      return {
        commands: [recording, command],
        peers: [],
        warnings: [...edit.warnings, ...start.warnings],
        question,
        fact,
      }
    }
  }
  const change = preview(draft, recording, now)
  commands.push(recording)
  warnings.push(...change.warnings)
  // The records API can match equal file digests automatically. Give the
  // player the same choice for a re-read image with manual corrections.
  const unresolved = !old && matchId === undefined ? same : []
  return {
    commands,
    peers: change.candidates?.[0]?.peers ?? unresolved,
    warnings,
    question,
    fact,
    keptExisting,
  }
}
