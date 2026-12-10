import { db, type HistoryDatabase } from './db'
import {
  isWorkspaceKey,
  validateWorkspaceRow,
  type WorkspaceKey,
  type WorkspacePatch,
  type WorkspaceRow,
} from './workspace'

function journalPrefix(database: HistoryDatabase, generation: number) {
  return (
    database.name +
    (generation === 0 ? ':leaving:v1:' : ':leaving:v2:' + generation + ':')
  )
}
export interface PendingChange {
  before: WorkspacePatch
  patch: WorkspacePatch
}

async function applyFields(patch: WorkspacePatch, database: HistoryDatabase) {
  const puts: WorkspaceRow[] = [],
    deletes: WorkspaceKey[] = []
  for (const [id, value] of Object.entries(patch) as [
    WorkspaceKey,
    string | null,
  ][]) {
    if (value === null) deletes.push(id)
    else puts.push({ id, value })
  }
  await Promise.all([
    database.workspace.bulkPut(puts),
    database.workspace.bulkDelete(deletes),
  ])
}

export function writeFields(patch: WorkspacePatch, database = db) {
  return database.writeTransaction([database.workspace], () =>
    applyFields(patch, database),
  )
}

// Navigation may abort an IndexedDB transaction before its completion event.
export function journalOnExit(changes: PendingChange[], database = db) {
  if (!changes.length) return
  try {
    localStorage.setItem(
      journalPrefix(database, database.generation) + crypto.randomUUID(),
      JSON.stringify(changes),
    )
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

export function discardOldJournals(
  database: HistoryDatabase,
  generation: number,
) {
  if (generation === 0) return
  const legacy = journalPrefix(database, 0)
  const versioned = database.name + ':leaving:v2:'
  try {
    for (const key of Object.keys(localStorage)) {
      if (
        key.startsWith(legacy) ||
        (key.startsWith(versioned) &&
          Number(key.slice(versioned.length).split(':')[0]) < generation)
      )
        localStorage.removeItem(key)
    }
  } catch {
    // The IndexedDB generation still prevents old drafts from being replayed.
  }
}

export async function recoverPageWrites(database = db) {
  await database.open()
  discardOldJournals(database, database.generation)
  const prefix = journalPrefix(database, database.generation)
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
    await database.writeTransaction([database.workspace], async () => {
      for (const { before, patch } of changes) {
        const ids = Object.keys(patch) as WorkspaceKey[]
        const rows = await database.workspace.bulkGet(ids)
        // A newer edit from another tab takes precedence over this interrupted edit.
        if (
          rows.every(
            (row, i) =>
              (row?.value ?? null) === before[ids[i]] ||
              (row?.value ?? null) === patch[ids[i]],
          )
        ) {
          await applyFields(patch, database)
        }
      }
    })
    localStorage.removeItem(key)
  }
  return unreadable
}
