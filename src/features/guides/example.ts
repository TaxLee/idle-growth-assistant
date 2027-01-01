import records from '../../../fixtures/level_history_2026.txt?raw'
import type { Timeline } from '../../domain/model'
import { parseText } from '../../domain/text'
import { parseInstant, ZONE } from '../../domain/time'
import { confirmedRealm, timeline } from '../../domain/timeline'

/** The public notes contain later readings. Only the tutorial prefix reaches the model. */
export async function authorTimeline(): Promise<Timeline> {
  const asOf = parseInstant('2026-12-08 10:02', ZONE).timestamp
  const { rows, issues } = await parseText(records, 'txt', ZONE)
  const observations = rows.filter((row) => row.time.timestamp <= asOf)
  if (issues.length || observations.length !== 335) throw new Error('作者示例不完整，请重试。')
  return timeline(
    {
      observations,
      events: [confirmedRealm()],
      settings: { timeZone: ZONE },
      deletions: [],
    },
    asOf,
  )
}
