import type { Fact, History, Observation } from '../model'
import { displayTime } from '../time'

const header = /^SHA-256 ([a-f0-9]{64})\n/
export function sameShot(left: string | undefined, right: string | undefined) {
  if (!left || !right) return false
  if (left === right) return true
  const known = header.exec(left)?.[1]
  return !!known && known === header.exec(right)?.[1]
}

export function matchesShot(row: Observation, text: string | undefined) {
  if (!text) return false
  if (sameShot(row.screenshotText, text) || sameShot(row.battleScreenshotText, text))
    return true
  const digest = header.exec(text)?.[1]
  return (
    !!digest && row.source === 'screenshot' && row.id.startsWith('screenshot:' + digest + ':')
  )
}

// A file without a clock gets a new selection time on each attempt. Only
// substitute the legacy "upload" marker when that time was left unchanged.
function clock(row: Observation, text: string) {
  const selected = /^[^\n]*\n截图 [^\n]*\n时间取自选图时间 ([^\n]+) (\S+)(?:\n|$)/.exec(text)
  if (selected) {
    try {
      const local = displayTime({ ...row.time, timeZone: selected[2], precision: 'second' })
      if (local === selected[1]) return 'upload'
    } catch {
      // Unknown provenance in an older backup cannot override the confirmed time.
    }
  }
  return row.time.timestamp
}

export function repeatShot(data: History, fresh: Observation, matchId?: string | null) {
  const proof = fresh.screenshotText
  if (!proof) return
  const digest = header.exec(proof)?.[1]
  const stamp = clock(fresh, proof)
  const legacyId = digest && 'screenshot:' + digest + ':' + stamp + ':' + fresh.level
  const matches = (row: Fact) => {
    if (!('level' in row) || row.level !== fresh.level) return false
    if (row.id === legacyId) return stamp === 'upload' || row.time.timestamp === stamp
    const sameId = row.id === fresh.id
    const matchesText = (text?: string) => {
      if (!text || !sameShot(text, proof)) return false
      return (
        row.time.timestamp === fresh.time.timestamp ||
        (stamp === 'upload' && clock(row, text) === 'upload')
      )
    }
    if (matchesText(row.battleScreenshotText)) return true
    if (!sameId && row.id.startsWith('screenshot:') && fresh.id.startsWith('screenshot:'))
      return false
    return matchesText(row.screenshotText)
  }
  const prior = (row: Fact) => row.revisions?.some((version) => matches(version.row))
  for (const deleted of data.deletions) {
    if (
      deleted.kind === 'observation' &&
      (deleted.id === legacyId || (deleted.row && (matches(deleted.row) || prior(deleted.row))))
    )
      throw Error('该截图记录已删除，不能覆盖删除凭据。')
  }
  let peer: Observation | undefined
  for (const row of data.observations) {
    if (matches(row)) {
      if (matchId !== undefined && matchId !== row.id)
        throw Error('同一截图已保存，请从原记录核对。')
      if (peer) throw Error('有多条相同截图记录，请在历史列表核对。')
      peer = row
    } else if (row.id === legacyId || prior(row))
      throw Error('同一截图已有修订，请从原记录核对。')
  }
  return peer
}
