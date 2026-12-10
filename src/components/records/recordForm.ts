import {
  knownRealmChange,
  type HistoryEvent,
  type HistoryRecord,
  type Instant,
  type Observation,
} from '../../domain/history'
import { segmentCycles } from '../../domain/cycles'
import type { BoundaryRecord } from '../../domain/rebirthLevel'
import { positionRecord, type RecordPosition } from '../../domain/recordOrder'
import { parseInstant, wallTime } from '../../domain/historyTime'
import { parseLevel } from '../../domain/power'
import { canonicalRealmName } from '../../domain/realms'
import type { readHistory } from '../../storage/history'

export type Snapshot = Awaited<ReturnType<typeof readHistory>>
export const kindLabels = {
  level: '等级记录',
  rebirth: '转生',
  realm: '秘境变化',
  talent: '异能变化',
  upgrade: '强化',
  version: '版本变化',
} as const
type EntryKind = keyof typeof kindLabels
const eventKinds: Record<HistoryEvent['type'], Exclude<EntryKind, 'level'>> = {
  rebirth: 'rebirth',
  realm_change: 'realm',
  talent_change: 'talent',
  upgrade: 'upgrade',
  version_change: 'version',
}
export function kindOf(row: HistoryRecord): EntryKind {
  return 'level' in row ? 'level' : eventKinds[row.type]
}

export function displayValue(row: HistoryRecord) {
  if ('level' in row) return BigInt(row.level).toLocaleString('zh-CN') + ' 级'
  switch (row.type) {
    case 'realm_change':
      return row.realmName === undefined
        ? '名称未记录'
        : canonicalRealmName(row.realmName)
    case 'talent_change':
      return (
        row.talentTier +
        (row.expBonusDisplay ? ' · 经验显示 ' + row.expBonusDisplay : '')
      )
    case 'version_change':
      return row.gameVersion
    case 'upgrade':
      return row.upgradeName
    case 'rebirth':
      return '转生后 1 级'
  }
}

export function displayNote(row: HistoryRecord) {
  if (
    (row.source === 'confirmed_history' &&
      row.id === knownRealmChange().id &&
      row.note === knownRealmChange().note) ||
    ('type' in row &&
      row.type === 'rebirth' &&
      row.source === 'manual' &&
      row.note === '收益计算器确认的转生时间')
  )
    return ''
  return row.note ?? ''
}

export function displayTime(row: HistoryRecord, zone: string) {
  if (row.time.precision === 'date')
    return row.time.date + '（仅知日期，' + row.time.timeZone + '）'
  return wallTime(row.time.timestamp, zone)
    .replace('T', ' ')
    .slice(0, row.time.precision === 'minute' ? 16 : 19)
}

export interface EditorRequest {
  kind: 'level'
  existing?: BoundaryRecord
  reset?: Observation
  prefillLevel?: string
  revision?: number
}

export function initialDraft(
  request: EditorRequest,
  zone: string,
  now: number,
) {
  const row = request.existing
  const time = row?.time ?? request.reset?.time
  return {
    instant: wallTime(time?.timestamp ?? now, time?.timeZone ?? zone).slice(
      0,
      time?.precision === 'second' ? 19 : 16,
    ),
    level: row
      ? 'level' in row
        ? row.level
        : '1'
      : (request.prefillLevel ?? ''),
    finalLevel: row?.confirmedFinalLevel ?? '',
    note: row ? displayNote(row) : '',
    offset: '',
    zoneOverride: '',
  }
}
export type RecordDraft = ReturnType<typeof initialDraft>

export function draftTime(
  draft: RecordDraft,
  request: EditorRequest,
  zone: string,
) {
  const original = request.existing?.time
  const timeZone =
    draft.zoneOverride ||
    original?.timeZone ||
    request.reset?.time.timeZone ||
    zone
  if (original && !draft.offset && original.timeZone === timeZone) {
    const wall = wallTime(original.timestamp, timeZone)
    if (
      draft.instant === wall ||
      (wall.endsWith(':00') && draft.instant === wall.slice(0, 16))
    )
      return original
  }
  const offset = draft.offset.trim()
  const time = parseInstant(draft.instant + offset, timeZone)
  if (offset && !wallTime(time.timestamp, timeZone).startsWith(draft.instant))
    throw new Error('所选时刻与记录时区不符，请重新选择。')
  return time
}

export function buildRecord(
  draft: RecordDraft,
  request: EditorRequest,
  zone: string,
  id: string,
  automaticTime?: Instant,
): BoundaryRecord {
  const previous = request.existing
  const level = String(parseLevel(draft.level))
  const time = automaticTime ?? draftTime(draft, request, zone)
  const note =
    previous && draft.note === displayNote(previous)
      ? previous.note
      : draft.note
  const base: BoundaryRecord = previous
    ? { ...previous, time }
    : { id, time, level, source: 'manual', sequence: 0 }
  if (note) base.note = note
  else delete base.note
  if (
    previous &&
    ('type' in previous || previous.level === '1') &&
    level === '1'
  ) {
    base.confirmedFinalLevel = draft.finalLevel.trim()
      ? String(parseLevel(draft.finalLevel))
      : null
  } else delete base.confirmedFinalLevel
  if ('type' in base) {
    if (level !== '1') throw Error('已有转生事件的起点为 1 级。')
    return base
  }
  return { ...base, level }
}

export function changeConfirmation(
  row: BoundaryRecord,
  all: HistoryRecord[],
  placement: RecordPosition,
) {
  if ('type' in row || row.level === '1') return ''
  const { row: placed, reordered } = positionRecord(row, all, placement)
  const changes = new Map([placed, ...reordered].map((r) => [r.id, r]))
  const after = [...all.filter((r) => !changes.has(r.id)), ...changes.values()]
  const result = segmentCycles(
    after.filter((r) => 'level' in r),
    after.filter((r) => 'type' in r),
  )
  return result.suggestions.some(
    (s) => s.afterId === row.id || s.beforeId === row.id,
  )
    ? '相邻记录间出现等级下降，请核对时间和等级。'
    : ''
}
