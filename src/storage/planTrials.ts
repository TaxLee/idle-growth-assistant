import {
  planVersion,
  terminalRule,
  timeTolerance,
  type PlanTrial,
  type TrialDraft,
} from '../forecast/planTrial'
import { jsonEqual } from './jsonEqual'
import type { HistoryDatabase } from './db'
import { advanceRevision, readHistory, requireRevision } from './history'
import { databaseName, type SlotId } from './slots'
import { validateTrial } from './validation'

export function freezePlan(
  database: HistoryDatabase,
  slot: SlotId,
  draft: TrialDraft,
  clock = Date.now,
) {
  if (database.name !== databaseName(slot) || draft.slot !== slot)
    throw Error('档位已变更，请重新打开本档规划。')
  return database.writeTransaction(database.tables, async () => {
    const id = '规划-' + slot + '-' + draft.anchor
    const existing = await database.planTrials.get(id)
    if (existing) {
      const { id: storedId, frozenAt, ...saved } = existing
      if (
        storedId === id &&
        frozenAt >= draft.cutoff &&
        jsonEqual(saved, draft)
      )
        return existing
      throw Error('这个起点已冻结一条执行路径。请补记新的起点实测后再规划。')
    }
    await requireRevision(database, draft.revision)
    const history = await readHistory(database)
    if (
      [
        ...history.events,
        ...history.observations,
        ...history.deletions,
        ...history.balances,
        ...history.sources,
        ...(history.aliases ?? []),
      ].some((r) => r.id === id)
    )
      throw Error('冻结单编号与本档记录冲突。')
    const frozenAt = clock()
    const first = draft.steps[0]
    if (
      !first ||
      frozenAt < draft.cutoff ||
      frozenAt >= draft.anchor + draft.horizon ||
      frozenAt > draft.anchor + first.offset + timeTolerance ||
      (draft.initialAt !== undefined &&
        frozenAt > draft.initialAt + timeTolerance)
    )
      throw Error('计划的操作窗口已过，请先补记当前实测，再冻结日程。')
    const trial: PlanTrial = {
      ...draft,
      id,
      frozenAt,
      model: planVersion,
      terminal: terminalRule,
    }
    validateTrial(trial)
    await database.planTrials.add(trial)
    await advanceRevision(database)
    return trial
  })
}
