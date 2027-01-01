import { readFields } from '../../app/drafts'
import { matchesShot } from '../../domain/actions/reading'
import {
  attributes,
  type Attribute,
  type Reading,
  type Journal,
  type Observation as Row,
} from '../../domain/model'
import { parseLevel } from '../../domain/power'
import { parseLocal } from '../../domain/time'
import {
  battle,
  battleKeys,
  incomeNumber,
  panelNumber,
  sameReading,
  unit,
  worksheetZone,
  type Inputs,
} from './form'
import { recoverDraft } from './prior'

function sameDraft(a: Inputs, b: Inputs) {
  return (
    Object.keys(a).length === Object.keys(b).length &&
    Object.entries(a).every(([k, v]) => v === b[k])
  )
}

// Compare validated strings without rounding either one to a JS number.
// An unfinished or malformed input is always an independent trial.
function sameIncome(f: Inputs, reading?: Reading) {
  if (!f.experiencePerMinute?.trim()) return !reading?.experiencePerMinute
  const selected = unit(f.experienceUnit)
  if (
    !selected ||
    (f.experienceUnit && f.experienceUnit !== selected) ||
    selected !== reading?.experienceUnit
  )
    return false
  try {
    return (
      !!reading.experiencePerMinute &&
      incomeNumber(f.experiencePerMinute, selected) ===
        incomeNumber(reading.experiencePerMinute, selected)
    )
  } catch {
    return false
  }
}

function sameAttribute(key: Attribute, input: string | undefined, original: string) {
  try {
    return panelNumber(key, input) === panelNumber(key, original)
  } catch {
    return false
  }
}

function matches(row: Row, f: Inputs) {
  const reading = row.calculator ?? row.calculatorReading
  const details = battle(f)
  return (
    sameReading(f, row) &&
    (f.screenshotText
      ? matchesShot(row, f.screenshotText)
      : !row.screenshotText && !row.battleScreenshotText) &&
    battleKeys.every((k) => details[k] === row[k]) &&
    sameIncome(f, reading)
  )
}

export function saveGuard(data: Journal, now: number, f: Inputs, row: Row, edit?: Row) {
  const key = edit ? 'calculatorEdit' : 'calculator'
  if (!sameDraft(recoverDraft(readFields(data, key)), f))
    throw Error('草稿已在其他页面改变，请核对后再保存。')
  if (row.time.timestamp > now) throw Error('请核对当前设备时间和观测时间。')
  if (edit) {
    delete data.drafts.calculatorEdit
    const personal = recoverDraft(readFields(data, 'calculator'))
    if (matches(edit, personal)) {
      const update: Inputs = { ...personal }
      for (const k of ['level', 'observedAt', 'experiencePerMinute', ...battleKeys]) {
        update[k] = f[k] ?? ''
      }
      const prior = edit.calculator ?? edit.calculatorReading
      if (unit(personal.experienceUnit) === unit(prior?.experienceUnit ?? ''))
        update.experienceUnit = f.experienceUnit ?? ''
      const originalStart = prior?.rebirthAt ?? ''
      if ((personal.rebirthAt ?? '') === originalStart)
        update.rebirthAt = (row.calculator ?? row.calculatorReading)?.rebirthAt ?? ''
      for (const key of attributes) {
        const name = 'current.' + key
        const i = attributes.indexOf(key)
        const original = edit.calculator?.current[i] ?? edit.observedPanel?.[key] ?? ''
        if (
          sameAttribute(key, personal[name], original) &&
          (personal['proof.' + key] ?? '') === (edit.attributeOcr?.[key]?.text ?? '')
        ) {
          for (const prefix of ['current.', 'proof.', 'proofValue.', 'ocr.'])
            update[prefix + key] = f[prefix + key] ?? ''
        }
      }
      data.drafts.calculator = JSON.stringify(update)
    }
  }
  if (row.level === '1' && !edit)
    data.drafts.calculator = JSON.stringify({ ...f, rebirthAt: f.observedAt })
}

export function evidenceKey(f: Inputs) {
  let start = f.rebirthAt
  try {
    if (parseLevel(f.level ?? '') === 1n) start = f.observedAt
  } catch {
    // A partially typed level is still part of the pending form key.
  }
  return JSON.stringify([
    f.level,
    f.observedAt,
    start,
    f.experiencePerMinute,
    f.experienceUnit,
    f.screenshotText,
    ...battleKeys.map((k) => f[k]),
    ...attributes.map((k) => [f['current.' + k], f['proof.' + k]]),
  ])
}
export function unsavedReading(rows: Row[], f: Inputs) {
  if (
    !f.level?.trim() &&
    !f.observedAt &&
    !f['ocr.observation'] &&
    !f.screenshotText &&
    !f.experiencePerMinute?.trim() &&
    !battleKeys.some((k) => f[k]?.trim())
  )
    return false
  try {
    const at = parseLocal(f.observedAt, worksheetZone).timestamp
    const level = String(parseLevel(f.level))
    const start = f.rebirthAt ? parseLocal(f.rebirthAt, worksheetZone).timestamp : undefined
    return !rows.some((row) => {
      if (row.time.timestamp !== at || row.level !== level || !matches(row, f)) return false
      const saved = (row.calculator ?? row.calculatorReading)?.rebirthAt
      return (
        start === undefined || (!!saved && parseLocal(saved, worksheetZone).timestamp === start)
      )
    })
  } catch {
    return true
  }
}
