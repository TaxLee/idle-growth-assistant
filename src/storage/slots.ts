export const slots = ['1', '2', '3'] as const
export type SlotId = (typeof slots)[number]
export const originalDatabaseName = 'idle-growth-assistant'
const selectedKey = 'idle-growth-assistant:selected-slot'

export function databaseName(slot: SlotId) {
  return slot === '1'
    ? originalDatabaseName
    : originalDatabaseName + ':slot:' + slot
}

// Pin each open tab to its own slot. New tabs start in the last selected slot.
export function initialSlot(): SlotId {
  if (typeof window === 'undefined') return '1'
  try {
    const saved =
      sessionStorage.getItem(selectedKey) ?? localStorage.getItem(selectedKey)
    const slot = slots.find((id) => id === saved) ?? '1'
    sessionStorage.setItem(selectedKey, slot)
    return slot
  } catch {
    return '1'
  }
}

export function rememberSlot(slot: SlotId) {
  sessionStorage.setItem(selectedKey, slot)
  try {
    localStorage.setItem(selectedKey, slot)
  } catch {
    // The tab can still switch when the browser cannot save a launch preference.
  }
}
