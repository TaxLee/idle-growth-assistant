import {
  knownRealmChange,
  type HistoryEvent,
  type HistoryRecord,
  type Instant,
  type Observation,
} from '../../domain/history'
import { segmentCycles } from '../../domain/cycles'
import { positionRecord, type RecordPosition } from '../../domain/recordOrder'
import { normalizeDate, parseInstant, wallTime } from '../../domain/historyTime'
import { parseGamePower, parseLevel } from '../../domain/power'
import { canonicalRealmName } from '../../domain/realms'
import type { readHistory } from '../../storage/history'

export type Snapshot = Awaited<ReturnType<typeof readHistory>>
export const entryLabels = {
  level: '记录等级',
  rebirth: '标记转生',
  realm: '标记秘境变化',
  talent: '标记异能变化',
  upgrade: '记录强化',
  version: '记录版本变化',
} as const
export type EntryKind = keyof typeof entryLabels
export const kindLabels: Record<EntryKind, string> = {
  level: '等级记录',
  rebirth: '转生',
  realm: '秘境变化',
  talent: '异能变化',
  upgrade: '强化',
  version: '版本变化',
}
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
    row.source === 'confirmed_history' &&
    row.id === knownRealmChange().id &&
    row.note === knownRealmChange().note
  )
    return '只记得日期，具体时间未知。'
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
  kind: EntryKind
  existing?: HistoryRecord
  reset?: Observation
  revision?: number
}

export function initialDraft(
  request: EditorRequest,
  zone: string,
  now: number,
) {
  const row = request.existing
  const time = row?.time ?? request.reset?.time
  const instant =
    time?.precision === 'date'
      ? ''
      : wallTime(time?.timestamp ?? now, time?.timeZone ?? zone).slice(
          0,
          time?.precision === 'second' ? 19 : 16,
        )
  const event = row && 'type' in row ? row : undefined
  const draft = {
    instant,
    day: time?.precision === 'date' ? time.date : instant.slice(0, 10),
    dayOnly: time?.precision === 'date',
    offset: '',
    zoneOverride: '',
    level: row && 'level' in row ? row.level : '',
    name: row && 'level' in row ? (row.observedRealm ?? '') : '',
    finalLevel: '',
    amount: '',
    bonus: '',
    note: row ? displayNote(row) : '',
  }
  switch (event?.type) {
    case 'rebirth':
      draft.finalLevel = event.confirmedFinalLevel ?? ''
      draft.amount = event.actualSettledPowerRaw ?? ''
      break
    case 'realm_change':
      draft.name = canonicalRealmName(event.realmName ?? '')
      break
    case 'talent_change':
      draft.name = event.talentTier
      draft.bonus = event.expBonusDisplay ?? ''
      break
    case 'upgrade':
      draft.name = event.upgradeName
      draft.amount = event.costPowerRaw ?? ''
      break
    case 'version_change':
      draft.name = event.gameVersion
      break
  }
  return draft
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
  if (draft.dayOnly && request.kind !== 'level' && request.kind !== 'rebirth') {
    return {
      precision: 'date' as const,
      date: normalizeDate(draft.day),
      timeZone,
    }
  }
  if (
    original &&
    original.precision !== 'date' &&
    !draft.offset &&
    original.timeZone === timeZone
  ) {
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

function parsedAmount(input: string, original?: string) {
  return input === original ? original : parseGamePower(input).toString()
}

export function buildRecord(
  draft: RecordDraft,
  request: EditorRequest,
  zone: string,
  id: string,
  automaticTime?: Instant,
): HistoryRecord {
  const time = automaticTime ?? draftTime(draft, request, zone)
  const previous = request.existing
  const base = {
    id: previous?.id ?? id,
    source: previous?.source ?? ('manual' as const),
    sequence: previous?.sequence ?? 0,
    ...(previous?.sourceFileId && {
      sourceFileId: previous.sourceFileId,
      sourceLine: previous.sourceLine,
    }),
    ...(draft.note && {
      note:
        previous && draft.note === displayNote(previous)
          ? previous.note
          : draft.note,
    }),
  }
  if (request.kind === 'level' || request.kind === 'rebirth') {
    if (time.precision === 'date') throw new Error('请填写记录时分。')
    if (request.kind === 'level')
      return {
        ...base,
        time,
        level: parseLevel(draft.level).toString(),
        ...(previous &&
          'level' in previous &&
          previous.calculator && { calculator: previous.calculator }),
        ...(draft.name && { observedRealm: canonicalRealmName(draft.name) }),
        ...(previous &&
          'level' in previous &&
          previous.screenshotText && {
            screenshotText: previous.screenshotText,
          }),
      }
    return {
      ...base,
      time,
      type: 'rebirth',
      ...(draft.finalLevel.trim() && {
        confirmedFinalLevel: parseLevel(draft.finalLevel).toString(),
      }),
      ...(draft.amount.trim() && {
        actualSettledPowerRaw: parsedAmount(
          draft.amount,
          previous && 'type' in previous && previous.type === 'rebirth'
            ? previous.actualSettledPowerRaw
            : undefined,
        ),
      }),
    }
  }
  const name = draft.name.trim()
  if (request.kind === 'realm')
    return {
      ...base,
      time,
      type: 'realm_change',
      ...(name && { realmName: canonicalRealmName(name) }),
    }
  if (!name) throw new Error('请填写' + kindLabels[request.kind] + '内容。')
  switch (request.kind) {
    case 'talent':
      return {
        ...base,
        time,
        type: 'talent_change',
        talentTier: name,
        ...(draft.bonus.trim() && { expBonusDisplay: draft.bonus.trim() }),
      }
    case 'version':
      return { ...base, time, type: 'version_change', gameVersion: name }
    case 'upgrade':
      return {
        ...base,
        time,
        type: 'upgrade',
        upgradeName: name,
        ...(draft.amount.trim() && {
          costPowerRaw: parsedAmount(
            draft.amount,
            previous && 'type' in previous && previous.type === 'upgrade'
              ? previous.costPowerRaw
              : undefined,
          ),
        }),
      }
  }
}

export function changeConfirmation(
  row: HistoryRecord,
  all: HistoryRecord[],
  placement: RecordPosition,
) {
  if ('type' in row && row.type !== 'rebirth') return ''
  const { row: placed, reordered } = positionRecord(row, all, placement)
  const changes = new Map([placed, ...reordered].map((r) => [r.id, r]))
  const after = [...all.filter((r) => !changes.has(r.id)), ...changes.values()]
  const result = segmentCycles(
    after.filter((r) => 'level' in r),
    after.filter((r) => 'type' in r),
  )

  if ('type' in row && row.type === 'rebirth') {
    const index = result.cycles.findIndex((c) => c.startEventId === row.id)
    const paired = result.rebirthLevels.get(row.id)?.id !== row.id
    const action = paired
      ? '这次转生与同一时刻的 1 级记录属于同一轮。'
      : index > 0
        ? '将关闭第 ' + index + ' 轮并开启第 ' + (index + 1) + ' 轮。'
        : '此转生将开启第一轮。'
    return (
      action +
      '新一轮从 1 级开始。' +
      (row.actualSettledPowerRaw === undefined
        ? '本次未填写实际领取的神力。'
        : '实际结算神力为 ' + row.actualSettledPowerRaw + ' 原始神力。')
    )
  } else if (
    'level' in row &&
    result.suggestions.some(
      (s) => s.afterId === row.id || s.beforeId === row.id,
    )
  ) {
    return '这条记录和相邻记录之间出现了等级下降。请核对时间和等级，确认无误后可以保存。'
  }

  return ''
}
