import { parseInstant, wallTime } from '../../domain/historyTime'
import { parseGamePower } from '../../domain/power'
import {
  defaultForecastSettings,
  projectForecast,
  type ForecastMode,
  type ForecastResult,
  type ForecastSettings,
  type ModelId,
  type RateEstimate,
} from '../../forecast/predict'
import type { WorkspaceData } from '../../storage/workspace'

export const modelNames: Record<ModelId, string> = {
  recent_theil_sen_v1: '按近期增长趋势',
  segment_average_v1: '本段平均速度',
  historical_same_context_v1: '参考相同环境下的往期记录',
  manual_scenario_v1: '按自填速度估算',
}
export const settingLabels: Record<keyof ForecastSettings, string> = {
  windowHours: '使用最近多少小时的记录',
  minSpanHours: '首末两条记录至少相隔几小时',
  minPairMinutes: '忽略间隔不超过几分钟的记录对',
  staleHours: '多久没记等级就提醒（小时）',
  highRiskHours: '预测超过多少小时提醒',
  highRiskLevelFactor: '目标超过已记录最高等级多少倍时提醒',
}
function decimal(text: string) {
  return /^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text.trim())
    ? Number(text)
    : NaN
}
export function forecastOptions(values: WorkspaceData) {
  const settings = { ...defaultForecastSettings }
  for (const name of Object.keys(settings) as (keyof ForecastSettings)[]) {
    const field = values[`prediction.${name}`]
    if (field !== undefined) settings[name] = decimal(field)
  }
  return {
    ...settings,
    mode: (values['prediction.mode'] ?? 'AUTO') as ForecastMode,
    manualRateAaPerDay: decimal(values['prediction.manualRate'] ?? ''),
  }
}
export function forecastFromFields(
  values: WorkspaceData,
  estimate: RateEstimate,
  zone: string,
): ForecastResult {
  try {
    const kind = values['prediction.kind'] ?? 'level'
    if (kind === 'level') {
      const level = values['prediction.level']?.trim()
      if (!level) return { ...estimate, risk: 'unknown' }
      return projectForecast(estimate, { kind, level })
    }
    if (kind === 'power') {
      const value = (values['prediction.power'] ?? '1').trim()
      if (!/^\d+(?:\.\d+)?$/.test(value))
        throw new Error('请填写目标理论神力的数值，并在单位栏选择单位。')
      const raw = parseGamePower(value + (values['prediction.unit'] ?? 'AA'))
      return projectForecast(estimate, { kind, powerRaw: raw.toString() })
    }
    if (values['prediction.timeInput'] === 'at') {
      const time = parseInstant(values['prediction.at'] ?? '', zone)
      return projectForecast(estimate, {
        kind: 'time',
        timestamp: time.timestamp,
      })
    }
    return projectForecast(estimate, {
      kind: 'hours',
      hours: decimal(values['prediction.hours'] ?? '24'),
    })
  } catch (error) {
    return {
      ...estimate,
      risk: 'unknown' as const,
      status: 'invalid_input' as const,
      warnings: [
        ...estimate.warnings,
        error instanceof Error ? error.message : '请核对预测输入。',
      ],
    }
  }
}
export function rateText(n: number) {
  return n.toLocaleString('zh-CN', {
    maximumSignificantDigits: 6,
    notation: n > 0 && n < 0.0001 ? 'scientific' : 'standard',
  })
}
export function etaText(hours: number) {
  if (hours === 0) return '0 小时'
  if (hours < 0.1) return '不足 0.1 小时'
  const days = hours >= 48
  return (
    '约 ' +
    (days ? hours / 24 : hours).toLocaleString('zh-CN', {
      maximumFractionDigits: 1,
    }) +
    (days ? ' 天' : ' 小时')
  )
}
export function observationTime(at: number, zone: string) {
  const full = wallTime(at, zone).replace('T', ' ')
  return full.endsWith(':00') ? full.slice(0, 16) : full
}
export function approximateTime(at: number, zone: string) {
  return wallTime(at, zone).replace('T', ' ').slice(0, 13) + ' 时左右'
}
