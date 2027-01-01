import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import {
  type Slot,
  type Snapshot,
  type Timeline,
  type Journal,
  type Entry,
} from '../domain/model'
import type { Command, Change } from '../domain/actions'
import { timelineSnapshot, type TimelineSnapshot } from '../domain/timeline'
import { openSlot, type Store, type Replacement } from '../storage/store'
import { connectDrafts, initialSlot, remember } from './session'
import { DraftQueue, readFields } from './drafts'
import { assertRevision, commitFacts, addEntry, type Guard } from './transaction'
import { problem } from './files'
import { protect } from '../offline/client'
export { readFields }
type Fields = Record<string, string>
type Message = (text: string, bad?: boolean) => void
type Handlers = {
  flash: Message
  switchSlot: (slot: Slot) => Promise<void>
  tutorial: (kind: 'tour' | 'practice') => void
}
interface Context extends Handlers {
  snapshot: Snapshot
  data: Journal
  line: Timeline
  // Stable between timeline changes. Use only when the exact clock is irrelevant.
  structure?: Timeline
  asOf: number
  drafts: DraftQueue
  previousInputs?: Ready['editors']['previousInputs']
  slot: Slot
  busy: boolean
  flush: (previous?: Snapshot) => Promise<Snapshot>
  markBackup: (expected: Snapshot) => Promise<void>
  save: (cmd: Command, expected?: Snapshot, guard?: Guard) => Promise<Change>
  batch: (cmds: Command[], expected?: Snapshot, guard?: Guard) => Promise<Change[]>
  record: (entry: Entry, expected?: Snapshot) => Promise<void>
  run: (
    expected: Snapshot,
    mutate: (data: Journal) => void,
    options?: Replacement,
  ) => Promise<Snapshot>
}
const Current = createContext<Context | null>(null)
export function useApp() {
  const state = useContext(Current)
  if (!state) throw Error('本机档位尚未打开。')
  return state
}

export function useFields(key: string, defaults: Fields = {}) {
  const { data, drafts } = useApp()
  useSyncExternalStore(drafts.subscribe, drafts.getVersion)
  const [initial] = useState(() => readFields(data, key))
  useEffect(
    () => drafts.watch(key, key === 'record' || key === 'calculatorEdit' ? initial : undefined),
    [drafts, key, initial],
  )
  const raw = drafts.raw(key)
  const local = drafts.local(key)
  const base = useMemo(() => {
    if (local) return local
    return readFields(
      { workspace: data.workspace, drafts: raw === undefined ? {} : { [key]: raw } },
      key,
    )
  }, [data, key, raw, local])
  const fields = { ...defaults, ...base }
  const replace = useCallback((value: Fields) => drafts.edit(key, value), [drafts, key])
  const patch = (values: Fields) => replace({ ...fields, ...drafts.local(key), ...values })
  return {
    fields,
    replace,
    patch,
    set: (k: string, value: string) => patch({ [k]: value }),
    conflict: drafts.conflict(key),
    reload: () => drafts.reload(key),
  }
}

interface Ready {
  view: TimelineSnapshot
  structure: Timeline
  store: Store
  snapshot: Snapshot
  editors: ReturnType<typeof connectDrafts>
}
type Owner = {
  change: (slot: Slot) => void
  flash: Message
  tutorial: Handlers['tutorial']
  children: ReactNode
}
function CurrentSlot({
  ready,
  change,
  flash,
  tutorial,
  children,
  publish,
}: Owner & { ready: Ready; publish: (s: Snapshot) => void }) {
  const {
    snapshot,
    store,
    editors: { queue: drafts },
  } = ready
  const { data, slot } = snapshot
  const { line } = ready.view
  const [busy, setBusy] = useState(false)
  const working = useRef(false)
  const active = useRef(true)
  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])
  useSyncExternalStore(drafts.subscribe, drafts.getVersion)
  const conflicts = drafts.conflicts()
  const flush = useCallback(
    async (previous?: Snapshot) => {
      await drafts.flush()
      if (!active.current) throw Error('已离开原档位，请重新打开。')
      const value = await store.read(previous, 'readonly')
      if (value.generation !== snapshot.generation) throw Error('此档已经重置，请重新核对。')
      drafts.receive(value.data.drafts)
      if (drafts.conflicts().length) throw Error('当前草稿与另一页面冲突，请先核对输入。')
      return value
    },
    [drafts, store, snapshot.generation],
  )

  const accept = useCallback(
    async <T,>(fn: (current: Snapshot) => Promise<T>, checkedBackup?: Snapshot) => {
      if (!active.current) throw Error('已切换档位，请重新核对。')
      if (working.current) throw Error('上一项操作正在保存，请稍候。')
      const done = protect('本机写入')
      working.current = true
      setBusy(true)
      let success = false
      try {
        const current = await flush(checkedBackup)
        const result = await fn(current)
        success = true
        return result
      } finally {
        working.current = false
        setBusy(false)
        done(success)
      }
    },
    [flush],
  )
  const switchSlot = useCallback(
    (target: Slot) =>
      accept(async () => {
        if (target !== slot) change(target)
      }),
    [accept, change, slot],
  )
  const markBackup = useCallback<Context['markBackup']>(
    (expected) =>
      accept(async (latest) => {
        assertRevision(expected, latest)
        const receipt = await store.markBackup(expected, Date.now())
        publish({ ...receipt, data: latest.data })
      }, expected),
    [store, accept, publish],
  )
  const run = useCallback<Context['run']>(
    (expected, mutate, options) =>
      accept(async (latest) => {
        assertRevision(expected, latest)
        const value = await store.commit(expected, mutate, Date.now(), options)
        publish(value)
        return value
      }),
    [store, accept, publish],
  )
  const batch = useCallback<Context['batch']>(
    (commands, expected = snapshot, guard) =>
      accept(async (latest) => {
        assertRevision(expected, latest)
        if (
          typeof guard === 'string' &&
          expected.data.drafts[guard] !== latest.data.drafts[guard]
        )
          throw Error('草稿已变化，请核对后重新保存。')
        const { next, changes } = await commitFacts(store, latest, commands, Date.now(), guard)
        publish(next)
        return changes
      }),
    [store, accept, snapshot, publish],
  )
  const save = useCallback<Context['save']>(
    async (cmd, expected, guard) => (await batch([cmd], expected, guard))[0],
    [batch],
  )
  const record = useCallback<Context['record']>(
    async (entry, expected = snapshot) => {
      await run(expected, (d) => addEntry(d, entry))
    },
    [snapshot, run],
  )
  const value: Context = {
    snapshot,
    data,
    drafts,
    previousInputs: ready.editors.previousInputs,
    slot,
    asOf: line.asOf,
    structure: ready.structure,
    line,
    busy,
    flash,
    tutorial,
    run,
    switchSlot,
    save,
    batch,
    record,
    markBackup,
    flush,
  }
  return (
    <Current.Provider value={value}>
      {conflicts.length > 0 && (
        <aside role="alert" className="conflict row">
          <span>另一页面更新了草稿。本页输入已保留，核对后可放弃本页更改。</span>
          <button type="button" onClick={() => conflicts.forEach((k) => drafts.reload(k))}>
            读取最新草稿
          </button>
        </aside>
      )}
      {children}
    </Current.Provider>
  )
}

function Connection({ slot, ...props }: Owner & { slot: Slot }) {
  const [ready, setReady] = useState<Ready>()
  const [issue, setIssue] = useState('')
  const publishRef = useRef<(s: Snapshot, own: boolean) => void>(() => {})
  const publish = useCallback((s: Snapshot) => publishRef.current(s, true), [])
  const { flash } = props
  useEffect(() => {
    let open = true
    let current: Ready | undefined
    const store = openSlot(slot)
    function derive(s: Snapshot) {
      const previous = current?.snapshot.generation === s.generation ? current.view : undefined
      // The very first render of a new revision must see the clock sampled for
      // that revision. Frozen diagnostics may deliberately ignore later ticks.
      const sameRevision = current?.snapshot.revision === s.revision
      const view = timelineSnapshot(
        s.data,
        previous && sameRevision ? previous.line.asOf : Date.now(),
        previous,
      )
      return {
        view,
        structure:
          current && previous?.line.points === view.line.points ? current.structure : view.line,
      }
    }
    const receive = (s: Snapshot, own = false) => {
      if (!open || s.slot !== slot) return
      if (
        current &&
        (s.generation < current.snapshot.generation ||
          s.revision < current.snapshot.revision ||
          (s.generation === current.snapshot.generation &&
            s.revision === current.snapshot.revision &&
            (s.editRevision ?? 0) < (current.snapshot.editRevision ?? 0)))
      )
        return
      if (!current || s.generation !== current.snapshot.generation) {
        const previous = current?.editors.close()
        const editors = connectDrafts(s, store, (e) => flash(problem(e), true), previous)
        if (current && !own && !editors.previousInputs) {
          flash(
            s.restoredFrom === s.generation - 1
              ? '另一页面已恢复本档，已打开最新内容。'
              : '另一页面已重置本档，已打开最新内容。',
            true,
          )
        }
        current = { snapshot: s, store, editors, ...derive(s) }
      } else {
        const q = current.editors.queue
        if (own) q.own(s.data.drafts)
        else q.receive(s.data.drafts)
        current = { ...current, snapshot: s, ...derive(s) }
      }
      setReady(current)
    }
    const tick = () => {
      if (!current || document.hidden || !open) return
      const view = timelineSnapshot(current.snapshot.data, Date.now(), current.view)
      if (view === current.view) return
      const structure =
        view.line.points === current.view.line.points ? current.structure : view.line
      current = { ...current, view, structure }
      setReady(current)
    }
    const handle = setInterval(tick, 30000)
    document.addEventListener('visibilitychange', tick)
    window.addEventListener('pageshow', tick)
    publishRef.current = receive
    const stop = store.subscribe(receive, (e) => setIssue(problem(e)))
    remember(slot)
    return () => {
      open = false
      clearInterval(handle)
      document.removeEventListener('visibilitychange', tick)
      window.removeEventListener('pageshow', tick)
      stop()
      current?.editors.close()
      store.close()
    }
  }, [slot, flash])
  if (issue)
    return (
      <main className="splash">
        <h1>暂时无法打开档位 {slot}</h1>
        <p role="alert">{issue}</p>
        <p>请保留本站数据，检查浏览器的本地存储权限。</p>
        <button onClick={() => location.reload()}>重新打开</button>
        {(['1', '2', '3'] as const)
          .filter((i) => i !== slot)
          .map((i) => (
            <button key={i} onClick={() => props.change(i)}>
              档位 {i}
            </button>
          ))}
      </main>
    )
  if (!ready)
    return (
      <main className="splash" role="status">
        正在打开档位 {slot}…
      </main>
    )
  return (
    <CurrentSlot {...props} ready={ready} publish={publish} key={ready.snapshot.generation} />
  )
}

export function Session({
  children,
  tutorial,
}: {
  children: ReactNode
  tutorial: Handlers['tutorial']
}) {
  const [slot, change] = useState(initialSlot)
  const [notice, setNotice] = useState<{ text: string; bad: boolean }>()
  const flash = useCallback<Message>((text, bad = false) => setNotice({ text, bad }), [])
  useEffect(() => {
    if (!notice) return
    const id = setTimeout(() => setNotice(undefined), notice.bad ? 9500 : 4500)
    return () => clearTimeout(id)
  }, [notice])
  return (
    <>
      <Connection slot={slot} key={slot} change={change} flash={flash} tutorial={tutorial}>
        {children}
      </Connection>
      {notice && (
        <div
          className={'toast' + (notice.bad ? ' alert' : '')}
          role={notice.bad ? 'alert' : 'status'}
        >
          {notice.text}
          <button onClick={() => setNotice(undefined)} aria-label="关闭提示">
            ×
          </button>
        </div>
      )}
    </>
  )
}
