import {
  attributeOcrDraftKeys,
  isAttributeOcrDraftKey,
  parseAttributeOcrProof,
} from './attributeOcrDraft'
import { parseObservationOcrDraft } from './observationOcrDraft'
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
  ...attributeOcrDraftKeys,
  'ocr.observation',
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
  'entry.rebirthId',
  'entry.panelSourceId',
  'entry.panelSourceAt',
  'entry.beforeSettlement',
  'entry.afterSettlement',
  'entry.afterPurchase',
  'entry.observedBalance',
  'entry.before.exp',
  'entry.before.attack',
  'entry.before.bonus',
  'entry.before.crit',
  'entry.before.other',
  'entry.after.exp',
  'entry.after.attack',
  'entry.after.bonus',
  'entry.after.crit',
  'entry.after.other',
  'entry.bonus',
  'entry.note',
] as const
const customForecastKeys = [
  'prediction.mode',
  'prediction.manualRate',
  'prediction.windowHours',
  'prediction.minSpanHours',
  'prediction.minPairMinutes',
  'prediction.staleHours',
  'prediction.highRiskHours',
  'prediction.highRiskLevelFactor',
] as const
const customFields = new Set<string>(customForecastKeys)
const keys = [
  ...forecastKeys,
  'measured.level',
  'measured.target',
  'measured.previous',
  'measured.minutes',
  'plan.common',
  'plan.individual',
  'plan.attack',
  'plan.crit',
  'plan.bonus',
  'plan.policy',
  'plan.exp',
  'plan.other',
  'plan.cost',
  'plan.payout',
  'plan.objective',
  'plan.horizonPreset',
  'plan.customDays',
  'plan.overhead',
  'plan.limited',
  'plan.windowStart',
  'plan.windowEnd',
  'plan.intervals',
  'plan.fallback',
  'rounds.schedule',
  'rounds.growth',
  'rounds.horizon',
  'rounds.wait',
  'rounds.duration',
  'rounds.pause',
  'rounds.rate',
  'prediction.kind',
  'prediction.level',
  'prediction.power',
  'prediction.unit',
  'prediction.hours',
  'prediction.at',
  'prediction.timeInput',
  ...customForecastKeys,
  ...entryKeys,
  'overview.settlementEvent',
  'overview.settlementAmount',
  'overview.settlementUnit',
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
  if (
    isAttributeOcrDraftKey(row.id) &&
    !parseAttributeOcrProof(row.id, row.value)
  )
    throw new Error('转生属性截图的草稿来源无效。')
  if (row.id === 'ocr.observation' && !parseObservationOcrDraft(row.value))
    throw new Error('战斗截图的草稿无效。')
  const choices: Partial<Record<WorkspaceKey, readonly string[]>> = {
    'plan.individual': ['0', '1'],
    'plan.cost': ['workbook', 'receipt'],
    'plan.policy': ['stats', 'priority'],
    'plan.payout': ['cube', 'paired', 'unknown'],
    'plan.objective': ['deadline', 'target'],
    'plan.horizonPreset': ['7', '30', '90', 'custom'],
    'plan.limited': ['0', '1'],
    'rounds.schedule': ['fixed', 'historical'],
    'rounds.growth': ['historical', 'manual', 'current_rate'],
    'prediction.kind': ['level', 'power', 'time'],
    // Model names are opaque scenario drafts. Validate them when the scenario is opened.
    'prediction.timeInput': ['hours', 'at'],
    'prediction.unit': [...powerUnits.keys()],
    experienceUnit: Object.keys(experienceExponents),
    'entry.kind': ['level', 'rebirth', 'realm', 'talent', 'upgrade', 'version'],
    'entry.autoTime': ['0', '1'],
    'entry.dayOnly': ['0', '1'],
    'overview.settlementUnit': [...powerUnits.keys()],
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

/** Recover individual scenario drafts without rewriting the source row or losing sibling goals. */
export function readWorkspaceRows(input: unknown): WorkspaceRow[] {
  if (!Array.isArray(input)) throw new Error('缺少有效的页面数据列表。')
  return input.map((row: unknown) => {
    if (
      row &&
      typeof row === 'object' &&
      'id' in row &&
      isWorkspaceKey(row.id) &&
      customFields.has(row.id)
    ) {
      const raw = 'value' in row ? row.value : undefined
      if (typeof raw === 'string') return { id: row.id, value: raw }
      let literal: string | undefined
      try {
        literal = typeof raw === 'object' ? JSON.stringify(raw) : String(raw)
      } catch {
        literal = '无法表示为文本'
      }
      return { id: row.id, value: `旧参数格式无效（${literal}）` }
    }
    validateWorkspaceRow(row)
    return row
  })
}

export function clearFields(keys: readonly WorkspaceKey[]): WorkspacePatch {
  return Object.fromEntries(keys.map((id) => [id, null]))
}
