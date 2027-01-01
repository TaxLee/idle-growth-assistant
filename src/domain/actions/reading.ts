import { attributes, type Observation, type Reading } from '../model'
import { parseLocal } from '../time'
import { workbookZone } from '../workbook'
import { matchesShot } from './screenshot'

export { matchesShot, sameShot } from './screenshot'

// Saving level one copies the observation time into the worksheet. A
// correction elsewhere may leave that old worksheet intact as evidence.
// Follow only the uninterrupted chain of versions carrying this start.
export function implicitReset(row: Observation) {
  const stamp = (row.calculator ?? row.calculatorReading)?.rebirthAt
  if (!stamp) return false
  const at = parseLocal(stamp, workbookZone).timestamp
  if (
    row.calculator?.level === '1' &&
    parseLocal(row.calculator.observedAt, workbookZone).timestamp === at
  )
    return true
  if (row.level === '1' && row.time.timestamp === at) return true
  const changes = row.revisions ?? []
  for (let i = changes.length - 1; i >= 0; i--) {
    const prior = changes[i].row
    if (
      !('level' in prior) ||
      (prior.calculator ?? prior.calculatorReading)?.rebirthAt !== stamp
    )
      break
    if (prior.level === '1' && prior.time.timestamp === at) return true
  }
  return false
}

export function mergeReading(peer: Observation, fresh: Observation) {
  if (peer.playerId && fresh.playerId && peer.playerId !== fresh.playerId)
    throw Error(
      '玩家 ID ' + peer.playerId + ' 与 ' + fresh.playerId + ' 不同，不能对应这条记录。',
    )
  const row = { ...peer }
  for (const key of [
    'playerId',
    'playerName',
    'stageFloor',
    'observedRealm',
    'experienceCorrectionPercent',
    'note',
    'observedBalanceRaw',
  ] as const) {
    if (row[key] === undefined && fresh[key] !== undefined) row[key] = fresh[key]
  }
  const proof = fresh.screenshotText ?? fresh.battleScreenshotText
  if (proof && !matchesShot(peer, proof)) row.battleScreenshotText = proof
  if (peer.confirmedFinalLevel === undefined && fresh.confirmedFinalLevel !== undefined)
    row.confirmedFinalLevel = fresh.confirmedFinalLevel
  const incoming = fresh.calculator
  const known = peer.calculatorReading
  const incomingReading: Reading | undefined = incoming
    ? {
        experiencePerMinute: incoming.experiencePerMinute,
        experienceUnit: incoming.experienceUnit,
        rebirthAt: incoming.rebirthAt,
      }
    : fresh.calculatorReading
  const keys = ['experiencePerMinute', 'experienceUnit', 'rebirthAt'] as const
  if (!peer.calculator && incomingReading) {
    if (
      incoming &&
      keys.every((key) => known?.[key] === undefined || known[key] === incoming[key]) &&
      attributes.every(
        (key, i) =>
          peer.observedPanel?.[key] === undefined ||
          peer.observedPanel[key] === BigInt(incoming.current[i]).toString(),
      )
    ) {
      row.calculator = incoming
      delete row.calculatorReading
    } else row.calculatorReading = { ...incomingReading, ...known }
  }
  // A matching screenshot is additional evidence only for fields that still
  // show that value. Preserve a player's previous manual corrections.
  for (const [i, key] of attributes.entries()) {
    const oldValue = peer.observedPanel?.[key] ?? peer.calculator?.current[i]
    const nextValue = fresh.observedPanel?.[key] ?? incoming?.current[i]
    if (
      oldValue === undefined &&
      nextValue !== undefined &&
      (!row.calculator || fresh.observedPanel?.[key] !== undefined)
    )
      row.observedPanel = { ...row.observedPanel, [key]: BigInt(nextValue).toString() }
    const value = oldValue ?? nextValue
    const evidence = fresh.attributeOcr?.[key]
    if (value !== undefined && evidence && BigInt(value).toString() === evidence.value)
      row.attributeOcr = { ...row.attributeOcr, [key]: evidence }
  }
  return row
}

export function hasReading(row: Observation) {
  return Object.entries(row).some(
    ([key, value]) =>
      value !== undefined &&
      !['id', 'sequence', 'source', 'time', 'level', 'confirmedFinalLevel'].includes(key),
  )
}
