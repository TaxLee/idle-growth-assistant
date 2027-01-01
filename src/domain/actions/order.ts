import type { Fact, Observation } from '../model'

export type Position = { afterId?: string; beforeId?: string }

export function sameTime(a: Fact, b: Fact) {
  return a.time.precision === 'date'
    ? b.time.precision === 'date' &&
        a.time.date === b.time.date &&
        a.time.timeZone === b.time.timeZone
    : b.time.precision !== 'date' && a.time.timestamp === b.time.timestamp
}

export function sameReading(row: Observation, peer: Fact) {
  return (
    sameTime(row, peer) &&
    ('level' in peer ? peer.level === row.level : peer.type === 'rebirth' && row.level === '1')
  )
}

export function position(group: Fact[], { beforeId, afterId }: Position) {
  const right =
    beforeId === undefined ? group.length : group.findIndex((row) => row.id === beforeId)
  const left = afterId === undefined ? right - 1 : group.findIndex((row) => row.id === afterId)
  if (
    right < 0 ||
    (afterId !== undefined && left < 0) ||
    (beforeId !== undefined && left + 1 !== right)
  )
    throw Error('同一时刻的记录已改变，请重新选择插入位置。')
  return left + 1
}

// If an existing row moved, make sure it gets its own revision even if its new
// index would happen to generate exactly the same number.
export function renumber(group: Fact[], moved?: Fact): Fact[] {
  return group.map((row, i) => {
    const value = 2 * (i + 1)
    const sequence = moved?.id === row.id && moved.sequence === value ? value - 1 : value
    return { ...row, sequence }
  })
}

// Keep prior sequence numbers wherever there is space. If a gap fills up, only
// this instant gets renumbered. The caller stores every changed old number.
export function layout(group: Fact[], incoming: Set<string>, moved?: Fact): Fact[] {
  const placed: Fact[] = []
  for (let start = 0; start < group.length;) {
    let end = start
    while (end < group.length && incoming.has(group[end].id)) end++
    const left = placed.at(-1)?.sequence ?? 0
    const right = group[end]?.sequence
    const count = end - start
    const step = right === undefined ? 2 : Math.min(2, Math.floor((right - left) / (count + 1)))
    if (count && (step < 1 || !Number.isSafeInteger(left + count * step))) {
      return renumber(group, moved)
    }
    for (let i = start; i < end; i++)
      placed.push({ ...group[i], sequence: left + (i - start + 1) * step })
    if (end < group.length) placed.push(group[end])
    start = end + 1
  }
  return placed
}
