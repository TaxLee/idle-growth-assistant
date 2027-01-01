import { attributes, type Journal } from '../domain/model'
import { parseLevel } from '../domain/power'
import { workbookBudget } from '../domain/workbook'
import { readFields } from './drafts'

// Legacy drafts remove target.exp to relink. Native drafts keep empty fields
// after relinking, with an explicit empty manual.exp flag.
export function experienceOverride(f: Record<string, string>): string | undefined {
  const value = f.experienceOverride ?? f['target.exp']
  if (f['manual.exp'] === '' && !value) return
  return value ?? (f['manual.exp'] === '1' ? '' : undefined)
}

export function calculatorGoalState(data: Journal): { level?: string; notice?: string } {
  const f = readFields(data, 'calculator')
  try {
    if (f.levelOverride?.trim()) return { level: parseLevel(f.levelOverride).toString() }
    const exp = experienceOverride(f)
    const targets = attributes.slice(1).map((k) => f['target.' + k] ?? '')
    if (!exp?.trim() && !targets.some((value) => value.trim())) return {}
    if (exp !== undefined && !exp.trim())
      return { notice: '请填写经验目标或跟随暴击伤害目标。' }
    const current = attributes.map((k) => f['current.' + k] ?? '')
    const { level } = workbookBudget({ current, targets, experienceOverride: exp })
    return { level: parseLevel(level.toString()).toString() }
  } catch (error) {
    return { notice: error instanceof RangeError ? error.message : '请核对计算器输入。' }
  }
}

export function calculatorGoal(data: Journal) {
  return calculatorGoalState(data).level
}
export function savedGoal(data: Journal) {
  const manual = readFields(data, 'forecast').goal?.trim()
  if (manual) {
    try {
      return { source: '手填' as const, level: String(parseLevel(manual)) }
    } catch {
      return { source: '手填' as const, level: undefined }
    }
  }
  const { level, notice } = calculatorGoalState(data)
  return { source: level || notice ? ('计算器' as const) : ('未设置' as const), level }
}
export function activeGoal(data: Journal) {
  return savedGoal(data).level
}
