import rawHistory from './case-history.txt?raw'
import { historyAt } from '../domain/timeline'
import { previewImport } from '../import/records'
import type { CaseHistory } from '../app/useSlot'

export async function loadCase(): Promise<CaseHistory> {
  const options = { format: 'txt', timeZone: 'Asia/Shanghai' } as const
  const history = await previewImport(rawHistory, {
    ...options,
    fileName: 'case-history.txt',
    includeKnownRealmChange: true,
  })
  const asOf = Date.parse('2026-12-08T10:02:00+08:00')
  const timeline = historyAt(history.observations, history.events, asOf)
  return {
    asOf,
    snapshot: {
      observations: timeline.obs,
      events: timeline.known,
      sources: [history.source],
      settings: { timeZone: options.timeZone },
      revision: 0,
      deletions: [],
      balances: [],
    },
  }
}
