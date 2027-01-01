import { attributes, type Journal } from './model'

type Ids = ReadonlyMap<string, string>
type Drafts = Journal['drafts']

const calculator = new Set([
  'level',
  'experiencePerMinute',
  'experienceUnit',
  'rebirthAt',
  'observedAt',
  'levelOverride',
  'ocr.observation',
  ...attributes.flatMap((k) => ['current.' + k, 'target.' + k, 'ocr.' + k]),
])
const curves = new Set([
  'scope',
  'aligned',
  'hourly',
  'compareRounds',
  'compareHour',
  'compareBase',
])

// The same projection governs fallback reads and local priority when a
// legacy workspace meets a native draft. A cleared form still owns its group.
export function legacyField(id: string): [string, string] {
  if (calculator.has(id)) return ['calculator', id]
  const split = id.indexOf('.')
  const key = id.slice(0, split)
  const name = id.slice(split + 1)
  if (key === 'prediction') return ['forecast', name === 'level' ? 'goal' : name]
  if (key === 'rounds') return ['plan', id]
  if (key === 'entry') return ['record', name]
  if (key === 'overview' && curves.has(name)) return ['curves', name]
  return [key, name]
}

function optionalJson(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    // Older or incomplete drafts can be opaque. Keep the original bytes.
    return undefined
  }
}

function mapList(raw: string, map: (value: string, index: number) => string) {
  const list = optionalJson(raw)
  if (!Array.isArray(list)) return raw
  let changed = false
  const next = list.map((value, index) => {
    const result = typeof value === 'string' ? map(value, index) : value
    if (result !== value) changed = true
    return result
  })
  return changed ? JSON.stringify(next) : raw
}

const recordRefs = new Set([
  'existing',
  'id',
  'reset',
  'position',
  'rebirthId',
  'panelSourceId',
])
const ledgerRefs = new Set(['id', 'rebirthId', 'measurementId', 'startId'])
function reference(key: string, field: string, value: string, ids: Ids) {
  const resolve = (id: string) => ids.get(id) ?? id
  const cycle = (id: string) => (id.startsWith('cycle:') ? 'cycle:' + resolve(id.slice(6)) : id)
  if (key === 'curves' || key === 'overview') {
    if (field === 'compareBase') return cycle(value)
    if (field === 'compareRounds') return mapList(value, cycle)
    if (field === 'settlementEvent') return resolve(value)
  }
  if (key === 'filter' && field === 'cycle') return cycle(value)
  if (key === 'record' || key.startsWith('record-')) {
    if (recordRefs.has(field)) return resolve(value)
    if (field === 'order' && value.startsWith('before:'))
      return 'before:' + resolve(value.slice(7))
  }
  if (key.startsWith('ledger.') && ledgerRefs.has(field)) return resolve(value)
  if (key === 'calculatorEdit') {
    if (field === 'editId') return resolve(value)
    if (field === 'editVersion')
      return mapList(value, (item, i) => (i === 0 ? resolve(item) : item))
  }
  return value
}

export function workspaceValue(id: string, value: string, ids: Ids) {
  if (id === 'entry.revision') return String(Number.MAX_SAFE_INTEGER)
  if (!ids.size) return value
  const [key, field] = legacyField(id)
  return reference(key, field, value, ids)
}

function remapKey(key: string, ids: Ids) {
  const prefix =
    /^(?:record-(?:edit|repair):|settlement\.|ledger\.(?:rebirth|upgrade)\.(?:edit|new)\.)/.exec(
      key,
    )?.[0]
  if (!prefix) return key
  const id = key.slice(prefix.length)
  if (prefix.endsWith('.new.'))
    return prefix + mapList(id, (item, i) => (i === 0 ? (ids.get(item) ?? item) : item))
  return prefix + (ids.get(id) ?? id)
}

function form(raw: string): Record<string, unknown> | undefined {
  const value = optionalJson(raw)
  if (value && typeof value === 'object' && !Array.isArray(value))
    return value as Record<string, unknown>
}

function remapFields(key: string, raw: string, ids: Ids) {
  if (
    !['curves', 'overview', 'filter', 'calculatorEdit', 'record'].includes(key) &&
    !key.startsWith('record-') &&
    !key.startsWith('ledger.')
  )
    return raw
  const fields = form(raw)
  if (!fields) return raw
  let changed = false
  for (const [name, value] of Object.entries(fields)) {
    if (typeof value !== 'string') continue
    const mapped = reference(key, name, value, ids)
    if (mapped !== value) {
      fields[name] = mapped
      changed = true
    }
  }
  return changed ? JSON.stringify(fields) : raw
}

export function remapDrafts(drafts: Drafts, ids: Ids) {
  if (!ids.size) return drafts
  const result = new Map<string, string>()
  for (const [original, raw] of Object.entries(drafts)) {
    const key = remapKey(original, ids)
    const value = remapFields(key, raw, ids)
    if (result.has(key) && result.get(key) !== value)
      throw Error('备份中有不同的草稿指向同一条记录，请在空档恢复。')
    result.set(key, value)
  }
  return Object.fromEntries(result)
}

function revisionField(key: string) {
  if (key === 'record' || /^record-(?:edit|repair):/.test(key)) return 'recordRevision'
  if (/^ledger\.(?:rebirth|upgrade)\.(?:edit|new)\./.test(key)) return 'revision'
}

// Editing a v14 repair keeps it under the ordinary record key. Mirror the
// editor's binding rules after entry.position has been converted to order.
function boundRecord({ reset, kind, position, order }: Record<string, unknown>) {
  if (typeof reset === 'string' && reset) return true
  return (
    kind === 'level' &&
    ((typeof position === 'string' &&
      position !== '' &&
      !['last', 'keep'].includes(position)) ||
      (typeof order === 'string' && order.startsWith('before:')))
  )
}

// A v15 file has no native source snapshot revision. Even a matching number
// can be a stale edit from a different slot. Preserve the number for review,
// without ever letting this or a future local revision silently re-arm it.
export function restoredDraft(key: string, raw: string, unchangedAt?: number) {
  const field = revisionField(key)
  if (!field) return raw
  const fields = form(raw)
  if (!fields || !Object.values(fields).some((v) => typeof v === 'string')) return raw
  if (key === 'record' && !boundRecord(fields)) return raw
  const saved = fields[field]
  if (typeof saved === 'string' && saved.startsWith('review:')) return raw
  // A local draft retained by a merge already has a safe guard if its
  // version is behind the next commit. A future or missing guard is unsafe.
  if (unchangedAt !== undefined && typeof saved === 'string' && Number(saved) <= unchangedAt)
    return raw
  fields[field] =
    'review:' + (typeof saved === 'string' ? saved : (JSON.stringify(saved) ?? ''))
  return JSON.stringify(fields)
}

export function restoreDrafts(drafts: Drafts, current: Drafts, revision: number) {
  return Object.fromEntries(
    Object.entries(drafts).map(([key, raw]) => [
      key,
      restoredDraft(
        key,
        raw,
        Object.hasOwn(current, key) && current[key] === raw ? revision : undefined,
      ),
    ]),
  )
}
