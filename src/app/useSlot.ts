import { createContext, useContext } from 'react'
import type { HistoryDatabase } from '../storage/db'
import type { readHistory } from '../storage/history'
import type { SlotId } from '../storage/slots'

export interface CaseHistory {
  snapshot: Awaited<ReturnType<typeof readHistory>>
  asOf: number
}

export type ActiveSlot = {
  id: SlotId
  switchSlot: (id: SlotId) => void
  restorePickerFocus?: (picker: HTMLSelectElement | null) => void
} & (
  | { database: HistoryDatabase; example?: never }
  | { example: CaseHistory; database?: never }
)

export function playerDatabase(slot: ActiveSlot) {
  if (!slot.database) throw new Error('请退出教程，在自己的档位保存。')
  return slot.database
}

export const SlotContext = createContext<ActiveSlot | null>(null)

export function useSlot() {
  const slot = useContext(SlotContext)
  if (!slot) throw new Error('当前档位尚未打开。')
  return slot
}
