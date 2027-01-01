import type { Fact, GrowthEvent, History, Journal, Observation, Phase } from '../model'
import { compareOrder, historyAt, rebirthPairs } from '../timeline'
import { sameValue } from '../archiveIdentity'
import { sameTime } from './order'

// A ledger submission stamps the event and all changed balances with the same
// knowledge time. A newer balance-only edit must not roll back an older receipt.
export function undoTarget(data: Pick<Journal, 'balances'>, current: Fact) {
  const revision = current.revisions?.at(-1)
  const entries =
    'type' in current && (current.type === 'rebirth' || current.type === 'upgrade')
      ? data.balances.filter((entry) => entry.eventId === current.id)
      : []
  const until = Math.max(
    revision?.until ?? -1,
    ...entries.map((b) => b.versions.at(-1)!.knownAt),
  )
  if (until < 0) return
  if (
    until === current.firstKnownAt &&
    !revision &&
    entries.every((entry) => entry.versions.length === 1)
  )
    return
  const prior = revision?.until === until ? revision.row : undefined
  const balances: { phase: Phase; powerRaw: string | null }[] = []
  for (const { phase, versions } of entries) {
    if (versions.at(-1)!.knownAt !== until) continue
    let index = versions.length - 2
    // Moving a transaction first carries its old reading to the new time.
    // The editor can then correct the amount within that same submission.
    if (
      prior &&
      !sameValue(prior.time, current.time) &&
      versions[index]?.knownAt === until &&
      sameValue(versions[index].time, current.time) &&
      versions[index].powerRaw === versions[index - 1]?.powerRaw
    )
      index--
    if (
      versions[index]?.knownAt === until ||
      prior?.editedAt === until ||
      current.firstKnownAt === until
    )
      return { error: '同一毫秒有多次修订，无法区分交易和余额，请在编辑中核对。' }
    balances.push({ phase, powerRaw: versions[index]?.powerRaw ?? null })
  }
  return { prior, until, balances }
}

export function resetMarker(
  row: Fact,
): row is Observation | Extract<GrowthEvent, { type: 'rebirth' }> {
  return 'level' in row ? row.level === '1' : row.type === 'rebirth'
}

export function pairedId(history: History, row: Fact) {
  const pairs = rebirthPairs(history)
  return 'level' in row
    ? pairs.get(row.id)
    : [...pairs].find(([, event]) => event === row.id)?.[0]
}

// A revision stores the old image, not the new one. Walk backwards in commit
// order, even when two edits share a millisecond. Skip unrelated changes only.
function beforeChange(peer: Fact, at: number, different: (a: Fact, b: Fact) => boolean) {
  let next = peer
  let previous: Fact | undefined
  const chain = peer.revisions ?? []
  for (let i = chain.length - 1; i >= 0; i--) {
    const { until, row } = chain[i]
    if (until < at) break
    if (different(row, next)) {
      if (until > at || previous)
        throw Error('对应记录已发生其他变化，无法安全撤销，请重新核对。')
      previous = row
    }
    next = row
  }
  return previous
}

export function undoOrder(
  data: History,
  peers: Fact[],
  current: Fact,
  prior: Fact,
  at: number,
) {
  const restored = new Map<string, Fact>()
  const conflict = '同刻顺序已变化，无法安全撤销。请核对后重新排序。'
  if (!sameTime(current, prior)) {
    if (peers.some((r) => r.sequence === prior.sequence)) throw Error(conflict)
    return restored
  }

  const then = historyAt(data, at)
  const group = [...then.observations, ...then.events].filter(
    (row) => row.id !== current.id && sameTime(row, current),
  )
  // Only the old full layout (2, 4, ...) could move a row without changing
  // its sequence. An independently placed neighbour may share the same tick.
  if (current.sequence === prior.sequence) {
    const numbered = [...group, current]
      .sort(compareOrder)
      .every((row, i) => row.sequence === 2 * (i + 1))
    const crossed = group.some((peer) =>
      peer.revisions?.some(
        ({ until, row }) =>
          until === at &&
          sameTime(row, prior) &&
          Math.sign(compareOrder(row, prior)) !== Math.sign(compareOrder(peer, current)),
      ),
    )
    if (!numbered || !crossed) return restored
  }

  const live = new Map(peers.map((peer) => [peer.id, peer]))
  if (group.length !== live.size) throw Error(conflict)
  for (const member of group) {
    const peer = live.get(member.id)
    if (!peer || peer.sequence !== member.sequence) throw Error(conflict)
    const previous = beforeChange(
      peer,
      at,
      (a, b) => a.sequence !== b.sequence || !sameTime(a, b),
    )
    if (!previous) {
      if (peer.firstKnownAt === at && peer.sequence === prior.sequence) throw Error(conflict)
      continue
    }
    if (!sameTime(previous, current)) throw Error(conflict)
    restored.set(peer.id, { ...peer, sequence: previous.sequence })
  }
  // A single placement can only move one row through a stable list of peers.
  // Do not unwind independent reorders which happened on the same clock tick.
  const original = peers.map((peer) => restored.get(peer.id) ?? peer).sort(compareOrder)
  if (original.some((row, i) => row.id !== peers[i].id)) throw Error(conflict)
  return restored
}

export function undoConfirmation(
  data: History,
  rows: ReadonlyMap<string, Fact>,
  current: Fact,
  prior: Fact,
  at: number,
) {
  if (
    !resetMarker(current) ||
    (!resetMarker(prior) && current.confirmedFinalLevel === undefined) ||
    (resetMarker(prior) && prior.confirmedFinalLevel === current.confirmedFinalLevel)
  )
    return
  const original = pairedId(historyAt(data, at), current)
  if (original !== pairedId(data, current))
    throw Error('这笔记录的转生配对已变化，无法撤销。请先核对转生。')
  if (!original) return
  const peer = rows.get(original)
  if (!peer || !resetMarker(peer)) throw Error('找不到原来的转生配对，请重新核对。')
  const previous = beforeChange(
    peer,
    at,
    (a, b) =>
      !resetMarker(a) ||
      !resetMarker(b) ||
      !sameTime(a, b) ||
      a.confirmedFinalLevel !== b.confirmedFinalLevel,
  )
  // An already equal value needed no paired edit. Never guess its prior value.
  if (!previous) return
  if (
    !resetMarker(previous) ||
    !sameTime(previous, peer) ||
    peer.confirmedFinalLevel !== current.confirmedFinalLevel
  )
    throw Error('原配对的转生前等级已变化，无法撤销。请核对记录。')
  const restored = { ...peer }
  if (previous.confirmedFinalLevel === undefined) delete restored.confirmedFinalLevel
  else restored.confirmedFinalLevel = previous.confirmedFinalLevel
  return restored
}
