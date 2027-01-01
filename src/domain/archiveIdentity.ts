import type { Deletion, Fact, Journal } from './model'
import { compareOrder } from './timeline'
import { localClock } from './validateFields'

// Published calculator starts carry this marker. Identical hand-entered
// resets are separate facts and must not be silently treated as aliases.
export const calculatorResetNote = '收益计算器确认的转生时间'

function calculatorRecord(row: Fact) {
  return 'level' in row
    ? !!(row.calculator || row.calculatorReading)
    : row.type === 'rebirth' && row.note === calculatorResetNote
}

function dictionary(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

// JSON omits optional undefined properties. Property insertion order can also
// differ between a database row and a file assembled on another device.
export function sameValue(left: unknown, right: unknown): boolean {
  if (left === right) return true
  if (Array.isArray(left)) {
    return (
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((v, i) => sameValue(v, right[i]))
    )
  }
  if (!dictionary(left) || !dictionary(right)) return false
  const keys = Object.keys(left).filter((key) => left[key] !== undefined)
  if (keys.length !== Object.keys(right).filter((key) => right[key] !== undefined).length)
    return false
  return keys.every((key) => Object.hasOwn(right, key) && sameValue(left[key], right[key]))
}

type Stored = Fact | Deletion
type Ids = Map<string, string>
function visitFact(row: Fact, ids: Ids) {
  row.id = ids.get(row.id) ?? row.id
  if ('type' in row && row.type === 'upgrade') {
    if (row.rebirthId) row.rebirthId = ids.get(row.rebirthId) ?? row.rebirthId
    const ref = row.beforeMeasurement
    if (ref) ref.observationId = ids.get(ref.observationId) ?? ref.observationId
  }
  for (const version of row.revisions ?? []) visitFact(version.row, ids)
}

function isolatedFacts(data: Journal) {
  const byTime = new Map<number, Fact | null>()
  const resets = new Set<number>()
  function track(row: Fact) {
    if (row.time.precision === 'date') return
    const at = row.time.timestamp
    byTime.set(at, byTime.has(at) ? null : row)
    if ('level' in row) {
      const start = row.calculator?.rebirthAt ?? row.calculatorReading?.rebirthAt
      if (start) resets.add(localClock(start))
    }
  }
  data.observations.forEach(track)
  data.events.forEach(track)
  return (at: number) => {
    const row = byTime.get(at)
    if (!row || row.source !== 'manual' || row.editedAt !== undefined) return
    if (calculatorRecord(row) && ('level' in row || resets.has(at))) return row
  }
}

function hasCalculator(data: Journal) {
  return data.observations.some((row) => row.calculator || row.calculatorReading)
}

function comparable(row: Fact) {
  return { ...row, id: undefined, firstKnownAt: undefined }
}

// Equal names, equal levels or equal reset times alone are insufficient.
// Automatic identity is limited to a single, unedited calculator reading
// (or its explicit start) on each side of the same instant.
export function reconcileIds(local: Journal, incoming: Journal): Ids {
  const ids: Ids = new Map()
  if (
    !local.aliases.length &&
    !incoming.aliases.length &&
    (!hasCalculator(local) || !hasCalculator(incoming))
  )
    return ids
  const known = new Map<string, string>()
  const localIds = new Set<string>()
  for (const collection of [local.observations, local.events, local.deletions]) {
    for (const row of collection) localIds.add(row.id)
  }
  for (const a of local.aliases) known.set(a.id, a.recordId)
  const resolve = (id: string) => (localIds.has(id) ? id : known.get(id))
  const assign = (id: string, target: string) => {
    if (ids.has(id) && ids.get(id) !== target)
      throw new Error('一条来源对应多个本机编号，无法合并。')
    ids.set(id, target)
  }
  for (const { id, recordId } of incoming.aliases) {
    const localId = resolve(id)
    if (localId) assign(recordId, localId)
  }
  const left = isolatedFacts(local)
  const right = isolatedFacts(incoming)
  const claimed = new Set<string>()
  function match(row: Stored) {
    const localId = resolve(row.id)
    if (localId) assign(row.id, localId)
    if (!ids.has(row.id) && 'time' in row && row.time.precision !== 'date') {
      const at = row.time.timestamp
      const existing = left(at)
      if (existing && right(at) && sameValue(comparable(existing), comparable(row)))
        assign(row.id, existing.id)
    }
    const target = ids.get(row.id)
    if (target) {
      if (claimed.has(target)) throw new Error('备份中多条记录对应同一条本机记录。')
      claimed.add(target)
    }
  }
  incoming.observations.forEach(match)
  incoming.events.forEach(match)
  incoming.deletions.forEach(match)
  for (const [id, target] of ids) {
    if (id === target) ids.delete(id)
  }
  if (ids.size) {
    for (const row of incoming.observations) visitFact(row, ids)
    for (const row of incoming.events) visitFact(row, ids)
    for (const d of incoming.deletions) {
      d.id = ids.get(d.id) ?? d.id
      if (d.row) visitFact(d.row, ids)
    }
    for (const source of incoming.sources) {
      for (const link of source.matches ?? [])
        link.recordId = ids.get(link.recordId) ?? link.recordId
    }
    for (const balance of incoming.balances)
      balance.eventId = ids.get(balance.eventId) ?? balance.eventId
  }
  for (const alias of incoming.aliases) {
    const target = ids.get(alias.recordId) ?? alias.recordId
    if (alias.id !== target) assign(alias.id, target)
  }
  for (const [id, recordId] of ids) {
    if (known.has(id)) continue
    if (localIds.has(id)) throw new Error('别名占用了本机记录编号，无法合并。')
    local.aliases.push({ id, recordId })
  }
  return ids
}

function identicalRecord(a: Stored, b: Stored) {
  if (sameValue(a, b)) return true
  if ('kind' in a || 'kind' in b) {
    // Very old deletions identified a source measurement without a mirror.
    // Keep both files, but honor the deletion exactly once by original ID.
    return (
      'kind' in a &&
      'kind' in b &&
      a.kind === 'observation' &&
      b.kind === 'observation' &&
      !!a.sourceFileId &&
      !!b.sourceFileId &&
      !a.row &&
      !b.row
    )
  }
  if (a.editedAt !== undefined || b.editedAt !== undefined) return false
  if (a.sourceFileId && b.sourceFileId && 'level' in a && 'level' in b) {
    // A stable group ID survives prepending dates to the text. Keep the
    // local file and line as its first source; both raw texts are retained.
    return sameValue(
      { ...comparable(a), source: undefined, sourceFileId: undefined, sourceLine: undefined },
      { ...comparable(b), source: undefined, sourceFileId: undefined, sourceLine: undefined },
    )
  }
  if (
    a.firstKnownAt !== undefined &&
    b.firstKnownAt !== undefined &&
    a.firstKnownAt !== b.firstKnownAt &&
    a.source !== 'confirmed_history' &&
    !calculatorRecord(a)
  )
    return false
  return sameValue(comparable(a), comparable(b))
}

/** An edit can move a record. Its group still belongs to the original clock. */
export function rememberDigest(known: Map<number, string>, id: string) {
  if (!id.startsWith('import:')) return
  const [, clock, hash, position, ...rest] = id.split(':')
  if (
    rest.length ||
    !/^[-]?\d+$/.test(clock) ||
    !/^[a-f0-9]{64}$/.test(hash) ||
    !/^\d+$/.test(position)
  )
    return
  const at = Number(clock)
  const prior = known.get(at)
  if (prior !== undefined && prior !== hash)
    throw new Error('同一时刻的来源内容或行序冲突，请核对两份原文。')
  known.set(at, hash)
  return { at, index: Number(position) }
}

// The previous importer inserted one line at a time. A later insertion in
// that same transaction could renumber earlier lines. Only versions from
// the acquisition tick can prove the original position. Picking the lowest
// available position leaves every possible later position open.
function importPosition(row: Fact, at: number, previous?: Fact) {
  let position: Fact | undefined
  function consider(version: Fact) {
    if (version.editedAt !== undefined && version.editedAt !== row.firstKnownAt) return
    if (version.time.precision === 'date' || version.time.timestamp !== at) return
    if (previous && compareOrder(previous, version) >= 0) return
    if (!position || compareOrder(version, position) < 0) position = version
  }
  for (const prior of row.revisions ?? []) {
    consider(prior.row)
    if (prior.until !== row.firstKnownAt) break
  }
  consider(row)
  return position
}

// One instant has a single ordered import group, including rows that no
// longer appear as active facts. The same invariant applies within a file.
export function checkSourceGroups(...journals: Journal[]) {
  const known = new Map<number, string>()
  const proven: { at: number; index: number; batch: number; row: Fact }[] = []
  function claim(id: string, row?: Fact) {
    const position = rememberDigest(known, id)
    const first = row?.revisions?.[0]?.row ?? row
    if (position && row && first?.firstKnownAt !== undefined && first.editedAt === undefined)
      proven.push({ ...position, batch: first.firstKnownAt, row })
  }
  for (const journal of journals) {
    if (!journal.sources.length) continue
    for (const row of journal.observations) if (row.sourceFileId) claim(row.id, row)
    for (const row of journal.deletions)
      if (row.sourceFileId && row.kind === 'observation') claim(row.id, row.row)
    for (const source of journal.sources) {
      for (const match of source.matches ?? []) rememberDigest(known, match.observationId)
    }
  }
  // A restored fragment can be completed by a later import. First positions
  // from separate writes can use different numbering. Compare each batch
  // across all fragments, even if another batch fills an intervening line.
  proven.sort((a, b) => a.at - b.at || a.batch - b.batch || a.index - b.index)
  let previous: Fact | undefined
  for (const [i, item] of proven.entries()) {
    const before = proven[i - 1]
    if (!before || before.at !== item.at || before.batch !== item.batch) previous = undefined
    else if (before.index === item.index) continue
    previous = importPosition(item.row, item.at, previous)
    if (!previous)
      throw new Error('来源原文第 ' + item.row.sourceLine + ' 行的同刻顺序与记录不符。')
  }
}

export function mergeRecords(local: Journal, incoming: Journal) {
  const index = new Map<string, Stored>()
  const occupied = new Set<string>()
  const calculatorTimes = hasCalculator(incoming) ? new Set<number>() : undefined
  function remember(row: Fact) {
    index.set(row.id, row)
    if (row.time.precision === 'date') return
    occupied.add(row.time.timestamp + '#' + row.sequence)
    calculatorTimes?.add(row.time.timestamp)
  }
  local.observations.forEach(remember)
  local.events.forEach(remember)
  for (const d of local.deletions) index.set(d.id, d)
  let added = 0,
    skipped = 0,
    keptKnownAt = false
  function copy<T extends Stored>(from: T[], to: T[]) {
    for (const row of from) {
      const present = index.get(row.id)
      if (present) {
        if (!identicalRecord(present, row)) {
          if (Object.hasOwn(row, 'kind') !== Object.hasOwn(present, 'kind'))
            throw new Error('删除标记与现有记录冲突，请在空档恢复查看。')
          throw new Error('同编号记录的内容、顺序或修订冲突，请在空档恢复查看。')
        }
        if (!('kind' in row)) {
          if (!('kind' in present) && present.firstKnownAt !== row.firstKnownAt)
            keptKnownAt = true
          skipped++
        }
        continue
      }
      if (!('kind' in row)) {
        if (row.time.precision !== 'date') {
          const at = row.time.timestamp
          if (calculatorRecord(row) && calculatorTimes?.has(at))
            throw new Error('同刻已有其他实测，无法确认是否为同一条计算器记录。')
          if (occupied.has(at + '#' + row.sequence))
            throw new Error('同刻记录的先后顺序有冲突，请核对两份记录后再合并。')
        }
        added++
      }
      to.push(row)
    }
  }
  copy(incoming.observations, local.observations)
  copy(incoming.events, local.events)
  copy(incoming.deletions, local.deletions)
  return { added, skipped, keptKnownAt }
}
