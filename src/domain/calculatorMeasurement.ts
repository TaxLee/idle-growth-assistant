import { panelFields, type HistoryRecord, type Observation } from './history'
import { parseInstant } from './historyTime'

export const workbookZone = 'Etc/GMT-8'

export const attributeOcrFields = ['attack', 'bonus', 'crit'] as const
export type AttributeOcrEvidence = Partial<
  Record<(typeof attributeOcrFields)[number], { value: string; text: string }>
>

/** Keep the OCR source only for the attribute value it actually supplied. */
export function withAttributeOcr(
  row: Observation,
  evidence: AttributeOcrEvidence | undefined,
): Observation {
  if (!evidence && !row.attributeOcr) return row
  const result = { ...row }
  const matches: AttributeOcrEvidence = {}
  for (const field of attributeOcrFields) {
    const identified = evidence?.[field]
    const saved =
      row.observedPanel?.[field] ??
      row.calculator?.current[panelFields.indexOf(field)]
    if (
      identified &&
      saved !== undefined &&
      /^\d+$/.test(saved) &&
      BigInt(saved).toString() === identified.value
    )
      matches[field] = identified
  }
  if (Object.keys(matches).length) result.attributeOcr = matches
  else delete result.attributeOcr
  return result
}

export function hasCalculatorReading(row: HistoryRecord) {
  return 'level' in row && !!(row.calculator || row.calculatorReading)
}

export function workbookInstant(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(value))
    throw Error('请填写有效的北京时间。')
  return parseInstant(value, workbookZone)
}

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
