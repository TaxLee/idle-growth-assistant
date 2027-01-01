import { implicitReset } from '../../domain/actions/reading'
import type { Command } from '../../domain/actions'
import type {
  Battle,
  Fact,
  GrowthEvent,
  History,
  Instant,
  Interval,
  Observation,
  Origin,
  Reading,
} from '../../domain/model'
import { parseLevel } from '../../domain/power'
import { formatHistoryTime, formatLocal, parseDay, parseLocal } from '../../domain/time'
import { compareOrder, timeline } from '../../domain/timeline'
import { units, workbookZone } from '../../domain/workbook'
import { panelFields, setPanel } from './measurements'

export type FormKind = 'observation' | 'realm_change' | 'version_change' | 'talent_change'
export type FormFields = Record<string, string>
export type Put = Extract<Command, { type: 'put' }>
export const battleKeys = [
  'playerName',
  'playerId',
  'stageFloor',
  'observedRealm',
  'experienceCorrectionPercent',
] as const

export function clockFields(time: Instant, zone: string) {
  const local = formatHistoryTime(time, zone)
  const suffix = local.match(/[+-]\d{2}:\d{2}$/)?.[0] ?? ''
  return { at: local.slice(0, local.length - suffix.length), offset: suffix }
}

export function editFields(row: Fact, zone: string): FormFields {
  const fields: FormFields = {
    note: row.note ?? '',
    ...(row.time.precision === 'date'
      ? { dateOnly: '1', at: row.time.date }
      : clockFields(row.time, zone)),
  }
  if ('level' in row) {
    fields.level = row.level
    Object.assign(fields, panelFields(row))
    for (const key of battleKeys) fields[key] = row[key] ?? ''
    if (row.confirmedFinalLevel !== undefined) fields.final = row.confirmedFinalLevel ?? ''
    if (row.calculatorReading?.experiencePerMinute) {
      fields.exp = row.calculatorReading.experiencePerMinute
      fields.unit = row.calculatorReading.experienceUnit ?? ''
    }
  } else if (row.type === 'talent_change') {
    fields.talent = row.talentTier
    fields.bonus = row.expBonusDisplay ?? ''
  } else if (row.type === 'realm_change') fields.realm = row.realmName ?? ''
  else if (row.type === 'version_change') fields.version = row.gameVersion
  return fields
}

export function repairFields(gap: Interval, zone: string): FormFields {
  const { to } = gap
  if (!to.observation) throw Error('找不到下降的等级记录。')
  return { level: '1', ...clockFields(to.observation.time, zone), order: 'before:' + to.id }
}

// v14 stored a bare record id in entry.position. Convert only the displayed
// copy. The transaction must still compare the exact original draft.
export function restoredFields(draft: FormFields, zone: string, gap?: Interval): FormFields {
  const fields = { ...draft }
  if (
    fields.at === undefined &&
    fields.instant !== undefined &&
    !['1', 'true'].includes(fields.autoTime)
  )
    fields.at = fields.instant
  if (fields.order === undefined) {
    if (fields.position) {
      const id = fields.position
      fields.order = id === 'keep' || id === 'last' ? id : 'before:' + id
    } else if (gap && fields.reset && fields.at !== undefined) {
      // A player can backfill an earlier instant inside a drop interval.
      // On the boundary the implicit anchor is the lower observation.
      try {
        if (readClock(fields, 0, zone).timestamp !== gap.to.at) fields.order = ''
      } catch {
        // Incomplete or ambiguous wall time is validated at submission.
      }
    }
  }
  delete fields.instant
  delete fields.position
  return fields
}

export function readClock(fields: FormFields, now: number, zone: string): Instant {
  if (fields.dateOnly === '1') throw Error('等级需要记录具体时刻。')
  if (fields.at === undefined)
    return { timeZone: zone, timestamp: Math.floor(now / 1000) * 1000, precision: 'second' }
  if (!fields.at) throw Error('请填写记录时间，或选择当前时间。')
  return parseLocal(fields.at + (fields.offset ?? ''), zone)
}

function required(text: string | undefined, label: string) {
  const value = text?.trim()
  if (!value) throw Error('请填写' + label + '。')
  return value
}

export function readBattle(fields: FormFields): Battle {
  const values: Battle = {}
  for (const key of battleKeys) {
    const text = fields[key]?.trim()
    if (text)
      values[key] =
        key === 'experienceCorrectionPercent' ? text.replace(/[%％]$/, '').trim() : text
  }
  return values
}

export function readExperience(fields: FormFields): Reading {
  const experiencePerMinute = fields.exp?.trim()
  const experienceUnit = units.find((unit) => unit === fields.unit)
  return experiencePerMinute && experienceUnit ? { experiencePerMinute, experienceUnit } : {}
}

interface FormInput {
  fields: FormFields
  kind: FormKind
  zone: string
  now: number
  id: string
  edit?: Fact
}

export function buildFact({ fields, kind, zone, now, id, edit }: FormInput): Fact {
  if (edit && kind !== ('level' in edit ? 'observation' : edit.type))
    throw Error('已有记录不能切换类型。')
  const origin: Origin = edit ? { ...edit } : { id, source: 'manual', sequence: 0 }
  if (fields.note?.trim()) origin.note = fields.note
  else delete origin.note
  if (kind !== 'observation') {
    const time =
      fields.dateOnly === '1'
        ? edit?.time.precision === 'date' && edit.time.date === fields.at
          ? edit.time
          : parseDay(fields.at, zone)
        : instantForEdit(fields, now, zone, edit)
    if (kind === 'realm_change') {
      const row: GrowthEvent = { ...origin, type: kind, time, realmName: fields.realm?.trim() }
      if (!row.realmName) delete row.realmName
      return row
    }
    if (kind === 'version_change')
      return { ...origin, type: kind, time, gameVersion: required(fields.version, '游戏版本') }
    const row: GrowthEvent = {
      ...origin,
      type: kind,
      time,
      talentTier: required(fields.talent, '异能阶级'),
      expBonusDisplay: fields.bonus?.trim(),
    }
    if (!row.expBonusDisplay) delete row.expBonusDisplay
    return row
  }
  const level = parseLevel(required(fields.level, '等级')).toString()
  const row: Observation = { ...origin, time: instantForEdit(fields, now, zone, edit), level }
  for (const key of battleKeys) delete row[key]
  Object.assign(row, readBattle(fields))
  setPanel(row, fields)
  if (level !== '1') delete row.confirmedFinalLevel
  else if (fields.final !== undefined)
    row.confirmedFinalLevel = fields.final.trim() ? parseLevel(fields.final).toString() : null
  if (fields.capture) {
    if (edit) row.battleScreenshotText = fields.capture
    else {
      row.source = 'screenshot'
      row.screenshotText = fields.capture
    }
  }
  if (fields.exp !== undefined && !row.calculator) {
    const reading = readExperience(fields)
    if (fields.exp.trim() && !reading.experienceUnit) throw Error('请选择每分钟经验的单位。')
    if (row.calculatorReading?.rebirthAt) reading.rebirthAt = row.calculatorReading.rebirthAt
    if (reading.rebirthAt || reading.experiencePerMinute || row.attributeOcr)
      row.calculatorReading = reading
    else delete row.calculatorReading
  }
  if (edit && 'level' in edit && row.calculatorReading?.rebirthAt && implicitReset(edit)) {
    // Preserve frozen worksheets as source evidence. For partial readings
    // move only a derived time, never a separately entered reset event.
    const reading = { ...row.calculatorReading }
    if (level === '1')
      reading.rebirthAt = formatLocal(row.time.timestamp, workbookZone, row.time.precision)
    else delete reading.rebirthAt
    row.calculatorReading = reading
  }
  return row
}

function instantForEdit(fields: FormFields, now: number, zone: string, edit?: Fact) {
  const time = readClock(fields, now, zone)
  return edit && edit.time.precision !== 'date' && edit.time.timestamp === time.timestamp
    ? edit.time
    : time
}

export function atTime(data: History, time: Instant, exclude?: string) {
  const peers: Fact[] = []
  for (const observation of data.observations)
    if (observation.time.timestamp === time.timestamp && observation.id !== exclude)
      peers.push(observation)
  for (const event of data.events)
    if (
      event.time.precision !== 'date' &&
      event.time.timestamp === time.timestamp &&
      event.id !== exclude
    )
      peers.push(event)
  return peers.sort(compareOrder)
}

export function placement(data: History, fact: Fact, order?: string, gap?: Interval): Put {
  const cmd: Put = { type: 'put', fact }
  if (fact.time.precision === 'date') return cmd
  const at = fact.time.timestamp
  const group = atTime(data, fact.time, fact.id)
  const index = order?.startsWith('before:')
    ? group.findIndex((row) => row.id === order.slice(7))
    : group.length
  if (index < 0) throw Error('插入位置已失效，请重新选择。')
  if (gap) {
    if (!('level' in fact) || fact.level !== '1') throw Error('转生补记只能填写 1 级。')
    if (at < gap.from.at || at > gap.to.at) throw Error('补记时间须在这两条记录之间。')
    if (at === gap.from.at && !group.slice(0, index).some((row) => row.id === gap.from.id))
      throw Error('补记位置须在上条记录之后。')
    if (at === gap.to.at && !group.slice(index).some((row) => row.id === gap.to.id))
      throw Error('补记位置须在下降记录之前。')
  }
  if (order && order !== 'keep') {
    if (group[index]) cmd.beforeId = group[index].id
    if (group[index - 1]) cmd.afterId = group[index - 1].id
  }
  return cmd
}

// Only an adjacent same-time reading can settle the question without a prompt.
// An earlier observation is an estimate, never a recorded settlement.
export function finalPrompt(data: History, cmd: Put): { estimate?: string } | undefined {
  const { fact } = cmd
  if (
    !('level' in fact) ||
    fact.level !== '1' ||
    fact.confirmedFinalLevel !== undefined ||
    cmd.matchId
  )
    return
  const at = fact.time.timestamp
  const group = atTime(data, fact.time, fact.id)
  let position = group.length
  if (cmd.beforeId !== undefined) position = group.findIndex((row) => row.id === cmd.beforeId)
  else if (
    cmd.afterId === undefined &&
    data.observations.some((row) => row.id === fact.id && row.time.timestamp === at)
  ) {
    const right = group.findIndex((row) => compareOrder(row, fact) > 0)
    if (right >= 0) position = right
  }
  // Reuse the timeline's pairing rules for e.g. high → reset → 1 → 1.
  // A reset's previous answer belongs only to its adjacent paired observation.
  if (group.length) {
    if (cmd.beforeId === undefined && cmd.afterId !== undefined) {
      position = group.findIndex((row) => row.id === cmd.afterId) + 1
    }
    group.splice(position, 0, fact)
    const sameMoment: History = {
      observations: [],
      events: [],
      deletions: [],
      settings: data.settings,
    }
    group.forEach((row, sequence) => {
      if ('level' in row) sameMoment.observations.push({ ...row, sequence })
      else sameMoment.events.push({ ...row, sequence })
    })
    const { points } = timeline(sameMoment, at)
    const here = points.findIndex((p) => p.id === fact.id)
    const paired = points[here]?.event
    if (paired?.type === 'rebirth' && paired.confirmedFinalLevel !== undefined) return
    if (here > 0) return points[here - 1].level === '1' ? {} : undefined
  }
  let last: Observation | undefined
  for (const row of data.observations) {
    const timestamp = row.time.timestamp
    if (timestamp >= at || row.id === fact.id) continue
    if (
      !last ||
      timestamp > last.time.timestamp ||
      (timestamp === last.time.timestamp && compareOrder(row, last) > 0)
    )
      last = row
  }
  if (!last || last.level === '1') return {}
  for (const event of data.events) {
    if (
      event.type === 'rebirth' &&
      event.time.timestamp < at &&
      (event.time.timestamp > last.time.timestamp ||
        (event.time.timestamp === last.time.timestamp && compareOrder(event, last) > 0))
    )
      return {}
  }
  return { estimate: last.level }
}

export function nowFields(now: number, zone: string) {
  return clockFields(
    { timestamp: Math.floor(now / 1000) * 1000, precision: 'second', timeZone: zone },
    zone,
  )
}

export function clockText(fields: FormFields, asOf: number, zone: string) {
  return fields.at ?? formatLocal(asOf, zone)
}
