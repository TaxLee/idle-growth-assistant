import {
  currentKeys,
  targetKeys,
  type WorkspaceData,
} from '../../storage/workspace'
import {
  workbookBudget,
  workbookExample,
  type WorkbookScenario,
} from '../../domain/workbookScenario'

/** Read the personal calculator target without saving derived levels or using its example. */
export function calculatorGoal(values: WorkspaceData): {
  level?: bigint
  notice?: string
} {
  const override = values.levelOverride
  if (override !== undefined && override !== '') {
    if (!/^\d+$/.test(override) || BigInt(override) < 1n)
      return { notice: '请核对计算器输入' }
    return { level: BigInt(override) }
  }
  if (!targetKeys.some((key) => values[key]?.trim()))
    return { notice: '尚未设置' }
  try {
    const input = workbookInput(values)
    return {
      level: workbookBudget({ ...input, levelOverride: undefined })
        .minimumLevel,
    }
  } catch {
    return { notice: '请核对计算器输入' }
  }
}

export function workbookInput(values: WorkspaceData): WorkbookScenario {
  return {
    level: values.level ?? '',
    experiencePerMinute: values.experiencePerMinute ?? '',
    experienceUnit: (values.experienceUnit ??
      'CC') as WorkbookScenario['experienceUnit'],
    rebirthAt: values.rebirthAt ?? '',
    observedAt: values.observedAt ?? '',
    current: currentKeys.map((key) => values[key] ?? ''),
    targets: targetKeys.slice(1).map((key) => values[key] ?? ''),
    experienceOverride: values['target.exp'],
    levelOverride: values.levelOverride,
  }
}

export function exampleFields(): WorkspaceData {
  const {
    level,
    experiencePerMinute,
    experienceUnit,
    rebirthAt,
    observedAt,
    current,
    targets,
  } = workbookExample
  return {
    level,
    experiencePerMinute,
    experienceUnit,
    rebirthAt,
    observedAt,
    ...Object.fromEntries(currentKeys.map((key, i) => [key, current[i]])),
    ...Object.fromEntries(
      targetKeys.slice(1).map((key, i) => [key, targets[i]]),
    ),
  }
}
