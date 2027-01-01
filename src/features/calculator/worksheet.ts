import { parseLevel } from '../../domain/power'
import { formatLocal } from '../../domain/time'
import {
  calculate,
  levelTiming,
  linkedExperience,
  workbookBudget,
  workbookDays,
  type Budget,
  type Timing,
} from '../../domain/workbook'
import { readScenario, worksheetZone, type Inputs } from './form'

export function experienceTarget(f: Inputs): string {
  const s = readScenario(f)
  if (s.experienceOverride !== undefined) return s.experienceOverride
  try {
    return linkedExperience(s.targets[2])
  } catch {
    return ''
  }
}

export interface Outcome {
  scenario: ReturnType<typeof readScenario>
  goal?: bigint
  budget?: Budget
  budgetIssue?: string
  timing?: Timing
  relativeDays?: number
  workbook?: ReturnType<typeof calculate>
  observed?: bigint
  reached?: boolean
  at?: string
  error?: string
}

function issue(e: unknown): string {
  return e instanceof Error ? e.message : '无法计算，请核对输入。'
}

export function compute(f: Inputs): Outcome {
  const s = readScenario(f)
  const result: Outcome = { scenario: s }
  const items = [...s.current, ...s.targets]
  if (items.every((v) => v.trim()) && s.experienceOverride !== '') {
    try {
      result.budget = workbookBudget(s)
    } catch (e) {
      result.budgetIssue = issue(e)
    }
  } else if (items.some((v) => v.trim()) || s.experienceOverride !== undefined) {
    result.budgetIssue =
      s.experienceOverride === ''
        ? '请填写经验目标或跟随暴击伤害目标。'
        : '填写五项属性原值和目标，或直接填写目标等级。'
  }
  try {
    result.goal = s.levelOverride ? parseLevel(s.levelOverride) : result.budget?.level
    if (s.level?.trim()) result.observed = parseLevel(s.level)
    if (!s.experienceUnit) throw Error('请重新选择经验单位。')
    if (!result.goal || !result.observed) return result
    result.reached = result.observed >= result.goal
    if (!s.experiencePerMinute.trim() && !result.reached) return result
    const scenario = { ...s, experienceUnit: s.experienceUnit }
    if (!s.observedAt) {
      result.relativeDays = workbookDays(scenario)
      return result
    }
    if (result.budget) {
      result.workbook = calculate(scenario)
      result.timing = result.workbook
    } else if (s.levelOverride) result.timing = levelTiming(scenario, s.levelOverride)
    if (result.timing)
      result.at = formatLocal(result.timing.at, worksheetZone, 'minute').replace('T', ' ')
  } catch (e) {
    result.error = issue(e)
  }
  return result
}
