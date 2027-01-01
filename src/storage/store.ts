import { isStaged, receiptPage } from './prepare'
import { restoreDrafts } from '../domain/archiveDrafts'
import Dexie, { liveQuery, type ObservabilitySet } from 'dexie'
import { blank, type Journal, type Slot, type Snapshot } from '../domain/model'
import {
  checkCounters,
  type Content,
  journal,
  DatabaseStateError,
  JournalDatabase,
  readContent,
  replaceContent,
  splitJournal,
} from './database'

export { dbName } from './database'

export type Replacement =
  { reset?: boolean; restore?: never } | { restore: true; reset?: never }
type Options = Replacement & { readonlyEvidence?: boolean }
type Drafts = Journal['drafts']
export interface Store {
  // UI views and backup checks may share immutable history arrays. Ordinary
  // reads and every writable transaction still have detached values.
  read(previous?: Snapshot, mode?: 'readonly'): Promise<Snapshot>
  canReview(generation: number): Promise<boolean>
  markBackup(expected: Snapshot, at: number): Promise<Omit<Snapshot, 'data'>>
  subscribe(next: (snapshot: Snapshot) => void, error: (error: unknown) => void): () => void
  close(): void
  commit(
    expected: Snapshot,
    mutate: (draft: Journal) => void,
    at: number,
    options?: Options,
  ): Promise<Snapshot>
  writeDraft(
    slotGeneration: number,
    key: string,
    previous: string | undefined,
    value: string | undefined,
  ): Promise<void>
}

function storageFailure(cause: unknown) {
  if (cause instanceof Dexie.DexieError && cause.inner instanceof DatabaseStateError)
    return cause.inner
  if (cause instanceof Dexie.DexieError || cause instanceof DOMException) {
    const full =
      cause.name === 'QuotaExceededError' ||
      (cause instanceof Dexie.BulkError &&
        cause.failures.some((error) => error.name === 'QuotaExceededError'))
    if (full) return Error('本机存储空间不足，本次更改未保存。请释放空间后重试。', { cause })
    if (cause.name === 'VersionError')
      return Error('本档需要较新的版本，请更新后重新打开。', { cause })
    return Error('本机数据库读写失败，请检查浏览器的存储权限后重试。', { cause })
  }
  return cause instanceof Error ? cause : Error('本次档位操作失败，请重试。', { cause })
}

function preserveEdits(proposed: Drafts, latest: Drafts, changed: string[]): Drafts {
  const merged = new Map(Object.entries(proposed))
  for (const key of changed) {
    if (Object.hasOwn(latest, key)) merged.set(key, latest[key])
    else merged.delete(key)
  }
  return Object.fromEntries(merged)
}

function generationCheck(current: number, expected: number) {
  if (current !== expected) throw Error('本档已重置，请重新打开。')
}

function field(data: Drafts, key: string) {
  return Object.hasOwn(data, key) ? data[key] : undefined
}

function changedKeys(before: Drafts, after: Drafts) {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)])
  return [...keys].filter((key) => field(before, key) !== field(after, key))
}

function runChange(mutate: (draft: Journal) => void, data: Journal) {
  const result: unknown = mutate(data)
  if (
    result !== null &&
    (typeof result === 'object' || typeof result === 'function') &&
    'then' in result &&
    typeof result.then === 'function'
  ) {
    // An async function can still reject after this transaction has aborted.
    void Promise.resolve(result).catch(() => {})
    throw Error('保存时只能同步修改数据，请先完成异步处理。')
  }
}

export function openSlot(slot: Slot): Store {
  const db = new JournalDatabase(slot)
  const subscriptions = new Set<() => void>()
  let closed = false
  let pending = 0
  // An earlier read can reach Dexie's live subscriber after our own draft
  // transaction completes. Only accept snapshots at least as new as this tab.
  let acknowledgedEdit = 0

  async function perform<T>(task: () => Promise<T>): Promise<T> {
    if (closed) throw Error('档位已关闭，请重新打开。')
    ++pending
    try {
      return await task()
    } catch (cause) {
      throw storageFailure(cause)
    } finally {
      if (--pending === 0 && closed) db.close()
    }
  }

  // Keep form fields separate. A keystroke never rewrites the entire record history.
  async function readHead() {
    const head = await db.control.get('main')
    if (!head) throw Error('本档版本信息缺失，请检查存档。')
    checkCounters(head)
    return head
  }

  let cached: { generation: number; revision: number; content: Content } | undefined
  const observed = new WeakSet<Journal>()
  const part = 'idb://' + db.name + '/content/'
  function invalidate(parts: ObservabilitySet) {
    if (parts[part] || parts[part + ':dels']) cached = undefined
  }
  Dexie.on('storagemutated', invalidate)

  async function load(live = false) {
    const [head, drafts] = await Promise.all([readHead(), db.edits.get('main')])
    const { generation, revision } = head
    // Check the header inside every transaction, including when a tab hasn't
    // received the other tab's Dexie notification yet. Watch page loss too.
    const last = cached
    const content =
      last &&
      last.generation === generation &&
      last.revision === revision &&
      last.content.pages.length === (await db.content.count())
        ? last.content
        : await readContent(db.content, live)
    if (!closed) cached = { generation, revision, content }
    return { head, drafts: drafts ?? {}, content }
  }

  function read(previous?: Snapshot, mode?: 'readonly') {
    const live = mode === 'readonly'
    return perform(() =>
      db.transaction('r', db.tables, async () => {
        const { head, content, drafts } = await load(live)
        const prior =
          previous?.slot === slot &&
          previous.generation === head.generation &&
          previous.revision === head.revision &&
          observed.has(previous.data)
            ? previous.data
            : undefined
        const { data } = journal(content, drafts, { previous: prior, live })
        if (!live) observed.add(data)
        return { ...head, slot, data }
      }),
    )
  }

  return {
    read,
    canReview(generation) {
      return perform(async () => {
        const head = await readHead()
        return head.generation === generation && head.restoredFrom === generation - 1
      })
    },
    markBackup(expected, at) {
      const { generation, revision, slot: sourceSlot } = expected
      const preview = { ...expected.data.drafts }
      return perform(() =>
        db.transaction('rw', db.control, db.edits, async () => {
          // A receipt has no mutation callback and no access to the content
          // table. All history changes advance the revision in the same write.
          if (sourceSlot !== slot) throw Error('档位已切换，请重新核对。')
          if (!Number.isSafeInteger(at)) throw Error('保存时间无效，请核对本机时间。')
          const [head, edits] = await Promise.all([readHead(), db.edits.get('main')])
          generationCheck(head.generation, generation)
          if (head.revision !== revision) throw Error('本档记录已更新，请核对后重试。')
          if (changedKeys(preview, edits ?? {}).length) throw Error('草稿已更新，请重新核对。')
          head.backedUpAt = Math.max(head.backedUpAt ?? at, at)
          await db.control.put(head, 'main')
          return { ...head, slot }
        }),
      )
    },
    subscribe(next, error) {
      if (closed || !JournalDatabase.dependencies.indexedDB) {
        error(
          Error(closed ? '档位已关闭，请重新打开。' : '本机数据库不可用，请检查浏览器设置。'),
        )
        return () => {}
      }
      const subscription = liveQuery(() => read(undefined, 'readonly')).subscribe({
        next(snapshot) {
          if ((snapshot.editRevision ?? 0) < acknowledgedEdit) return
          next(snapshot)
        },
        error,
      })
      function stop() {
        subscription.unsubscribe()
        subscriptions.delete(stop)
      }
      subscriptions.add(stop)
      return stop
    },
    close() {
      if (closed) return
      closed = true
      Dexie.on.storagemutated.unsubscribe(invalidate)
      cached = undefined
      for (const stop of subscriptions) stop()
      if (!pending) db.close()
    },
    commit(expected, mutate, at, { reset, restore, readonlyEvidence = false } = {}) {
      const replace = reset || restore
      const { generation, revision, slot: expectedSlot } = expected
      const preview = { ...expected.data.drafts }
      return perform(async () => {
        const { snapshot, next } = await db.transaction('rw', db.tables, async () => {
          if (expectedSlot !== slot) throw Error('档位已切换，请重新核对。')
          if (!Number.isSafeInteger(at)) throw Error('保存时间无效，请核对本机时间。')
          const { head, content, drafts } = await load()
          generationCheck(head.generation, generation)
          if (head.revision !== revision) throw Error('本档记录已更新，请核对后重试。')
          const { data: current, body } = journal(content, drafts, { readonlyEvidence })
          const latest = { ...current.drafts }
          const changed = changedKeys(latest, preview)
          if (replace && changed.length) throw Error('草稿已更新，请重新核对。')
          const data = replace ? blank() : current
          const legacyRevision = data.historyRevision
          runChange(mutate, data)
          // An edit carried by a legacy workspace must not silently target a
          // different history after we change the archived facts.
          if (
            legacyRevision !== undefined &&
            data.historyRevision === legacyRevision &&
            data.workspace.some((item) => item.id === 'entry.revision')
          )
            delete data.historyRevision
          if (replace) {
            // Only an explicit restore permits looking back exactly one generation.
            if (restore) head.restoredFrom = generation
            else delete head.restoredFrom
            data.drafts = restoreDrafts(data.drafts, latest, head.revision)
            head.generation++
            delete head.backedUpAt
          } else {
            // Preserve edits accepted since the caller prepared a replacement.
            data.drafts = preserveEdits(data.drafts, latest, changed)
          }
          head.revision++
          checkCounters(head)
          head.changedAt = at
          const edits = { ...data.drafts }
          const submitted = replace ? splitJournal(data).body : body()
          const detached = submitted.validationRuns.length > receiptPage && !isStaged(submitted)
          const next = await replaceContent(db.content, submitted, content)
          await db.edits.put(edits, 'main')
          await db.control.put(head, 'main')
          // A multi-page caller may still hold the input. Its receipt
          // must describe the private pages we wrote, even after a yield.
          const result = next && detached ? journal(next, edits).data : data
          return { snapshot: { slot, ...head, data: result }, next }
        })
        // Never publish candidate pages until the control and draft writes commit.
        if (next && !closed)
          cached = {
            generation: snapshot.generation,
            revision: snapshot.revision,
            content: next,
          }
        return snapshot
      })
    },
    async writeDraft(generation, key, previous, value) {
      const edit = await perform(() =>
        db.transaction('rw', db.control, db.edits, async () => {
          const head = await readHead()
          generationCheck(head.generation, generation)
          const prior = (await db.edits.get('main')) ?? {}
          if (field(prior, key) !== previous) throw Error('另一页面已修改此草稿，请核对原值。')
          if (value === previous) return head.editRevision ?? 0
          head.editRevision = (head.editRevision ?? 0) + 1
          checkCounters(head)
          await db.control.put(head, 'main')
          if (value === undefined) delete prior[key]
          await db.edits.put(value === undefined ? prior : { ...prior, [key]: value }, 'main')
          return head.editRevision
        }),
      )
      acknowledgedEdit = Math.max(acknowledgedEdit, edit)
    },
  }
}
