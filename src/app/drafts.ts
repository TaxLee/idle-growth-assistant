import type { Journal } from '../domain/model'
import { legacyField } from '../domain/archiveDrafts'
type Fields = Record<string, string>
function parseFields(raw: string): Fields {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return Object.fromEntries(
        Object.entries(parsed).filter(
          ([name, value]) =>
            typeof value === 'string' &&
            !['__proto__', 'prototype', 'constructor'].includes(name),
        ),
      )
    }
  } catch {
    /* Malformed optional fields remain in the raw export. */
  }
  return {}
}

// Treat a native empty object as an intentional clear. Never revive an older
// workspace draft on top of the user's new input.
export function readFields(data: Pick<Journal, 'drafts' | 'workspace'>, key: string): Fields {
  if (Object.hasOwn(data.drafts, key)) {
    return parseFields(data.drafts[key])
  }
  const out: Fields = {}
  for (const { id, value } of data.workspace) {
    const [form, name] = legacyField(id)
    if (form === key && !['__proto__', 'constructor', 'prototype'].includes(name))
      out[name] = value
  }
  return out
}

type Edit = {
  value: Fields
  previous?: string
  writing?: string
  failure?: Error
  passive?: boolean
  editedAt?: number
}
type Write = (
  generation: number,
  key: string,
  previous: string | undefined,
  value: string,
) => Promise<void>
export class DraftQueue {
  private readonly open = new Map<string, Edit>()
  private readonly listeners = new Set<() => void>()
  private readonly pin = new Map<string, Fields>()
  private readonly watched = new Map<string, number>()
  private readonly personal = new Map<string, Fields>()
  private readonly stored: Fields
  private closed = false
  private version = 0
  private pending?: Promise<void>
  private delay?: ReturnType<typeof setTimeout>

  constructor(
    private readonly generation: number,
    stored: Fields,
    private write: Write,
    private notifyError?: (err: Error) => void,
  ) {
    this.stored = { ...stored }
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  getVersion = () => this.version
  private changed() {
    ++this.version
    for (const fn of this.listeners) fn()
  }
  raw(key: string) {
    return Object.hasOwn(this.stored, key) ? this.stored[key] : undefined
  }
  local(key: string) {
    return this.open.get(key)?.value
  }
  conflict(key: string) {
    return !!this.open.get(key)?.failure
  }
  conflicts() {
    return Array.from(this.open.keys()).filter((key) => this.conflict(key))
  }
  dirty() {
    return this.open.size > 0
  }
  reload(key: string) {
    if (!this.open.get(key)?.writing) {
      this.open.delete(key)
      this.personal.delete(key)
      if (this.pin.has(key)) this.pin.set(key, parseFields(this.raw(key) ?? '{}'))
      this.changed()
    }
  }
  watch(key: string, initial?: Fields) {
    if (initial) this.pin.set(key, initial)
    this.watched.set(key, (this.watched.get(key) ?? 0) + 1)
    return () => {
      const count = this.watched.get(key) ?? 1
      if (count > 1) this.watched.set(key, count - 1)
      else {
        this.watched.delete(key)
        this.personal.delete(key)
        this.pin.delete(key)
        if (this.open.get(key)?.passive) {
          this.open.delete(key)
          this.changed()
        }
      }
    }
  }
  own(values: Fields) {
    const renew = [...this.pin.keys()].filter((key) => this.raw(key) !== values[key])
    for (const key of renew) this.pin.delete(key)
    for (const key of this.personal.keys()) {
      if (this.raw(key) !== values[key]) this.personal.delete(key)
    }
    this.receive(values)
    for (const key of renew) this.pin.set(key, parseFields(values[key] ?? '{}'))
  }
  receive(values: Fields) {
    let changed = false
    const keys = new Set([...Object.keys(values), ...Object.keys(this.stored)])
    for (const key of keys) {
      const next = Object.hasOwn(values, key) ? values[key] : undefined
      if (this.raw(key) === next) continue
      const active = this.open.get(key)
      if (active?.passive && next === active.previous) {
        this.open.delete(key)
        if (next === undefined) delete this.stored[key]
        else this.stored[key] = next
        changed = true
        continue
      }
      const pinned = this.pin.get(key)
      const mine = this.personal.get(key)
      if ((mine || pinned) && !this.open.has(key)) {
        this.open.set(key, { value: mine ?? pinned!, previous: this.raw(key), passive: !mine })
      }
      const current = this.open.get(key)
      if (
        current &&
        (!current.writing || next !== current.writing) &&
        next !== current.previous
      ) {
        current.failure = new Error('另一页面已修改此草稿。本页输入已保留，请先核对。')
      }
      if (next === undefined) delete this.stored[key]
      else this.stored[key] = next
      changed = true
    }
    if (changed) this.changed()
  }
  close() {
    this.closed = true
    clearTimeout(this.delay)
    this.notifyError = undefined
  }
  edit(key: string, value: Fields, editedAt = Date.now()) {
    if (this.closed) return
    if (this.watched.has(key)) this.personal.set(key, value)
    const existing = this.open.get(key)
    if (existing) {
      // A pinned view became the player's own draft. Keep any conflict
      // until the user chooses which version to read.
      existing.value = value
      existing.editedAt = editedAt
      delete existing.passive
    } else this.open.set(key, { value, previous: this.raw(key), editedAt })
    this.changed()
    clearTimeout(this.delay)
    this.delay = setTimeout(() => {
      void this.flush().catch(() => {})
    }, 120)
  }
  private async drain() {
    while (!this.closed) {
      const item = [...this.open].find(([, edit]) => !edit.failure)
      if (!item) break
      const [key, edit] = item
      const value = edit.value
      const encoded = JSON.stringify(value)
      edit.writing = encoded
      try {
        await this.write(this.generation, key, edit.previous, encoded)
        if (!edit.failure) {
          this.stored[key] = encoded
          edit.previous = encoded
          if (edit.value === value) this.open.delete(key)
        }
      } catch (error) {
        edit.failure = error instanceof Error ? error : Error('草稿未保存，请核对存储空间。')
        this.notifyError?.(edit.failure)
      } finally {
        delete edit.writing
        this.changed()
      }
    }
    for (const edit of this.open.values()) if (edit.failure) throw edit.failure
  }
  pendingEdits() {
    return [...this.open]
      .filter(([, e]) => !e.passive)
      .map(([key, e]) => ({ key, previous: e.previous, value: e.value, editedAt: e.editedAt }))
  }
  resume(key: string, value: Fields, previous?: string, editedAt?: number) {
    if (this.raw(key) === JSON.stringify(value)) return
    this.edit(key, value, editedAt)
    if (this.raw(key) !== previous) {
      this.open.set(key, {
        value,
        previous,
        editedAt,
        failure: new Error('另一页面已保存其他输入，请核对后再继续。'),
      })
      this.changed()
    }
  }
  async flush() {
    if (this.closed) throw Error('已离开原档位，请重新打开。')
    clearTimeout(this.delay)
    if (!this.pending)
      this.pending = this.drain().finally(() => {
        this.pending = undefined
      })
    await this.pending
    if (this.open.size) await this.flush()
  }
}
