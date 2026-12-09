import { skinPreferences } from '../appearance/skinCatalog'
import { experienceExponents } from '../domain/workbookScenario'
import { powerUnits } from '../domain/power'
import { validateTimeZone } from '../domain/historyTime'

// Each editable field has its own key so independent edits in different tabs merge.
export const currentKeys = [
  'current.exp',
  'current.attack',
  'current.bonus',
  'current.crit',
  'current.other',
] as const
export const targetKeys = [
  'target.exp',
  'target.attack',
  'target.bonus',
  'target.crit',
  'target.other',
] as const
export const forecastKeys = [
  'level',
  'experiencePerMinute',
  'experienceUnit',
  'rebirthAt',
  'observedAt',
  'levelOverride',
  ...currentKeys,
  ...targetKeys,
] as const
export const entryKeys = [
  'entry.kind',
  'entry.route',
  'entry.id',
  'entry.existing',
  'entry.reset',
  'entry.revision',
  'entry.zone',
  'entry.zoneOverride',
  'entry.autoTime',
  'entry.position',
  'entry.instant',
  'entry.day',
  'entry.dayOnly',
  'entry.offset',
  'entry.level',
  'entry.name',
  'entry.finalLevel',
  'entry.amount',
  'entry.bonus',
  'entry.note',
] as const
const keys = [
  ...forecastKeys,
  'measured.level',
  'measured.target',
  'measured.previous',
  'measured.minutes',
  'prediction.kind',
  'prediction.mode',
  'prediction.level',
  'prediction.power',
  'prediction.unit',
  'prediction.hours',
  'prediction.at',
  'prediction.timeInput',
  'prediction.manualRate',
  'prediction.windowHours',
  'prediction.minSpanHours',
  'prediction.minPairMinutes',
  'prediction.staleHours',
  'prediction.highRiskHours',
  'prediction.highRiskLevelFactor',
  ...entryKeys,
  'overview.scope',
  'overview.tutorial',
  'overview.hourly',
  'filter.kind',
  'filter.day',
  'filter.cycle',
  'import.raw',
  'import.fileName',
  'import.format',
  'import.zone',
  'import.realm',
  'guides.query',
  'guides.category',
  'settings.mode',
  'settings.skin',
] as const
export type WorkspaceKey = (typeof keys)[number]
export type WorkspaceData = Partial<Record<WorkspaceKey, string>>
export type WorkspacePatch = Partial<Record<WorkspaceKey, string | null>>
export interface WorkspaceRow {
  id: WorkspaceKey
  value: string
}

export function isWorkspaceKey(id: unknown): id is WorkspaceKey {
  return keys.includes(id as WorkspaceKey)
}

const scenarioFields = new Set<WorkspaceKey>(forecastKeys)
export function workspaceGroup(id: WorkspaceKey) {
  if (scenarioFields.has(id)) return 'forecast'
  return id.split('.')[0]
}

export function validateWorkspaceRow(
  row: unknown,
): asserts row is WorkspaceRow {
  if (
    !row ||
    typeof row !== 'object' ||
    !('id' in row) ||
    !('value' in row) ||
    Object.keys(row).length !== 2 ||
    !isWorkspaceKey(row.id) ||
    typeof row.value !== 'string'
  )
    throw new Error('页面数据含有无效字段。')
  const choices: Partial<Record<WorkspaceKey, readonly string[]>> = {
    'prediction.kind': ['level', 'power', 'time'],
    'prediction.mode': ['AUTO', 'RECENT', 'SEGMENT_AVG', 'MANUAL_SCENARIO'],
    'prediction.timeInput': ['hours', 'at'],
    'prediction.unit': [...powerUnits.keys()],
    experienceUnit: Object.keys(experienceExponents),
    'entry.kind': ['level', 'rebirth', 'realm', 'talent', 'upgrade', 'version'],
    'entry.autoTime': ['0', '1'],
    'entry.dayOnly': ['0', '1'],
    'overview.hourly': ['0', '1'],
    'overview.tutorial': ['done'],
    'overview.scope': ['current', 'all'],
    'import.format': ['csv', 'txt'],
    'import.realm': ['0', '1'],
    'settings.skin': skinPreferences,
    'settings.mode': ['empty', 'merge'],
  }
  if (row.id === 'entry.zone' || (row.id === 'entry.zoneOverride' && row.value))
    validateTimeZone(row.value)
  if (
    row.id === 'entry.revision' &&
    (!/^\d+$/.test(row.value) || !Number.isSafeInteger(Number(row.value)))
  )
    throw new Error('录入草稿版本无效。')
  const allowed = choices[row.id]
  if (allowed && !allowed.includes(row.value)) throw new Error('页面选项无效。')
}

export function clearFields(keys: readonly WorkspaceKey[]): WorkspacePatch {
  return Object.fromEntries(keys.map((id) => [id, null]))
}
