import type { AttributeOcrEvidence } from '../domain/calculatorMeasurement'
import {
  attributeLabel,
  readAttributeValues,
  type AttributeField,
  type AttributeRow,
} from '../import/attributeScreenshot'
import type { WorkspaceData, WorkspacePatch } from './workspace'

export const attributeOcrDraftKeys = [
  'ocr.attack',
  'ocr.bonus',
  'ocr.crit',
] as const
type DraftKey = (typeof attributeOcrDraftKeys)[number]
const fieldByKey: Record<DraftKey, AttributeField> = {
  'ocr.attack': 'attack',
  'ocr.bonus': 'bonus',
  'ocr.crit': 'crit',
}

export function isAttributeOcrDraftKey(key: string): key is DraftKey {
  return Object.hasOwn(fieldByKey, key)
}

// A draft stores only the contributing lines. Re-derive its numeric value and
// branch from those lines when reading a backup or saving a historical fact.
export function parseAttributeOcrProof(key: DraftKey, serialized: string) {
  if (serialized.length > 2048) return
  let rows: unknown
  try {
    rows = JSON.parse(serialized)
  } catch {
    return
  }
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 3) return
  for (const row of rows) {
    if (
      !Array.isArray(row) ||
      row.length !== 3 ||
      typeof row[0] !== 'string' ||
      attributeLabel(row[0]) !== row[0] ||
      typeof row[1] !== 'string' ||
      row[1].length > 64 ||
      typeof row[2] !== 'string' ||
      !row[2].trim() ||
      row[2].length > 255 ||
      /\p{C}/u.test(row[2])
    )
      return
  }
  const field = fieldByKey[key]
  const result = readAttributeValues(rows as AttributeRow[])
  const value = result.values[field]
  const sources = result.sources[field]
  if (value === undefined || sources?.length !== rows.length) return
  const readout = sources
    .map(([label, amount, file]) => file + ' · ' + label + ' ' + amount + '%')
    .join('；')
  const method =
    field === 'bonus'
      ? (result.branch ? '取' + result.branch + '加成' : '两项加成相同') +
        ' ÷ 1.25'
      : field === 'crit'
        ? '取' + result.branch + '暴击伤害'
        : '取攻击力'
  return { value, text: readout + '。' + method + '，原值 ' + value }
}

export function readAttributeOcrEvidence(
  values: WorkspaceData,
): AttributeOcrEvidence {
  const evidence: AttributeOcrEvidence = {}
  for (const key of attributeOcrDraftKeys) {
    const field = fieldByKey[key]
    const serialized = values[key]
    if (!serialized) continue
    const proof = parseAttributeOcrProof(key, serialized)
    if (proof && proof.value === values[`current.${field}`])
      evidence[field] = proof
  }
  return evidence
}

export function clearEditedAttributeSources(
  fields: WorkspacePatch,
): WorkspacePatch {
  const patch = { ...fields }
  for (const key of attributeOcrDraftKeys) {
    if (
      !Object.hasOwn(patch, key) &&
      Object.hasOwn(patch, `current.${fieldByKey[key]}`)
    )
      patch[key] = null
  }
  return patch
}
