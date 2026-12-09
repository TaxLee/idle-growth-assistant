// IndexedDB retains undefined object properties that are omitted from JSON backups.
export function jsonEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  const right = b as Record<string, unknown>
  const entries = Object.entries(a).filter(([, v]) => v !== undefined)
  return (
    entries.length === Object.values(b).filter((v) => v !== undefined).length &&
    entries.every(([k, v]) => Object.hasOwn(right, k) && jsonEqual(v, right[k]))
  )
}
