import { db } from './db'
import {
  isWorkspaceKey,
  validateWorkspaceRow,
  type WorkspaceKey,
  type WorkspacePatch,
  type WorkspaceRow,
} from './workspace'

const prefix = 'idle-growth-assistant:leaving:v1:'
export interface PendingChange {
  before: WorkspacePatch
  patch: WorkspacePatch
}

export async function writeFields(patch: WorkspacePatch) {
  const puts: WorkspaceRow[] = [],
    deletes: WorkspaceKey[] = []
  for (const [id, value] of Object.entries(patch) as [
    WorkspaceKey,
    string | null,
  ][]) {
    if (value === null) deletes.push(id)
    else puts.push({ id, value })
  }
  await db.transaction('rw', db.workspace, () =>
    Promise.all([db.workspace.bulkPut(puts), db.workspace.bulkDelete(deletes)]),
  )
}

// Navigation may abort an IndexedDB transaction before its completion event.
export function journalOnExit(changes: PendingChange[]) {
  if (!changes.length) return
  try {
    localStorage.setItem(prefix + crypto.randomUUID(), JSON.stringify(changes))
  } catch {
    // Browsers that disable Web Storage can still finish the normal IndexedDB write.
  }
}

function decodeJournal(text: string): PendingChange[] {
  const changes = JSON.parse(text)
  if (!Array.isArray(changes)) throw new Error('页面草稿格式无效。')
  for (const change of changes) {
    if (!change || typeof change !== 'object')
      throw new Error('页面草稿格式无效。')
    const { before, patch } = change
    for (const fields of [before, patch]) {
      if (!fields || typeof fields !== 'object' || Array.isArray(fields))
        throw new Error('页面草稿字段无效。')
    }
    for (const [id, value] of Object.entries(patch)) {
      if (
        !isWorkspaceKey(id) ||
        !Object.hasOwn(before, id) ||
        (before[id] !== null && typeof before[id] !== 'string')
      )
        throw new Error('页面草稿原值无效。')
      if (value !== null) validateWorkspaceRow({ id, value })
    }
  }
  return changes
}

export async function recoverPageWrites() {
  let keys: string[]
  try {
    keys = Object.keys(localStorage).filter((key) => key.startsWith(prefix))
  } catch {
    return 0
  }
  let unreadable = 0
  for (const key of keys) {
    const text = localStorage.getItem(key)
    if (text === null) continue
    let changes: PendingChange[]
    try {
      changes = decodeJournal(text)
    } catch {
      unreadable++
      continue
    }
    await db.transaction('rw', db.workspace, async () => {
      for (const { before, patch } of changes) {
        const ids = Object.keys(patch) as WorkspaceKey[]
        const rows = await db.workspace.bulkGet(ids)
        // A newer edit from another tab takes precedence over this interrupted edit.
        if (
          rows.every(
            (row, i) =>
              (row?.value ?? null) === before[ids[i]] ||
              (row?.value ?? null) === patch[ids[i]],
          )
        ) {
          await writeFields(patch)
        }
      }
    })
    localStorage.removeItem(key)
  }
  return unreadable
}
