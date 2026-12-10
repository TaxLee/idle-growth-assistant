import { clearEditedAttributeSources } from './attributeOcrDraft'
import { liveQuery } from 'dexie'
import { db, type HistoryDatabase } from './db'
import {
  readWorkspaceRows,
  type WorkspaceData,
  type WorkspaceKey,
  type WorkspacePatch,
} from './workspace'
import {
  journalOnExit,
  recoverPageWrites,
  writeFields,
  type PendingChange,
} from './workspaceJournal'

type Snapshot = {
  values: WorkspaceData
  ready: boolean
  error: string
  warning: string
  saving: boolean
  hasUnsavedEdits: boolean
}
type Edit = PendingChange & { failed: boolean }

function apply(data: WorkspaceData, patch: WorkspacePatch) {
  for (const [id, value] of Object.entries(patch) as [
    WorkspaceKey,
    string | null,
  ][]) {
    if (value === null) delete data[id]
    else data[id] = value
  }
}

export class WorkspaceStore {
  private readonly database: HistoryDatabase

  constructor(database = db) {
    this.database = database
  }
  private stored: WorkspaceData = {}
  private edits = new Set<Edit>()
  private clock = 0
  private readError = ''
  private lastCommit = new Map<WorkspaceKey, number>()
  private snapshot: Snapshot = {
    values: {},
    ready: false,
    saving: false,
    hasUnsavedEdits: false,
    error: '',
    warning: '',
  }
  private listeners = new Set<() => void>()
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }
  getSnapshot = () => this.snapshot

  private publish(changes: Partial<Snapshot> = {}) {
    const values = { ...this.stored }
    for (const { patch } of this.edits) apply(values, patch)
    const failed = [...this.edits].some((e) => e.failed)
    this.snapshot = {
      ...this.snapshot,
      values,
      saving: [...this.edits].some((e) => !e.failed),
      hasUnsavedEdits: this.edits.size > 0,
      error:
        this.readError ||
        (failed
          ? '页面修改尚未保存。请检查本机可用空间和站点存储权限，再重试保存。'
          : ''),
      ...changes,
    }
    for (const fn of this.listeners) fn()
  }

  start() {
    // Subscribe to failures immediately, even if IndexedDB starts the query on a later tick.
    const recovery = recoverPageWrites(this.database).then(
      (unreadable) => ({ unreadable }),
      (error: unknown) => ({ error }),
    )
    const sub = liveQuery(async () => {
      const result = await recovery
      if ('error' in result) throw result.error
      const clock = this.clock
      const rows = readWorkspaceRows(await this.database.workspace.toArray())
      return { rows, clock, unreadable: result.unreadable }
    }).subscribe({
      next: ({ rows, clock, unreadable }) => {
        const incoming: WorkspaceData = Object.fromEntries(
          rows.map((row) => [row.id, row.value]),
        )
        // A read begun before our latest write can still carry unrelated tab edits.
        for (const [id, committed] of this.lastCommit) {
          if (committed > clock)
            apply(incoming, { [id]: this.stored[id] ?? null })
          else this.lastCommit.delete(id)
        }
        this.readError = ''
        this.stored = incoming
        this.publish({
          ready: true,
          warning: unreadable
            ? `有 ${unreadable} 份退出前的草稿无法读取，原文已保留。请核对上次未保存的输入。`
            : '',
        })
      },
      error: () => {
        this.readError =
          '无法读取本地页面数据。当前输入暂存在此页，请检查站点存储权限后重新读取。'
        this.publish({ ready: true })
      },
    })
    const onExit = () => journalOnExit([...this.edits], this.database)
    window.addEventListener('pagehide', onExit)
    return () => {
      window.removeEventListener('pagehide', onExit)
      sub.unsubscribe()
    }
  }

  write = (fields: WorkspacePatch) => {
    const patch = clearEditedAttributeSources(fields)
    if (
      Object.hasOwn(fields, 'observedAt') &&
      !Object.hasOwn(fields, 'ocr.observation')
    )
      patch['ocr.observation'] = null
    const before: WorkspacePatch = {}
    for (const id of Object.keys(patch) as WorkspaceKey[])
      before[id] = this.snapshot.values[id] ?? null
    this.queue(patch, before)
  }

  private queue(patch: WorkspacePatch, before: WorkspacePatch) {
    const edit: Edit = { before, patch, failed: false }
    this.edits.add(edit)
    this.publish()
    if (!this.readError) void this.commit(edit)
    else {
      edit.failed = true
      this.publish()
    }
  }

  private async commit(edit: Edit) {
    try {
      await writeFields(edit.patch, this.database)
      apply(this.stored, edit.patch)
      const tick = ++this.clock
      for (const id of Object.keys(edit.patch) as WorkspaceKey[]) {
        this.lastCommit.set(id, tick)
        for (const older of this.edits) {
          if (older === edit) break
          if (older.failed) {
            delete older.patch[id]
            if (!Object.keys(older.patch).length) this.edits.delete(older)
          }
        }
      }
      this.edits.delete(edit)
    } catch {
      edit.failed = true
    }
    this.publish()
  }

  retry = () => {
    if (this.readError) {
      window.location.reload()
      return
    }
    const patch: WorkspacePatch = {}
    const before: WorkspacePatch = {}
    for (const edit of this.edits) {
      if (!edit.failed) continue
      for (const id of Object.keys(edit.patch) as WorkspaceKey[]) {
        if (!Object.hasOwn(before, id)) before[id] = edit.before[id] ?? null
        patch[id] = this.snapshot.values[id] ?? null
      }
      this.edits.delete(edit)
    }
    if (Object.keys(patch).length) this.queue(patch, before)
  }
}
