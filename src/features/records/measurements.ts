import { attributes, type Observation, type Panel } from '../../domain/model'
import { parseLevel, parsePower } from '../../domain/power'
import { parseLocal } from '../../domain/time'
import { fields as names, workbookZone } from '../../domain/workbook'
import type { FormFields } from './form'

export function worksheetMismatch(row: Observation, start?: number) {
  const saved = row.calculator
  if (!saved) return ''
  const changed = []
  if (parseLevel(saved.level) !== BigInt(row.level)) changed.push('等级')
  if (parseLocal(saved.observedAt, workbookZone).timestamp !== row.time.timestamp)
    changed.push('观测时间')
  if (parseLocal(saved.rebirthAt, workbookZone).timestamp !== start) changed.push('转生起点')
  return changed.length ? changed.join('、') + '与快照不一致' : ''
}

export function panelFields(row: Observation) {
  const values: FormFields = {}
  for (const key of attributes) {
    const value = row.observedPanel?.[key]
    if (value !== undefined) values['panel.' + key] = value
  }
  if (row.observedBalanceRaw !== undefined) values.balance = row.observedBalanceRaw
  return values
}

export function hasPanel(values: FormFields) {
  return (
    values.balance !== undefined ||
    attributes.some((key) => values['panel.' + key] !== undefined)
  )
}

// Direct readings are distinct from a calculator snapshot and from a purchase.
// Keep matching evidence only; previous versions still carry the old screenshot.
export function setPanel(row: Observation, values: FormFields) {
  if (!hasPanel(values)) return
  const panel: Panel = {}
  const evidence = { ...row.attributeOcr }
  for (const [index, key] of attributes.entries()) {
    const input = values['panel.' + key]?.trim()
    if (input) {
      if (!/^[0-9０-９,，]+$/.test(input)) throw Error(names[key] + '原值须为非负整数。')
      panel[key] = parsePower(input, '').toString()
    }
    const visible = panel[key] ?? row.calculator?.current[index]
    if (!visible || BigInt(visible).toString() !== evidence[key]?.value) delete evidence[key]
  }
  if (Object.keys(panel).length) row.observedPanel = panel
  else delete row.observedPanel
  if (Object.keys(evidence).length) row.attributeOcr = evidence
  else delete row.attributeOcr
  if (values.balance?.trim())
    row.observedBalanceRaw = parsePower(values.balance, values.balanceUnit ?? '').toString()
  else delete row.observedBalanceRaw
}
