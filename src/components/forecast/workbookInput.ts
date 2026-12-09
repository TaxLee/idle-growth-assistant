import {
  currentKeys,
  targetKeys,
  type WorkspaceData,
} from '../../storage/workspace'
import {
  workbookExample,
  type WorkbookScenario,
} from '../../domain/workbookScenario'

export function workbookInput(values: WorkspaceData): WorkbookScenario {
  return {
    level: values.level ?? workbookExample.level,
    experiencePerMinute:
      values.experiencePerMinute ?? workbookExample.experiencePerMinute,
    experienceUnit: (values.experienceUnit ??
      workbookExample.experienceUnit) as WorkbookScenario['experienceUnit'],
    rebirthAt: values.rebirthAt ?? workbookExample.rebirthAt,
    observedAt: values.observedAt ?? workbookExample.observedAt,
    current: currentKeys.map(
      (key, i) => values[key] ?? workbookExample.current[i],
    ),
    targets: targetKeys
      .slice(1)
      .map((key, i) => values[key] ?? workbookExample.targets[i]),
    experienceOverride: values['target.exp'],
    levelOverride: values.levelOverride,
  }
}
