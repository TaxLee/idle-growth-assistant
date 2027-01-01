import Dexie, { type Transaction, type Table } from 'dexie'
import { blank, type Journal, type Snapshot, type Slot } from '../domain/model'

import { isStaged, receiptPage, shareable } from './prepare'

export class DatabaseStateError extends Error {}

export function dbName(slot: Slot) {
  if (slot !== '1' && slot !== '2' && slot !== '3') throw Error('请选择有效档位。')
  return 'infinite-growth-journal-v2-slot-' + slot
}

type Head = Omit<Snapshot, 'slot' | 'data'>
type Body = Omit<Journal, 'drafts'>
type Page = { index: number; count: number; body: Body }

// Large journals are split by position, not ID. This preserves receipt and
// source order, and avoids one huge IndexedDB value for a long history.
const blocks = [
  ['observations', 4096],
  ['events', 4096],
  ['deletions', 4096],
  ['aliases', 4096],
  ['balances', 1024],
  ['sources', 8],
  ['planTrials', 128],
  ['forecastChecks', 128],
  ['validationRuns', receiptPage],
  ['entries', 128],
] as const

export function splitJournal(data: Journal) {
  const { drafts, ...body } = data
  return { drafts, body }
}

// A private copy of committed pages. Only deeply frozen values may be
// shared with a subscriber. Mutations and receipts always use separate rows.
export type Content = { pages: Page[]; body: Body }

function join(pages: Page[]): Content {
  if (
    !pages.length ||
    pages.some((page, index) => page.index !== index || page.count !== pages.length)
  ) {
    throw new DatabaseStateError('本档历史不完整，请检查存档。')
  }
  if (pages.length === 1) return { pages, body: pages[0].body }
  const body = { ...pages[0].body }
  for (const [key] of blocks) {
    const rows: unknown[] = body[key].slice()
    for (let i = 1; i < pages.length; ++i) rows.push(...pages[i].body[key])
    Object.assign(body, { [key]: rows })
  }
  return { pages, body }
}

export async function readContent(table: Table<Page, number>, live = false) {
  if (!live) return join(await table.toArray())
  // On a cold read for the UI, validate page order in join as usual, but
  // freeze cumulative input prefixes as each IndexedDB cursor result arrives.
  // Only the private values in this read transaction may be frozen.
  const pages: Page[] = []
  await table.each((page) => {
    shareable(page.body.validationRuns)
    pages.push(page)
  })
  return join(pages)
}

// Unlike JSON equality this also checks the presence and order of optional
// properties. Always rewrite unfamiliar structured values and cyclic graphs.
function identical(a: unknown, b: unknown, depth = 0): boolean {
  if (Object.is(a, b)) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || depth > 48) return false
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false
  } else if (
    Object.getPrototypeOf(a) !== Object.prototype ||
    Object.getPrototypeOf(b) !== Object.prototype
  ) {
    return false
  }
  const keys = Object.keys(a)
  const other = Object.keys(b)
  if (keys.length !== other.length) return false
  for (let i = 0; i < keys.length; ++i) {
    const key = keys[i]
    if (key !== other[i] || !identical(Reflect.get(a, key), Reflect.get(b, key), depth + 1))
      return false
  }
  return true
}

const evidence = ['validationRuns', 'planTrials', 'forecastChecks'] as const
type JournalView = { previous?: Journal; live?: boolean; readonlyEvidence?: boolean }

// Most reads only check the revision and drafts. Copy each history collection
// on first access. On save the untouched fields still refer to private rows,
// so an in-place edit can never change the basis of comparison.
export function journal(
  content: Content,
  drafts: Journal['drafts'],
  options: JournalView = {},
) {
  const { previous, live, readonlyEvidence } = options
  const source = content.body
  const data: Journal = { ...source, drafts }
  const lazy = new Map<string, () => unknown>()

  function detach(key: keyof Body) {
    const value = source[key]
    // Hold the candidate itself, never a chain of prior lazy journals.
    const prior = previous?.[key]
    const set = (copy: unknown) => {
      Object.defineProperty(data, key, {
        value: copy,
        writable: true,
        configurable: true,
        enumerable: true,
      })
      return copy
    }
    const get = () => set(identical(value, prior) ? prior : structuredClone(value))
    if (!Array.isArray(value) || !value.length) {
      get()
      return
    }
    lazy.set(key, get)
    Object.defineProperty(data, key, { get, set, enumerable: true, configurable: true })
  }

  for (const key of Object.keys(source) as (keyof Body)[]) {
    const value = source[key]
    if (!value || typeof value !== 'object') continue
    if (live && shareable(value)) continue
    if (readonlyEvidence && evidence.some((k) => k === key)) {
      if (!shareable(value)) throw new DatabaseStateError('旧版预测凭据异常，请检查存档。')
      continue
    }
    detach(key)
  }
  function body() {
    // Fact commands may inspect previous forecasts but never replace them.
    // Give the caller its own mutable copies on receipt, just like read().
    if (readonlyEvidence)
      for (const key of evidence) {
        if (data[key] !== source[key]) throw Error('录入时不能更改旧版预测凭据。')
        detach(key)
      }
    const fields = Object.keys(data).filter((key) => key !== 'drafts')
    return Object.fromEntries(
      fields.map((key) => {
        const slot =
          lazy.has(key) && Object.getOwnPropertyDescriptor(data, key)?.get === lazy.get(key)
            ? source
            : data
        return [key, Reflect.get(slot, key)]
      }),
    ) as Body
  }
  return { data, body }
}

export async function replaceContent(
  table: Table<Page, number>,
  body: Body,
  previous?: Content,
) {
  const pages = [{ ...body }]
  for (const [key, size] of blocks) {
    const rows = body[key]
    if (rows.length <= size) continue
    for (let start = 0; start < rows.length; start += size) {
      const target = (pages[start / size] ??= splitJournal(blank()).body)
      Object.assign(target, { [key]: rows.slice(start, start + size) })
    }
  }
  const next = pages.map((body, index) => ({ index, count: pages.length, body }))
  // Each old receipt can include every prior reading. Let the browser
  // serialize these pages one at a time, inside the same atomic transaction.
  // Only await IndexedDB operations here, never a timer or UI task.
  const dense = body.validationRuns.length > receiptPage
  // Every page records the total count. Resizing therefore writes all pages.
  if (!previous || previous.pages.length !== pages.length) {
    // Mutation callbacks may retain their arguments. Detach all mutable
    // pages before the first await, even if only the last page changes.
    const saved = dense && !isStaged(body) ? structuredClone(next) : next
    if (!previous) await table.clear()
    if (dense) {
      for (const page of saved) await table.put(page)
    } else await table.bulkPut(saved)
    if (previous && previous.pages.length > pages.length)
      await table.bulkDelete(previous.pages.slice(pages.length).map((page) => page.index))
    return dense ? join(saved) : undefined
  }
  const changed: Page[] = []
  const committed = previous.pages.slice()
  for (const page of next) {
    if (identical(page.body, previous.pages[page.index].body)) continue
    const copy = structuredClone(page)
    changed.push(copy)
    committed[page.index] = copy
  }
  if (dense) {
    for (const page of changed) await table.put(page)
  } else if (changed.length) await table.bulkPut(changed)
  return changed.length ? join(committed) : previous
}

async function initialize(tx: Transaction, header: Head, body: Body) {
  await replaceContent(tx.table<Page, number>('content'), body)
  await tx.table<Head, string>('control').put(header, 'main')
}

type LegacyState = {
  id: 'state'
  revision: number
  generation?: number
  settings: Journal['settings']
  aliases?: Journal['aliases']
  lastBackupGeneratedAt?: number
}
const legacyTables = [
  'observations',
  'events',
  'sources',
  'deletions',
  'workspace',
  'balances',
  'planTrials',
  'forecastChecks',
  'validationRuns',
] as const

export function checkCounters(head: Head) {
  for (const value of [head.generation, head.revision, head.editRevision ?? 0]) {
    if (!Number.isSafeInteger(value) || value < 0)
      throw new DatabaseStateError('本档版本号异常，请检查存档。')
  }
}

// Dexie exposes the old tables during the upgrade transaction, even tables
// removed by the new schema. A failure rolls back both the data and schema.
async function migrate(tx: Transaction) {
  const names = Array.from(tx.idbtrans.objectStoreNames)
  const recognized = new Set<string>([
    'control',
    'content',
    'edits',
    'metadata',
    ...legacyTables,
  ])
  if (
    names.some((name) => !recognized.has(name)) ||
    !['metadata', 'observations', 'events', 'sources'].every((name) => names.includes(name))
  ) {
    throw new DatabaseStateError('原有数据表无法识别，已取消迁移。')
  }
  const meta = await tx.table<LegacyState, string>('metadata').toArray()
  if (meta.length > 1 || (meta[0] && meta[0].id !== 'state'))
    throw new DatabaseStateError('档位信息异常，已取消迁移。')
  const prior = meta[0]
  const header: Head = {
    revision: prior ? prior.revision : 0,
    generation: prior?.generation ?? 0,
    ...(prior?.lastBackupGeneratedAt !== undefined && {
      backedUpAt: prior.lastBackupGeneratedAt,
    }),
  }
  checkCounters(header)
  function rows<K extends (typeof legacyTables)[number]>(key: K) {
    return names.includes(key) ? tx.table<Journal[K][number], string>(key).toArray() : []
  }
  const body: Body = {
    settings: prior ? prior.settings : blank().settings,
    aliases: prior?.aliases ?? [],
    observations: await rows('observations'),
    events: await rows('events'),
    sources: await rows('sources'),
    deletions: await rows('deletions'),
    workspace: await rows('workspace'),
    balances: await rows('balances'),
    planTrials: await rows('planTrials'),
    forecastChecks: await rows('forecastChecks'),
    validationRuns: await rows('validationRuns'),
    entries: [],
  }
  if (body.workspace.some((item) => item.id === 'entry.revision'))
    body.historyRevision = header.revision
  await initialize(tx, header, body)
}

export class JournalDatabase extends Dexie {
  declare control: Table<Head, string>
  declare content: Table<Page, number>
  declare edits: Table<Journal['drafts'], string>

  constructor(slot: Slot) {
    super(dbName(slot))
    this.version(8).stores({ control: '', content: 'index', edits: '' }).upgrade(migrate)
    this.on('populate', (tx) =>
      initialize(tx, { revision: 0, generation: 0 }, splitJournal(blank()).body),
    )
  }
}
