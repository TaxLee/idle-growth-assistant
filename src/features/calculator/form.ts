import { experienceOverride } from '../../app/goals'
import { implicitReset } from '../../domain/actions/reading'
import {
  attributes,
  type Attribute,
  type Battle,
  type Evidence,
  type ExperienceUnit,
  type Instant,
  type Observation,
  type Panel,
  type Reading,
  type Scenario,
} from '../../domain/model'
import { parseLevel } from '../../domain/power'
import { formatLocal, parseLocal } from '../../domain/time'
import {
  experienceRate,
  fields as attributeNames,
  units,
  workbookZone,
} from '../../domain/workbook'

// The published worksheet uses a fixed UTC+08:00 clock, independent of
// the configurable history display zone and historical daylight saving.
export const worksheetZone = workbookZone
export type Inputs = Record<string, string>
export type Editor = { fields: Inputs; patch: (values: Inputs) => void }
export const battleKeys = [
  'playerName',
  'playerId',
  'stageFloor',
  'observedRealm',
  'experienceCorrectionPercent',
] as const
const normalise = (s: string) =>
  s.trim().replace(/[０-９，．]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))

export function unit(value?: string): ExperienceUnit | undefined {
  return value ? units.find((item) => item === value) : 'CC'
}
type DraftScenario = Omit<Scenario, 'experienceUnit'> & { experienceUnit?: ExperienceUnit }

export function readScenario(f: Inputs): DraftScenario {
  const exp = experienceOverride(f)
  return {
    level: f.level ?? '',
    experiencePerMinute: f.experiencePerMinute ?? '',
    experienceUnit: unit(f.experienceUnit),
    rebirthAt: f.rebirthAt ?? '',
    observedAt: f.observedAt ?? '',
    ...(f.levelOverride?.trim() && { levelOverride: f.levelOverride }),
    ...(exp !== undefined && { experienceOverride: exp }),
    current: attributes.map((k) => f['current.' + k] ?? ''),
    targets: attributes.slice(1).map((k) => f['target.' + k] ?? ''),
  }
}
export function fromScenario(s: Scenario): Inputs {
  const f: Inputs = {
    level: s.level,
    observedAt: s.observedAt,
    experiencePerMinute: s.experiencePerMinute,
    experienceUnit: s.experienceUnit,
    rebirthAt: s.rebirthAt,
    levelOverride: s.levelOverride ?? '',
  }
  attributes.forEach((k, i) => {
    f['current.' + k] = s.current[i] ?? ''
    if (i) f['target.' + k] = s.targets[i - 1] ?? ''
  })
  if (s.experienceOverride !== undefined) Object.assign(f, setExperience(s.experienceOverride))
  return f
}
export function setExperience(value?: string): Inputs {
  return {
    experienceOverride: value ?? '',
    'target.exp': value ?? '',
    'manual.exp': value === undefined ? '' : '1',
  }
}
export function battle(f: Inputs): Battle {
  const out: Battle = {}
  for (const k of battleKeys) {
    const value = f[k]?.trim()
    if (value)
      out[k] = k === 'experienceCorrectionPercent' ? value.replace(/[%％]$/, '').trim() : value
  }
  return out
}
export function panelValues(f: Inputs): Panel {
  const out: Panel = {}
  for (const k of attributes) if (f['current.' + k]) out[k] = f['current.' + k]
  return out
}
export function reading(f: Inputs): Reading {
  return {
    experienceUnit: unit(f.experienceUnit),
    experiencePerMinute: f.experiencePerMinute ?? '',
    rebirthAt: f.rebirthAt ?? '',
  }
}

export function onCurrentChange(k: Attribute, value: string): Inputs {
  return {
    ['current.' + k]: value,
    ['ocr.' + k]: '',
    ['proof.' + k]: '',
    ['proofValue.' + k]: '',
  }
}
interface CaptureValues {
  text: string
  level?: string
  time?: Instant
  reading?: Reading
  battle?: Battle
  panel?: Panel
  evidence?: Evidence
}
export function capturePatch(kind: 'battle' | 'attributes', result: CaptureValues): Inputs {
  const patch: Inputs = {}
  if (kind === 'attributes') {
    for (const k of attributes) {
      const value = result.panel?.[k]
      if (value === undefined) continue
      Object.assign(patch, onCurrentChange(k, value))
      const proof = result.evidence?.[k]
      if (proof?.value === value) {
        patch['proof.' + k] = proof.text
        patch['proofValue.' + k] = proof.value
      }
    }
    return patch
  }
  patch.screenshotText = result.text
  patch['ocr.observation'] = ''
  if (result.level !== undefined) patch.level = result.level
  if (result.time)
    patch.observedAt = formatLocal(result.time.timestamp, worksheetZone, result.time.precision)
  patch.captureTime = patch.observedAt ?? ''
  if (result.reading !== undefined) {
    patch.experiencePerMinute = result.reading.experiencePerMinute ?? ''
    patch.experienceUnit = result.reading.experienceUnit ?? 'CC'
  }
  for (const k of battleKeys) {
    const value = result.battle?.[k]
    if (value !== undefined) patch[k] = value
  }
  return patch
}
export function nextReading(now: number): Inputs {
  const patch: Inputs = {
    level: '',
    observedAt: formatLocal(now, worksheetZone),
    experiencePerMinute: '',
    screenshotText: '',
    captureTime: '',
    'ocr.observation': '',
  }
  for (const k of battleKeys) patch[k] = ''
  return patch
}

export function panelNumber(key: Attribute, value = '') {
  const raw = normalise(value)
  if (!raw) return ''
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(raw))
    throw Error(attributeNames[key] + '原值请填写非负整数。')
  return String(BigInt(raw.replaceAll(',', '')))
}

export function incomeNumber(value: string, selected: ExperienceUnit) {
  experienceRate(value, selected)
  return normalise(value).replaceAll(',', '')
}

function currentPanel(f: Inputs): Panel {
  const panel: Panel = {}
  for (const key of attributes) {
    const value = panelNumber(key, f['current.' + key])
    if (value) panel[key] = value
  }
  return panel
}
function attachReadings(row: Observation, f: Inputs) {
  const s = readScenario(f)
  const panel = currentPanel(f)
  const proof: Evidence = {}
  for (const k of attributes) {
    const text = f['proof.' + k],
      value = f['proofValue.' + k]
    if (text?.trim() && value === panel[k]) proof[k] = { text, value }
  }
  const r: Reading = {}
  if (s.experiencePerMinute.trim()) {
    if (!s.experienceUnit) throw Error('请重新选择经验单位。')
    r.experienceUnit = s.experienceUnit
    r.experiencePerMinute = incomeNumber(s.experiencePerMinute, s.experienceUnit)
  }
  if (row.level === '1') r.rebirthAt = s.observedAt
  else if (s.rebirthAt) {
    if (parseLocal(s.rebirthAt, worksheetZone).timestamp > row.time.timestamp)
      throw Error('转生时间不能晚于观测时间。')
    r.rebirthAt = s.rebirthAt
  }
  if (Object.keys(proof).length) row.attributeOcr = proof
  if (
    r.rebirthAt &&
    r.experiencePerMinute &&
    r.experienceUnit &&
    Object.keys(panel).length === attributes.length
  ) {
    row.calculator = {
      ...s,
      level: row.level,
      experiencePerMinute: r.experiencePerMinute,
      experienceUnit: r.experienceUnit,
      rebirthAt: r.rebirthAt,
      current: attributes.map((k) => panel[k] ?? ''),
    }
  } else {
    row.calculatorReading = r
    if (Object.keys(panel).length) row.observedPanel = panel
  }
}
export function makeObservation(f: Inputs, id: string): Observation {
  if (!f.observedAt) throw Error('请填写观测时间。')
  const row: Observation = {
    id,
    level: String(parseLevel(f.level ?? '')),
    time: parseLocal(f.observedAt, worksheetZone),
    source: 'manual',
    sequence: 0,
    ...battle(f),
  }
  if (f.screenshotText?.trim()) {
    row.source = 'screenshot'
    row.screenshotText = f.screenshotText
  }
  attachReadings(row, f)
  return row
}

export function fromObservation(row: Observation): Inputs {
  const f: Inputs = row.calculator ? fromScenario(row.calculator) : { ...row.calculatorReading }
  f.level = row.level
  if (row.level !== '1' && implicitReset(row)) delete f.rebirthAt
  f.observedAt = formatLocal(row.time.timestamp, worksheetZone, row.time.precision)
  for (const k of battleKeys) f[k] = row[k] ?? ''
  for (const k of attributes) {
    const value = row.observedPanel?.[k]
    // A manual reading in Records is independent of a complete worksheet.
    // Never replace the worksheet's input with that other source on edit.
    if (!row.calculator && value !== undefined) f['current.' + k] = value
    const proof = row.attributeOcr?.[k]
    if (proof && proof.value === panelNumber(k, f['current.' + k])) {
      f['proof.' + k] = proof.text
      f['proofValue.' + k] = proof.value
    }
  }
  f.screenshotText = row.screenshotText ?? row.battleScreenshotText ?? ''
  f.captureTime = f.screenshotText ? f.observedAt : ''
  return f
}

// Preserve provenance, sequence, balance and historical versions. A changed
// timestamp is entered in Beijing time. An unchanged one keeps the original zone.
export function correction(old: Observation, f: Inputs): Observation {
  const result = { ...old }
  for (const k of battleKeys) delete result[k]
  delete result.calculator
  delete result.calculatorReading
  delete result.attributeOcr
  delete result.observedPanel
  // Saving a level-one point writes its own timestamp into the worksheet.
  // If that point was a mistake, its derived date is not an explicit reset.
  const start = (old.calculator ?? old.calculatorReading)?.rebirthAt
  const implicit = start && start === f.rebirthAt && implicitReset(old)
  const entered = makeObservation(implicit ? { ...f, rebirthAt: '' } : f, old.id)
  result.level = entered.level
  result.time = entered.time.timestamp === old.time.timestamp ? old.time : entered.time
  if (result.level !== '1') delete result.confirmedFinalLevel
  Object.assign(result, battle(f))
  if (entered.observedPanel) result.observedPanel = entered.observedPanel
  if (entered.attributeOcr) result.attributeOcr = entered.attributeOcr
  if (entered.calculator) result.calculator = entered.calculator
  if (entered.calculatorReading) result.calculatorReading = entered.calculatorReading
  if (old.calculator && old.observedPanel) {
    // A partial worksheet and a direct panel share the only partial-reading
    // field. Do not silently discard either side of an unresolved conflict.
    for (const key of attributes) {
      const value = old.observedPanel[key]
      if (value === undefined) continue
      const proposed = entered.observedPanel?.[key]
      if (proposed !== undefined && value !== proposed)
        throw Error(
          attributeNames[key] + '与记录页的独立面板不一致，请先核对，或保留完整算表。',
        )
      const proof = old.attributeOcr?.[key]
      if (proof) result.attributeOcr = { ...result.attributeOcr, [key]: proof }
    }
    result.observedPanel = { ...entered.observedPanel, ...old.observedPanel }
  }
  return result
}

export function sameReading(f: Inputs, old: Observation) {
  try {
    return (
      !!f.level &&
      !!f.observedAt &&
      String(parseLevel(f.level)) === old.level &&
      parseLocal(f.observedAt, worksheetZone).timestamp === old.time.timestamp
    )
  } catch {
    return false
  }
}

// The inline hint lets the player check a short interval before pressing Save.
// The domain also checks both neighbours again in the transaction.
export function shortGap(
  rows: readonly Observation[],
  f: Inputs,
  except?: string,
): number | undefined {
  if (!f.observedAt || !f.level || f.screenshotText?.trim()) return
  try {
    const at = parseLocal(f.observedAt, worksheetZone).timestamp,
      level = parseLevel(f.level)
    if (level === 1n) return
    let left: Observation | undefined, right: Observation | undefined
    for (const row of rows) {
      if (row.id === except) continue
      const stamp = row.time.timestamp
      if (stamp <= at && (!left || left.time.timestamp <= stamp)) left = row
      if (stamp > at && (!right || right.time.timestamp > stamp)) right = row
    }
    const earlier = left && BigInt(left.level) < level ? at - left.time.timestamp : Infinity
    const later = right && BigInt(right.level) > level ? right.time.timestamp - at : Infinity
    const ms = Math.min(earlier || Infinity, later)
    return ms < 600_000 ? ms / 1000 : undefined
  } catch {
    return
  }
}
