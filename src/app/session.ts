import { DraftQueue, readFields } from './drafts'
import type { Slot, Snapshot } from '../domain/model'
import type { Store } from '../storage/store'
import { protect } from '../offline/client'

const key = 'growth-next:last-slot'
export function remember(slot: Slot) {
  try {
    sessionStorage.setItem(key, slot)
  } catch {
    /* Tab still has its in-memory choice. */
  }
  try {
    localStorage.setItem(key, slot)
  } catch {
    /* New tabs will start on slot one. */
  }
}
export function initialSlot(): Slot {
  for (const name of ['sessionStorage', 'localStorage'] as const) {
    try {
      const choice = window[name].getItem(key)
      if (choice === '1' || choice === '2' || choice === '3') return choice
    } catch {
      /* The two storage permissions can differ. */
    }
  }
  return '1'
}

type Pending = Array<ReturnType<DraftQueue['pendingEdits']>[number] & { inherited?: string[] }>
type Departing = { slot: Slot; generation: number; items: Pending; stored: boolean }
const lifetime = 30 * 60_000
const prefix = (slot: Slot) => 'growth-next:editing:' + slot + ':'

function readPending(name: string): Pending {
  try {
    const memory: unknown = JSON.parse(sessionStorage.getItem(name) ?? '[]')
    if (Array.isArray(memory))
      return memory.filter(
        (item) =>
          typeof item?.key === 'string' &&
          item.value &&
          typeof item.value === 'object' &&
          !Array.isArray(item.value) &&
          (item.previous === undefined || typeof item.previous === 'string') &&
          (item.inherited === undefined || Array.isArray(item.inherited)) &&
          Object.values(item.value).every((v) => typeof v === 'string'),
      )
  } catch {
    /* Malformed or unavailable tab storage must not block IndexedDB. */
  }
  return []
}

function remove(name: string) {
  try {
    sessionStorage.removeItem(name)
    return true
  } catch {
    return false
  }
}

function persist(name: string, items: Pending) {
  if (!items.length) return remove(name)
  try {
    sessionStorage.setItem(name, JSON.stringify(items))
    return true
  } catch {
    // Quota failures must not leave an older keystroke in place of this one.
    remove(name)
    return false
  }
}

function previousInputs(base: Snapshot, store: Store, prior?: Departing) {
  const { slot, generation, restoredFrom } = base
  const editing = prefix(slot)
  const feedback = 'growth-journal.feedback.' + slot + '.'
  const allowed = generation > 0 && restoredFrom === generation - 1
  const oldKey = editing + restoredFrom
  // Reset, skipped generations and old clients with no restore marker all fail closed.
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const name = sessionStorage.key(i)
      if (!name || name === editing + generation || name === feedback + generation) continue
      if (
        (name.startsWith(editing) && (!allowed || name !== oldKey)) ||
        name.startsWith(feedback)
      )
        remove(name)
    }
  } catch {
    /* A live tab can still show its in-memory edits. */
  }
  if (!allowed) return
  const live = prior?.slot === slot && prior.generation === restoredFrom ? prior : undefined
  const pending = live?.items ?? readPending(oldKey)
  let storedCopy = live?.stored ?? pending.length > 0
  // Never pass a previous generation to resume(). Strip saved baselines and
  // unchanged fields, which can contain unrelated names or screenshot text.
  let items: Pending = pending.map(({ key, previous, value, editedAt, inherited }) => {
    const stored = previous
      ? readFields({ workspace: [], drafts: { [key]: previous } }, key)
      : {}
    return {
      key,
      editedAt,
      previous: undefined,
      value: Object.fromEntries(
        Object.entries(value).filter(
          ([field, text]) =>
            text !== '' && text !== stored[field] && !inherited?.includes(field),
        ),
      ),
    }
  })
  function refresh() {
    const now = Date.now()
    items = items.filter(
      ({ editedAt, value }) =>
        editedAt !== undefined &&
        Number.isSafeInteger(editedAt) &&
        editedAt <= now &&
        now - editedAt < lifetime &&
        Object.keys(value).length > 0,
    )
    const saved = persist(oldKey, items)
    if (!items.length) return
    storedCopy ||= saved
    return {
      items,
      saved,
      expiresAt: Math.min(...items.map((item) => item.editedAt!)) + lifetime,
    }
  }
  let current = refresh()
  if (!current) return
  function close() {
    items = []
    current = undefined
  }
  return {
    get current() {
      return current
    },
    refresh() {
      if (current) current = refresh()
      return current
    },
    async check() {
      const expected = current
      return !!expected && (await store.canReview(generation)) && current === expected
    },
    close,
    discard() {
      if (!remove(oldKey) && storedCopy) return false
      close()
      return true
    },
  }
}

// Only this generation can rejoin the writable draft queue.
export function connectDrafts(
  base: Snapshot,
  store: Store,
  note: (error: Error) => void,
  prior?: Departing,
) {
  const name = prefix(base.slot) + base.generation
  const previous = previousInputs(base, store, prior)
  const queue = new DraftQueue(base.generation, base.data.drafts, store.writeDraft, note)
  let release: ReturnType<typeof protect> | undefined
  // Version 14 form values can come from workspace instead of native drafts.
  // Record only the names of inherited fields, never another copy of their values.
  const legacy = new Map<string, Record<string, string>>()
  function pending(): Pending {
    const edits = queue.pendingEdits()
    if (!base.data.workspace.length) return edits
    return edits.map((item) => {
      if (item.previous !== undefined) return item
      if (!legacy.has(item.key))
        legacy.set(
          item.key,
          readFields({ workspace: base.data.workspace, drafts: {} }, item.key),
        )
      const fields = legacy.get(item.key)!
      const inherited = Object.keys(item.value).filter(
        (field) => fields[field] === item.value[field],
      )
      return { ...item, inherited }
    })
  }
  const memory = readPending(name)
  let stored = memory.length > 0
  function journal() {
    const items = pending()
    if (items.length) {
      release ??= protect('保存草稿')
    } else {
      release?.()
      release = undefined
    }
    if (persist(name, items)) stored = items.length > 0
  }
  for (const item of memory) queue.resume(item.key, item.value, item.previous, item.editedAt)
  const stop = queue.subscribe(journal)
  journal()
  const flush = () => {
    void queue.flush().catch(() => {})
  }
  const whenHidden = () => {
    if (document.visibilityState === 'hidden') flush()
  }
  window.addEventListener('pagehide', flush)
  document.addEventListener('visibilitychange', whenHidden)
  return {
    queue,
    previousInputs: previous,
    close() {
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', whenHidden)
      stop()
      previous?.close()
      queue.close()
      release?.(!queue.dirty())
      return { slot: base.slot, generation: base.generation, items: pending(), stored }
    },
  }
}
