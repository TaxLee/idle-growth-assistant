import type { Journal } from '../domain/model'

export const receiptPage = 128
const sealed = new WeakSet<object>()

// A private IndexedDB value may already have been protected when its
// cursor page arrived. A detached restore preview must be checked in full,
// even if the caller froze only the outside of an array.
function protect(value: unknown, depth: number, work?: { count: number }): boolean {
  if (!value || typeof value !== 'object' || (!work && Object.isFrozen(value))) return true
  if (
    depth > 48 ||
    (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype)
  )
    return false
  for (const key of Object.keys(value)) {
    if (!protect(Reflect.get(value, key), depth + 1, work)) return false
  }
  Object.freeze(value)
  if (work) work.count++
  return true
}

// Used only for private database copies. Draft edits can publish the same
// read-only history without cloning every previous observation.
export function shareable(value: unknown) {
  if (!protect(value, 0)) return false
  if (value && typeof value === 'object') sealed.add(value)
  return true
}

// Take ownership of a detached preview once the user confirms. All yields
// occur before verification and before starting the write transaction.
export async function stageRestore(data: Journal, signal: AbortSignal) {
  if (data.validationRuns.length <= receiptPage) return
  signal.throwIfAborted()
  const work = { count: 0 }
  const invalid = '旧版凭据结构异常，已停止恢复。'
  Object.freeze(data)
  const fields = Object.values(data).filter((v): v is object => !!v && typeof v === 'object')
  for (const value of fields) {
    if (Array.isArray(value)) {
      Object.freeze(value)
      for (const item of value) {
        if (!protect(item, 1, work)) throw Error(invalid)
        if (work.count >= 65_536) {
          await new Promise<void>((resolve) => setTimeout(resolve, 0))
          signal.throwIfAborted()
          work.count = 0
        }
      }
    } else if (!protect(value, 0, work)) throw Error(invalid)
  }
  // Never mark a partially prepared or cancelled archive as safe to share.
  for (const field of fields) sealed.add(field)
}

export function isStaged(data: Omit<Journal, 'drafts'>) {
  return Object.values(data).every((v) => !v || typeof v !== 'object' || sealed.has(v))
}
