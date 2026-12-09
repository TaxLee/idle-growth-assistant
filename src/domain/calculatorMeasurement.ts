import type { Observation } from './history'
import { parseInstant } from './historyTime'

export const workbookZone = 'Etc/GMT-8'

export function measurementMismatch(
  row: Observation,
  start: number | undefined,
) {
  const input = row.calculator
  if (!input) return '没有计算器实测'
  const reasons = []
  if (BigInt(input.level) !== BigInt(row.level)) reasons.push('等级')
  if (
    parseInstant(input.observedAt, workbookZone).timestamp !==
    row.time.timestamp
  )
    reasons.push('观测时间')
  if (parseInstant(input.rebirthAt, workbookZone).timestamp !== start)
    reasons.push('转生起点')
  return reasons.length ? reasons.join('、') + '与快照不一致' : ''
}
