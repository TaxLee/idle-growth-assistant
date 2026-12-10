import { checkId, type CheckDraft } from '../forecast/forecastCheck'
import type { HistoryDatabase } from './db'
import { requireRevision } from './history'
import { validateForecastCheck } from './validation'

export function saveForecastCheck(
  db: HistoryDatabase,
  draft: CheckDraft,
  revision: number,
  clock = Date.now,
) {
  return db.writeTransaction([db.forecastChecks], async () => {
    const id = checkId(draft)
    if (await db.forecastChecks.get(id)) return
    await requireRevision(db, revision)
    const row = { ...draft, id, savedAt: clock() }
    if (row.savedAt >= row.targetAt)
      throw Error('目标时刻已到，请保存下一次预测。')
    validateForecastCheck(row)
    await db.forecastChecks.add(row)
  })
}
