import type { Fact, History, Observation, Point, Round, Timeline } from '../../domain/model'
import { grouped } from '../../domain/power'
import { DAY, formatHistoryTime, formatLocal, startOfDay } from '../../domain/time'
import { compareOrder, rebirthPairs } from '../../domain/timeline'
import { displayRealm } from '../skins/catalog'

export const sources = {
  manual: '手动记录',
  screenshot: '战斗截图',
  confirmed_history: '已确认历史',
  txt_import: 'TXT 导入',
  csv_import: 'CSV 导入',
}
export const categories = {
  all: '全部类型',
  level: '等级',
  rebirth: '转生',
  calculator: '计算器观测',
  realm: '秘境记录与变化',
  talent: '异能变化',
  version: '版本变化',
  upgrade: '强化与购买',
  date: '仅日期的环境变化',
}

export function caption(row: Fact) {
  if ('level' in row) return grouped(row.level) + ' 级'
  switch (row.type) {
    case 'realm_change':
      return '秘境变化' + (row.realmName ? ' · ' + displayRealm(row.realmName) : '')
    case 'version_change':
      return '版本变化 · ' + row.gameVersion
    case 'talent_change':
      return '异能变化 · ' + row.talentTier
    case 'upgrade':
      return '强化 · ' + row.upgradeName
    case 'rebirth':
      return '转生 · 1 级'
  }
}

export function shownTime(fact: Fact, zone: string) {
  return fact.time.precision === 'date'
    ? fact.time.date + '（仅日期）'
    : formatHistoryTime(fact.time, zone).replace('T', ' ')
}

export function cycleId(round: Round) {
  return 'cycle:' + round.points[0].id
}

export interface HistoryRow {
  fact: Fact
  at: number
  round?: string
  start?: number
  priorRound?: string
  pair?: string
  level?: Observation
  earlier?: string
  later?: string
  day: string
}
function sameSlot(a: HistoryRow, b: HistoryRow) {
  if (a.at !== b.at) return false
  const first = a.fact.time,
    second = b.fact.time
  if (first.precision !== 'date') return second.precision !== 'date'
  return (
    second.precision === 'date' &&
    first.date === second.date &&
    first.timeZone === second.timeZone
  )
}

export function historyRows(data: History, line: Timeline): HistoryRow[] {
  const zone = data.settings.timeZone
  const rows: HistoryRow[] = []
  for (const fact of [...data.observations, ...data.events]) {
    const time = fact.time
    const at = time.precision === 'date' ? startOfDay(time) : time.timestamp
    const day =
      time.precision === 'date' ? time.date : formatLocal(at, zone, 'minute').slice(0, 10)
    rows.push({ fact, at, day })
  }
  rows.sort(
    (a, b) =>
      a.at - b.at ||
      Number(b.fact.time.precision === 'date') - Number(a.fact.time.precision === 'date') ||
      (a.fact.time.precision === 'date' && b.fact.time.precision === 'date'
        ? a.day.localeCompare(b.day) || a.fact.time.timeZone.localeCompare(b.fact.time.timeZone)
        : 0) ||
      compareOrder(a.fact, b.fact),
  )
  // The line already pairs every visible reset. Only future events need
  // another pass, since the editable list also includes rows beyond asOf.
  const future = data.events.filter(
    (row) => row.time.precision !== 'date' && row.time.timestamp > line.asOf,
  )
  const pairs = new Map<string, string>()
  const paired = new Map<string, Observation>()
  const openings = new Map<string, { round: string; start?: number; priorRound?: string }>()
  if (future.some((row) => row.type === 'rebirth')) {
    const observations = data.observations.filter((row) => row.time.timestamp > line.asOf)
    const pending = rebirthPairs({
      observations,
      events: future,
      deletions: [],
      settings: data.settings,
    })
    for (const one of observations) {
      const id = pending.get(one.id)
      if (id !== undefined) {
        paired.set(id, one)
        pairs.set(one.id, id)
      }
    }
  }
  for (const [i, round] of line.rounds.entries()) {
    const first = round.points[0]
    const membership = {
      round: cycleId(round),
      start: round.start,
      priorRound: i ? cycleId(line.rounds[i - 1]) : undefined,
    }
    openings.set(first.id, membership)
    if (first.event) {
      openings.set(first.event.id, membership)
      if (first.observation) {
        pairs.set(first.observation.id, first.event.id)
        paired.set(first.event.id, first.observation)
      }
    }
  }
  let current: { round: string; start?: number } | undefined
  const result: HistoryRow[] = []
  // Walk in source order, then emit each group newest first without reversing its members.
  let groupStart = 0
  for (let i = 0; i < rows.length; i++) {
    const item = rows[i],
      row = item.fact
    const opening = openings.get(row.id)
    if (opening) current = opening
    if (item.at <= line.asOf && row.time.precision !== 'date') {
      item.round = current?.round
      if ('level' in row && row.calculator) item.start = current?.start
    }
    if ('level' in row) {
      item.level = row
      item.pair = pairs.get(row.id)
    } else if (row.type === 'rebirth') {
      item.priorRound = opening?.priorRound
      const one = paired.get(row.id)
      item.pair = one?.id
      item.level = one ?? {
        id: row.id,
        sequence: row.sequence,
        level: '1',
        time: row.time,
        source: row.source,
        note: row.note,
      }
    }
    if (i > groupStart) item.earlier = rows[i - 1].fact.id
    if (rows[i + 1] && sameSlot(item, rows[i + 1])) item.later = rows[i + 1].fact.id
    else {
      for (let j = i; j >= groupStart; j--) result.push(rows[j])
      groupStart = i + 1
    }
  }
  return result.reverse()
}

function typeMatch(row: HistoryRow, kind?: string) {
  const { fact, pair } = row
  switch (kind) {
    case 'date':
      return fact.time.precision === 'date'
    case 'level':
      return 'level' in fact || (fact.type === 'rebirth' && !pair)
    case 'rebirth':
      return 'level' in fact ? fact.level === '1' && !pair : fact.type === 'rebirth'
    case 'calculator':
      return 'level' in fact && !!(fact.calculator || fact.calculatorReading)
    case 'upgrade':
      return 'type' in fact && fact.type === 'upgrade'
    case 'realm':
      return 'level' in fact ? !!fact.observedRealm : fact.type === 'realm_change'
    case 'version':
    case 'talent':
      return 'type' in fact && fact.type === kind + '_change'
    default:
      return true
  }
}

function normalize(value: string) {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replaceAll(',', '')
    .replace(/(\d)\s+级/g, '$1级')
}

export function searchIndex(rows: HistoryRow[]) {
  const index = new Map<string, string>()
  for (const { fact, day } of rows) {
    const terms = [
      day,
      'level' in fact ? fact.level + '级' : caption(fact),
      sources[fact.source],
      fact.note,
    ]
    if ('level' in fact)
      terms.push(
        fact.playerName,
        fact.playerId,
        fact.stageFloor,
        fact.observedRealm,
        fact.observedRealm && displayRealm(fact.observedRealm),
        fact.experienceCorrectionPercent,
      )
    if ('type' in fact && fact.type === 'talent_change') terms.push(fact.expBonusDisplay)
    index.set(fact.id, normalize(terms.join(' ')))
  }
  return index
}

export function matching(
  rows: HistoryRow[],
  filters: Record<string, string>,
  query = '',
  index?: Map<string, string>,
  target?: string,
) {
  if (target !== undefined) return rows.filter((row) => row.fact.id === target)
  const { day, kind, cycle } = filters
  const terms = normalize(query).trim().split(/\s+/).filter(Boolean)
  const search = terms.length ? (index ?? searchIndex(rows)) : undefined
  return rows.filter(
    (row) =>
      (!day || row.day === day) &&
      (!cycle || cycle === 'all' || row.round === cycle || row.priorRound === cycle) &&
      typeMatch(row, kind) &&
      (!search || terms.every((term) => search.get(row.fact.id)?.includes(term))),
  )
}

export function forExport(rows: HistoryRow[]) {
  const selected = new Map<string, Observation>()
  for (const { level } of rows) if (level) selected.set(level.id, level)
  return [...selected.values()]
}

function dailyRate(first: Point, last: Point) {
  const elapsed = last.at - first.at
  if (elapsed <= 0 || last.power < first.power || first.uncertain || last.uncertain) return
  const value = (last.power - first.power) * BigInt(DAY)
  const scale = BigInt(elapsed) * 10n ** 15n
  if (value > 0n && value * 2n < scale) return '< 0.001 AA/天'
  const milli = (value + scale / 2n) / scale
  return grouped(milli / 1000n) + '.' + (milli % 1000n).toString().padStart(3, '0') + ' AA/天'
}

export function roundSegments(round: Round, mixed: boolean) {
  const result: { first: Point; last: Point; highest?: string; daily?: string }[] = []
  for (const point of round.points) {
    const current = result.at(-1)
    const level = point.observation?.level
    if (!current || current.first.segment !== point.segment) {
      result.push({ first: point, last: point, highest: level })
      continue
    }
    current.last = point
    if (level && (!current.highest || BigInt(level) > BigInt(current.highest)))
      current.highest = level
  }
  if (!mixed) for (const group of result) group.daily = dailyRate(group.first, group.last)
  return result
}
