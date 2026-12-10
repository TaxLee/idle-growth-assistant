import { hasCalculatorReading } from '../../domain/calculatorMeasurement'
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { repeatedOffsets, wallTime } from '../../domain/historyTime'
import type { HistoryRecord, Observation } from '../../domain/history'
import { segmentCycles } from '../../domain/cycles'
import {
  rebirthLevelDetails,
  type BoundaryRecord,
} from '../../domain/rebirthLevel'
import { sameTimeRecords, type RecordPosition } from '../../domain/recordOrder'
import { saveRecord } from '../../storage/history'
import {
  buildRecord,
  changeConfirmation,
  displayValue,
  draftTime,
  initialDraft,
  type EditorRequest,
  type RecordDraft,
  type Snapshot,
} from './recordForm'

import { useWorkspace } from '../../app/useWorkspace'
import { playerDatabase, useSlot } from '../../app/useSlot'
import {
  clearFields,
  entryKeys,
  type WorkspaceData,
  type WorkspacePatch,
} from '../../storage/workspace'

import { availableZones, zoneLabels } from '../../format/timeZones'
function liveClock(at: number, zone: string) {
  return wallTime(at, zone).slice(0, 16)
}

function resumedDraft(
  values: WorkspaceData,
  request: EditorRequest,
  zone: string,
  history: Snapshot,
) {
  const draft = initialDraft(request, zone, Date.now())
  if (request.existing) {
    const boundary = rebirthLevelDetails(
      segmentCycles(history.observations, history.events),
      history.events,
      request.existing.id,
    )
    draft.finalLevel = boundary?.answer ?? ''
  }
  const matches =
    !!values['entry.id'] &&
    values['entry.kind'] === request.kind &&
    values['entry.existing'] === request.existing?.id &&
    values['entry.reset'] === request.reset?.id
  if (matches) {
    for (const key of Object.keys(draft) as (keyof RecordDraft)[]) {
      // Old level forms had a dormant blank finalLevel field reserved for event drafts.
      if (key === 'finalLevel' && values['entry.dayOnly'] !== undefined)
        continue
      const value = values[`entry.${key}`]
      if (value === undefined) continue
      draft[key] = value
    }
  }
  const autoTime = matches
    ? values['entry.autoTime'] === '1'
    : !request.existing && !request.reset
  if (autoTime) {
    draft.instant = liveClock(Date.now(), zone)
  }
  return {
    draft,
    autoTime,
    position: matches ? values['entry.position'] : undefined,
    id: (matches && values['entry.id']) || crypto.randomUUID(),
  }
}

interface Props {
  history: Snapshot
  request: EditorRequest
  routeSearch?: string
  resumeDraft?: boolean
  focus: boolean
  quickLevel?: boolean
  onCancelEdit?: () => void
  onOpen: (request: EditorRequest) => void
  onDiscardAndOpen?: (request: EditorRequest) => void
  onSaved: (row: HistoryRecord) => void
}

function defaultSlot(
  request: EditorRequest,
  peers: HistoryRecord[],
  keep: boolean,
) {
  if (keep) return 'keep'
  const reset = request.reset
  if (reset && peers.some((r) => r.id === reset.id)) return reset.id
  return 'last'
}

interface Confirmation {
  row: BoundaryRecord
  position: RecordPosition
  revision: number
  message: string
}

export function RecordEditor({
  history,
  resumeDraft = true,
  routeSearch = '',
  quickLevel = false,
  request,
  focus,
  onOpen,
  onCancelEdit,
  onDiscardAndOpen = onOpen,
  onSaved,
}: Props) {
  const { values, write } = useWorkspace()
  const activeSlot = useSlot()
  const [initialZone] = useState(() =>
    resumeDraft &&
    values['entry.kind'] === request.kind &&
    values['entry.existing'] === request.existing?.id &&
    values['entry.reset'] === request.reset?.id
      ? (values['entry.zone'] ?? history.settings.timeZone)
      : (request.existing?.time.timeZone ??
        request.reset?.time.timeZone ??
        history.settings.timeZone),
  )
  const [initial] = useState(() =>
    resumedDraft(resumeDraft ? values : {}, request, initialZone, history),
  )
  const [autoTime, setAutoTime] = useState(initial.autoTime)
  const [draft, setDraft] = useState(initial.draft)
  const zone = draft.zoneOverride || initialZone
  const id = initial.id
  const [position, setPosition] = useState(initial.position)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [overlap, setOverlap] = useState<{
    row: Observation
    peers: Observation[]
    revision: number
    position: RecordPosition
  }>()
  const [confirmation, setConfirmation] = useState<Confirmation>()
  useEffect(() => {
    if (!autoTime || confirmation) return
    function refresh() {
      const instant = liveClock(Date.now(), zone)
      setDraft((d) => (d.instant === instant ? d : { ...d, instant }))
    }
    const interval = window.setInterval(refresh, 10000)
    window.addEventListener('focus', refresh)
    return () => {
      window.clearInterval(interval)
      window.removeEventListener('focus', refresh)
    }
  }, [autoTime, confirmation, request.kind, zone])
  const first = useRef<HTMLInputElement>(null)
  const existingId = request.existing?.id
  useEffect(() => {
    if (!focus) return
    const input = first.current
    input?.focus()
    if (request.kind === 'level' && existingId) first.current?.select()
  }, [focus, request.kind, existingId])
  const repeated = useMemo(
    () => repeatedOffsets(draft.instant, zone),
    [draft.instant, zone],
  )
  const baseRevision = request.revision ?? history.revision
  const stale =
    baseRevision !== history.revision ||
    (confirmation !== undefined && confirmation.revision !== history.revision)
  const all = useMemo(
    () => [...history.observations, ...history.events],
    [history],
  )
  let timestamp: number | undefined
  try {
    const time = draftTime(draft, request, zone)
    timestamp = time.timestamp
  } catch {
    /* Incomplete input is validated on submit. */
  }
  const peers = useMemo(
    () =>
      timestamp === undefined
        ? []
        : sameTimeRecords(all, timestamp, request.existing?.id),
    [all, timestamp, request.existing?.id],
  )
  const original = request.existing
  const keep = !!original && original.time.timestamp === timestamp
  const slot = position ?? defaultSlot(request, peers, keep)
  function saveDraft(
    next: RecordDraft,
    automatic: boolean,
    slot: string | undefined,
  ) {
    const patch: WorkspacePatch = {
      ...(values['entry.dayOnly'] !== undefined && clearFields(entryKeys)),
      'entry.kind': request.kind,
      'entry.route': routeSearch,
      'entry.id': id,
      'entry.zone': next.zoneOverride || zone,
      'entry.existing': request.existing?.id ?? null,
      'entry.reset': request.reset?.id ?? null,
      'entry.revision': String(baseRevision),
      'entry.autoTime': automatic ? '1' : '0',
      'entry.position': slot ?? null,
    }
    for (const key of Object.keys(next) as (keyof RecordDraft)[]) {
      patch[`entry.${key}`] = next[key]
    }
    write(patch)
  }
  function change<K extends keyof RecordDraft>(key: K, value: RecordDraft[K]) {
    const next = { ...draft, [key]: value }
    if (key === 'instant') next.offset = ''
    const timeChanged = key === 'instant' || key === 'offset'
    saveDraft(
      next,
      autoTime && !timeChanged,
      timeChanged ? undefined : position,
    )
    setDraft(next)
    setOverlap(undefined)
    setConfirmation(undefined)
    setError('')
    if (timeChanged) {
      setPosition(undefined)
      setAutoTime(false)
    }
  }
  async function persist(
    row: BoundaryRecord,
    placement: RecordPosition,
    revision: number,
    asOf: number,
    mode: 'edit' | 'create' = original ? 'edit' : 'create',
  ) {
    setBusy(true)
    try {
      const saved = await saveRecord(
        row,
        {
          mode,
          position: placement,
          expectedRevision: revision,
          draftId: id,
          asOf,
        },
        playerDatabase(activeSlot),
      )
      onSaved(saved)
    } catch (problem) {
      setError(
        problem instanceof Error
          ? problem.message
          : '保存失败，请检查站点存储后重试。',
      )
    } finally {
      setBusy(false)
    }
  }
  function submit(event: FormEvent, asOf: number) {
    event.preventDefault()
    if (busy || stale) return
    setError('')
    if (confirmation) {
      void persist(
        confirmation.row,
        confirmation.position,
        confirmation.revision,
        asOf,
      )
      return
    }
    try {
      const automaticTime = autoTime
        ? {
            precision: 'minute' as const,
            timestamp: Math.floor(asOf / 60000) * 60000,
            timeZone: zone,
          }
        : undefined
      const row = buildRecord(draft, request, zone, id, automaticTime)
      let submittedSlot = slot
      if (automaticTime && automaticTime.timestamp !== timestamp) {
        const instant = liveClock(automaticTime.timestamp, zone)
        setDraft((previous) => ({
          ...previous,
          instant,
        }))
        submittedSlot = defaultSlot(
          request,
          sameTimeRecords(all, automaticTime.timestamp),
          false,
        )
      }
      const placement: RecordPosition =
        submittedSlot === 'keep' || submittedSlot === 'last'
          ? submittedSlot
          : { beforeId: submittedSlot }
      if (!original && 'level' in row) {
        const peers = history.observations.filter(
          (o) =>
            (row.level === '1' || o.sourceFileId || hasCalculatorReading(o)) &&
            o.level === row.level &&
            o.time.timestamp === row.time.timestamp,
        )
        if (peers.length) {
          setOverlap({
            row,
            peers,
            revision: baseRevision,
            position: placement,
          })
          return
        }
      }
      const message = changeConfirmation(row, all, placement)
      if (message)
        setConfirmation({
          row,
          position: placement,
          revision: baseRevision,
          message,
        })
      else void persist(row, placement, baseRevision, asOf)
    } catch (problem) {
      setError(
        problem instanceof Error ? problem.message : '输入无效，请核对记录。',
      )
    }
  }
  function reload() {
    const latest = original && all.find((r) => r.id === original.id)
    onDiscardAndOpen(
      latest && ('level' in latest || latest.type === 'rebirth')
        ? { kind: request.kind, existing: latest, revision: history.revision }
        : { kind: request.kind },
    )
  }
  const button = confirmation ? '仍然保存' : original ? '保存修改' : '保存等级'
  const timeFields = (
    <label>
      记录时间
      <input
        type="datetime-local"
        step="1"
        value={draft.instant}
        onChange={(e) => change('instant', e.target.value)}
      />
    </label>
  )
  function cancel() {
    if (original && onCancelEdit) onCancelEdit()
    else if (original || request.reset) onDiscardAndOpen({ kind: 'level' })
    else setConfirmation(undefined)
  }
  const actions = (
    <>
      {overlap && (
        <fieldset>
          <legend>同一时刻已有相同等级</legend>
          {overlap.peers.map((peer) => (
            <button
              type="button"
              key={peer.id}
              onClick={() =>
                void persist(
                  {
                    ...peer,
                    ...(overlap.row.note && { note: overlap.row.note }),
                  },
                  'keep',
                  overlap.revision,
                  Date.now(),
                  'edit',
                )
              }
            >
              对应已有记录 · {displayValue(peer)} · 顺序 {peer.sequence}
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              const message = changeConfirmation(
                overlap.row,
                all,
                overlap.position,
              )
              if (message) setConfirmation({ ...overlap, message })
              else
                void persist(
                  overlap.row,
                  overlap.position,
                  overlap.revision,
                  Date.now(),
                )
              setOverlap(undefined)
            }}
          >
            独立记录，保留两条
          </button>
          <button
            type="button"
            className="secondary"
            onClick={() => setOverlap(undefined)}
          >
            取消匹配
          </button>
        </fieldset>
      )}
      {confirmation && (
        <p role="status" className="my-3 wrap-anywhere text-sky-200">
          {confirmation.message}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {stale && (
        <p role="alert">
          本地历史已更改，请重新载入表单核对。
          <button type="button" className="secondary" onClick={reload}>
            重新载入表单
          </button>
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="submit" disabled={stale || !!overlap}>
          {button}
        </button>
        {(original || confirmation || request.reset) && (
          <button type="button" className="secondary" onClick={cancel}>
            取消{original ? '编辑' : confirmation ? '预览' : '补记'}
          </button>
        )}
      </div>
    </>
  )
  return (
    <section
      className="mist-warm-panel history-panel scroll-mt-4"
      id="entry"
      aria-labelledby="entry-title"
    >
      <h2 id="entry-title" tabIndex={-1}>
        {original ? '编辑等级记录' : '记录等级'}
      </h2>
      <form onSubmit={(e) => submit(e, Date.now())} noValidate>
        <fieldset disabled={busy}>
          <label>
            等级
            <input
              ref={first}
              required
              inputMode="numeric"
              enterKeyHint="done"
              value={draft.level}
              readOnly={!!original && 'type' in original}
              onChange={(e) => change('level', e.target.value)}
              placeholder="例如 1,000,000级"
            />
          </label>
          {/^0*1(?:级)?$/.test(draft.level.replaceAll(/\s/g, '')) &&
            (original && ('type' in original || original.level === '1') ? (
              <label>
                转生前等级（选填）
                <input
                  inputMode="numeric"
                  value={draft.finalLevel}
                  onChange={(e) => change('finalLevel', e.target.value)}
                  placeholder="留空时按上轮记录估计"
                />
              </label>
            ) : (
              <p className="text-sm text-sky-200">1 级将开启新一轮。</p>
            ))}
          {quickLevel && actions}
          {timeFields}
          <details className="entry-options">
            <summary>选择时区</summary>
            <label>
              记录时区
              <select
                value={zone}
                onChange={(e) => {
                  const nextZone = e.target.value
                  const next = { ...draft, zoneOverride: nextZone, offset: '' }
                  if (autoTime) {
                    next.instant = liveClock(Date.now(), nextZone)
                  }
                  saveDraft(next, autoTime, undefined)
                  setPosition(undefined)
                  setDraft(next)
                  setConfirmation(undefined)
                  setError('')
                }}
              >
                {[
                  ...new Set([
                    zone,
                    ...Object.keys(zoneLabels).filter((z) => z !== 'Etc/GMT-8'),
                    ...availableZones,
                  ]),
                ].map((z) => (
                  <option key={z} value={z}>
                    {zoneLabels[z] ?? z}
                  </option>
                ))}
              </select>
            </label>
            {draft.instant && repeated && (
              <label>
                重复时刻
                <select
                  value={draft.offset}
                  onChange={(e) => change('offset', e.target.value)}
                >
                  <option value="">请选择</option>
                  {repeated.map((offset, i) => (
                    <option key={offset} value={offset}>
                      {i === 0 ? '第一次' : '第二次'}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </details>
          {peers.length > 0 && (
            <label>
              同一时刻的记录顺序
              <select
                value={slot}
                onChange={(e) => {
                  setAutoTime(false)
                  saveDraft(draft, false, e.target.value)
                  setPosition(e.target.value)
                  setConfirmation(undefined)
                }}
              >
                {keep && <option value="keep">保持原顺序</option>}
                {peers.map((r, i) => (
                  <option key={r.id} value={r.id}>
                    在第 {i + 1} 条「{displayValue(r)}」之前
                  </option>
                ))}
                <option value="last">排在这些记录之后</option>
              </select>
            </label>
          )}
          <label>
            备注（可选）
            <textarea
              rows={2}
              value={draft.note}
              onChange={(e) => change('note', e.target.value)}
            />
          </label>
          {!quickLevel && actions}
        </fieldset>
      </form>
    </section>
  )
}
