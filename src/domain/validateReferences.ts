import {
  attributes,
  type Fact,
  type Archive,
  type Balance,
  type Source,
  type GrowthEvent,
} from './model'
import { compareOrder } from './timeline'
import {
  check,
  text,
  sourceId,
  object,
  integer,
  tick,
  list,
  zone,
  raw,
  when,
  unique,
} from './validateFields'

export function validateSource(value: unknown): asserts value is Source {
  object(value, ['id', 'format', 'fileName', 'rawText', 'timeZone', 'matches'])
  sourceId(value.id)
  check(
    typeof value.rawText === 'string' && (value.format === 'txt' || value.format === 'csv'),
    '请核对来源原文和格式。',
  )
  zone(value.timeZone)
  if (value.fileName !== undefined) text(value.fileName, '文件名')
  if (value.matches === undefined) return
  list(value.matches)
  const original = new Set<string>()
  const targets = new Set<string>()
  const lines = new Set<number>()
  for (const item of value.matches) {
    object(item, ['line', 'observationId', 'recordId'])
    text(item.observationId, '原文记录编号')
    text(item.recordId, '匹配记录编号')
    integer(item.line, '对应行号', 1)
    check(!lines.has(item.line), '同一来源行不能重复对应。')
    lines.add(item.line)
    unique(original, item.observationId)
    unique(targets, item.recordId)
  }
}

export function validateBalance(value: unknown): asserts value is Balance {
  object(value, ['id', 'eventId', 'phase', 'versions', 'source'])
  text(value.id, '余额编号')
  text(value.eventId, '所属事件编号')
  check(
    value.source === 'manual' &&
      (value.phase === 'beforeSettlement' ||
        value.phase === 'afterSettlement' ||
        value.phase === 'afterPurchase'),
    '余额阶段或来源无效。',
  )
  list(value.versions)
  check(value.versions.length, '余额实录缺少版本。')
  let prior: number | undefined
  for (const version of value.versions) {
    object(version, ['knownAt', 'powerRaw', 'time'])
    tick(version.knownAt)
    when(version.time)
    if (version.powerRaw === null) check(prior !== undefined, '首笔余额不能是撤回。')
    else raw(version.powerRaw)
    check(prior === undefined || version.knownAt >= prior, '余额版本时刻倒序。')
    prior = version.knownAt
  }
}

// Versions ending at the exact tick of a linked write are possible witnesses:
// the order of separate transactions cannot be inferred from milliseconds.
function wasKnown(row: Fact, at: number, accepts: (version: Fact) => boolean): boolean {
  if ((row.firstKnownAt ?? 0) > at) return false
  if ((row.editedAt ?? 0) <= at && accepts(row)) return true
  const priorRows = row.revisions
  if (!priorRows) return false
  let low = 0,
    high = priorRows.length
  while (low < high) {
    const mid = Math.floor((low + high) / 2)
    if (priorRows[mid].until < at) low = mid + 1
    else high = mid
  }
  for (let i = low; i < priorRows.length; i++) {
    const prior = priorRows[i]
    if ((prior.row.editedAt ?? 0) <= at && accepts(prior.row)) return true
    if (prior.until > at) break
  }
  return false
}

type Upgrade = Extract<GrowthEvent, { type: 'upgrade' }>
function before(a: Fact, b: Fact) {
  return (
    a.time.precision !== 'date' &&
    b.time.precision !== 'date' &&
    (a.time.timestamp < b.time.timestamp ||
      (a.time.timestamp === b.time.timestamp && compareOrder(a, b) < 0))
  )
}

export function validateLedger(data: Archive) {
  if (
    !data.balances.length &&
    !data.events.some((e) => e.type === 'upgrade') &&
    !data.deletions.some((d) => d.kind === 'event')
  )
    return
  const deleted = new Map<string, number>()
  const events = new Map(data.events.map((event) => [event.id, event]))
  const observations = new Map(data.observations.map((o) => [o.id, o]))
  for (const d of data.deletions) {
    if (d.deletedAt === undefined || !d.row) continue
    deleted.set(d.id, d.deletedAt)
    if ('level' in d.row) observations.set(d.id, d.row)
    else events.set(d.id, d.row)
  }
  function purchase(event: Upgrade, cutoff: number, active: boolean) {
    const { rebirthId, beforeMeasurement } = event
    const at = event.editedAt ?? event.firstKnownAt ?? cutoff
    if (rebirthId) {
      const parent = events.get(rebirthId)
      const removedAt = deleted.get(rebirthId)
      check(
        parent?.type === 'rebirth' &&
          at <= (removedAt ?? Infinity) &&
          wasKnown(parent, at, (row) => before(row, event)) &&
          (!active || (removedAt === undefined && before(parent, event))),
        '关联购买必须排在有效转生之后，请核对引用和同刻顺序。',
      )
    }
    if (!beforeMeasurement) return
    const { observationId, asOf } = beforeMeasurement
    const source = observations.get(observationId)
    check(
      source &&
        asOf <= at &&
        asOf <= (deleted.get(observationId) ?? Infinity) &&
        wasKnown(source, asOf, (version) => {
          // Legacy receipts allow equal occurrence times regardless of source order.
          if (
            !('level' in version) ||
            !version.calculator ||
            event.time.precision === 'date' ||
            version.time.timestamp > event.time.timestamp
          )
            return false
          const current = version.calculator.current
          return attributes.every(
            (key, i) => event.before?.[key] === BigInt(current[i]).toString(),
          )
        }),
      '购买前面板与关联的计算器实测版本不符。',
    )
  }
  for (const event of events.values()) {
    if (event.type !== 'upgrade') continue
    for (const v of event.revisions ?? [])
      if ('type' in v.row && v.row.type === 'upgrade') purchase(v.row, v.until, false)
    purchase(event, deleted.get(event.id) ?? Infinity, !deleted.has(event.id))
  }
  const phases = new Set<string>()
  for (const balance of data.balances) {
    const { phase, eventId, versions } = balance
    const owner = events.get(eventId)
    const removed = deleted.get(eventId)
    check(
      owner?.type === (phase === 'afterPurchase' ? 'upgrade' : 'rebirth'),
      '余额阶段与所属事件不符。',
    )
    unique(phases, phase + '/' + eventId)
    for (const v of versions) {
      check(
        v.knownAt <= (removed ?? Infinity) &&
          wasKnown(owner, v.knownAt, (row) => {
            const time = row.time
            return (
              v.powerRaw === null ||
              (time.precision !== 'date' &&
                time.timestamp === v.time.timestamp &&
                time.precision === v.time.precision &&
                time.timeZone === v.time.timeZone)
            )
          }),
        '余额所对应的事件时间或版本不存在。',
      )
    }
    const last = versions[versions.length - 1]
    check(
      last.powerRaw === null ||
        (removed === undefined &&
          owner.time.precision !== 'date' &&
          owner.time.timestamp === last.time.timestamp),
      '所属事件已删除或改时，请撤回或修正余额。',
    )
  }
}

function physicalLines(raw: string) {
  const endings = /\r\n?|\n/g
  let count = 1
  while (endings.test(raw)) count++
  return count
}

export function validateOrigins(data: Archive, ids: Set<string>) {
  if (
    !data.sources.length &&
    !data.aliases.length &&
    !data.observations.some((o) => o.sourceFileId) &&
    !data.events.some((e) => e.sourceFileId) &&
    !data.deletions.some((d) => d.sourceFileId)
  )
    return
  const files = new Map(
    data.sources.map((file) => [
      file.id,
      {
        format: file.format,
        count: physicalLines(file.rawText),
        lines: new Set(file.matches?.map((m) => m.line)),
        targets: new Set(file.matches?.map((m) => m.recordId)),
      },
    ]),
  )
  for (const table of [data.observations, data.events, data.deletions]) {
    for (const row of table) {
      if (!row.sourceFileId) continue
      const file = files.get(row.sourceFileId)
      check(
        file &&
          row.source === file.format + '_import' &&
          row.sourceLine !== undefined &&
          row.sourceLine <= file.count,
        '缺少来源原文或来源行号越界。',
      )
      // An imported event may cite a level line as evidence without claiming
      // its measurement. Only the level or a tombstone for it occupies the line.
      if ('level' in row || ('kind' in row && row.kind === 'observation')) {
        check(
          !file.lines.has(row.sourceLine) && !file.targets.has(row.id),
          '同一来源的原文行或对应记录不能重复使用。',
        )
        file.lines.add(row.sourceLine)
      }
    }
  }
  if (!data.aliases.length && !data.sources.some((file) => file.matches?.length)) return
  const targets = new Set(data.deletions.map((d) => d.id))
  for (const event of data.events) if (event.type === 'rebirth') targets.add(event.id)
  for (const row of data.observations)
    if (row.calculator || row.calculatorReading) targets.add(row.id)
  for (const alias of data.aliases)
    check(targets.has(alias.recordId), '跨设备编号须指向实测、转生或删除记录。')
  for (const { id, row } of data.deletions) {
    if (row && 'type' in row && row.type !== 'rebirth') targets.delete(id)
  }
  for (const row of data.observations) targets.add(row.id)
  const decisions = new Map<string, string>()
  for (const file of data.sources) {
    for (const link of file.matches ?? []) {
      const previous = decisions.get(link.observationId)
      check(
        link.line <= (files.get(file.id)?.count ?? 0) &&
          !ids.has(link.observationId) &&
          targets.has(link.recordId) &&
          (!previous || previous === link.recordId),
        '导入原文对应的记录不存在或其编号冲突。',
      )
      decisions.set(link.observationId, link.recordId)
    }
  }
}
