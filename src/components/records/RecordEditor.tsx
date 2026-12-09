import { RealmArtwork } from '../RealmArtwork'
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { repeatedOffsets, wallTime } from '../../domain/historyTime'
import type { HistoryRecord, Observation } from '../../domain/history'
import {
  canonicalRealmName,
  realmNames,
  realmParts,
  forgottenStages,
  forgottenRealm,
} from '../../domain/realms'
import { sameTimeRecords, type RecordPosition } from '../../domain/recordOrder'
import { saveRecord } from '../../storage/history'
import {
  buildRecord,
  changeConfirmation,
  displayValue,
  draftTime,
  initialDraft,
  kindLabels,
  type EditorRequest,
  type RecordDraft,
  type Snapshot,
} from './recordForm'

import { useWorkspace } from '../../app/useWorkspace'
import type { WorkspaceData, WorkspacePatch } from '../../storage/workspace'

import { availableZones, zoneLabels } from '../../format/timeZones'
function resumedDraft(
  values: WorkspaceData,
  request: EditorRequest,
  zone: string,
) {
  const draft = initialDraft(request, zone, Date.now())
  const matches =
    !!values['entry.id'] &&
    values['entry.kind'] === request.kind &&
    values['entry.existing'] === request.existing?.id &&
    values['entry.reset'] === request.reset?.id
  if (matches) {
    for (const key of Object.keys(draft) as (keyof RecordDraft)[]) {
      const value = values[`entry.${key}`]
      if (value === undefined) continue
      if (key === 'dayOnly') draft.dayOnly = value === '1'
      else draft[key] = value
    }
  }
  if (request.kind === 'realm' || request.kind === 'level')
    draft.name = canonicalRealmName(draft.name)
  const autoTime = matches
    ? values['entry.autoTime'] === '1'
    : !request.existing && !request.reset
  if (autoTime) {
    draft.instant = wallTime(Date.now(), zone).slice(0, 16)
    draft.day = draft.instant.slice(0, 10)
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
  onOpen: (request: EditorRequest) => void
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
  if (request.kind === 'rebirth') {
    const ones = peers.filter((r) => 'level' in r && r.level === '1')
    const suggested = ones.find((r) => r.id !== peers[0]?.id) ?? ones[0]
    if (suggested) return suggested.id
  }
  return 'last'
}

interface Confirmation {
  row: HistoryRecord
  position: RecordPosition
  revision: number
  message: string
}

export function RecordEditor({
  history,
  resumeDraft = true,
  routeSearch = '',
  request,
  focus,
  onOpen,
  onSaved,
}: Props) {
  const { values, write } = useWorkspace()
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
    resumedDraft(resumeDraft ? values : {}, request, initialZone),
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
      const instant = wallTime(Date.now(), zone).slice(0, 16)
      setDraft((d) =>
        d.instant === instant
          ? d
          : { ...d, instant, day: instant.slice(0, 10) },
      )
    }
    const interval = window.setInterval(refresh, 10000)
    window.addEventListener('focus', refresh)
    return () => {
      window.clearInterval(interval)
      window.removeEventListener('focus', refresh)
    }
  }, [autoTime, confirmation, zone])
  const first = useRef<HTMLInputElement>(null)
  const realmSelect = useRef<HTMLSelectElement>(null)
  useEffect(() => {
    if (focus) (first.current ?? realmSelect.current)?.focus()
  }, [focus])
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
    if (time.precision !== 'date') timestamp = time.timestamp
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
  const keep =
    !!original &&
    original.time.precision !== 'date' &&
    original.time.timestamp === timestamp
  const slot = position ?? defaultSlot(request, peers, keep)
  function saveDraft(
    next: RecordDraft,
    automatic: boolean,
    slot: string | undefined,
  ) {
    const patch: WorkspacePatch = {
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
      patch[`entry.${key}`] =
        key === 'dayOnly' ? (next.dayOnly ? '1' : '0') : next[key]
    }
    write(patch)
  }
  function change<K extends keyof RecordDraft>(key: K, value: RecordDraft[K]) {
    const next = { ...draft, [key]: value }
    if (key === 'instant' && next.instant) next.day = next.instant.slice(0, 10)
    if (key === 'dayOnly' && !value && next.instant.slice(0, 10) !== next.day)
      next.instant = ''
    if (key === 'instant') next.offset = ''
    const timeChanged = ['instant', 'day', 'dayOnly', 'offset'].includes(key)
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
    row: HistoryRecord,
    placement: RecordPosition,
    revision: number,
    asOf: number,
    mode: 'edit' | 'create' = original ? 'edit' : 'create',
  ) {
    setBusy(true)
    try {
      const saved = await saveRecord(row, {
        mode,
        position: placement,
        expectedRevision: revision,
        draftId: id,
        asOf,
      })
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
        const instant = wallTime(automaticTime.timestamp, zone).slice(0, 16)
        setDraft((previous) => ({
          ...previous,
          instant,
          day: instant.slice(0, 10),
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
            (o.sourceFileId || o.calculator) &&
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
    onOpen(
      latest
        ? { kind: request.kind, existing: latest, revision: history.revision }
        : { kind: request.kind },
    )
  }
  const kind = request.kind
  const originalRealm =
    original && 'type' in original && original.type === 'realm_change'
      ? canonicalRealmName(original.realmName ?? '')
      : ''
  const selectedRealm = realmParts(draft.name)
  const legacyRealms = [...new Set([originalRealm, initial.draft.name])].filter(
    (name) => name && !realmNames.includes(realmParts(name).parent),
  )
  const label =
    kind === 'rebirth' ? '转生时间' : kind === 'level' ? '记录时间' : '变化时间'
  const button = confirmation
    ? kind === 'rebirth'
      ? '确认转生'
      : '仍然保存'
    : kind === 'rebirth'
      ? '预览转生'
      : original
        ? '保存修改'
        : kind === 'level'
          ? '保存等级'
          : '保存事件'
  return (
    <section
      className="mist-warm-panel history-panel scroll-mt-4"
      id="entry"
      aria-labelledby="entry-title"
    >
      <h2 id="entry-title">
        {original ? '编辑记录' : kind === 'level' ? '快捷录入' : '补记历史事件'}
      </h2>
      <form onSubmit={(e) => submit(e, Date.now())} noValidate>
        <fieldset disabled={busy}>
          {!original && (
            <h3>{kind === 'level' ? '记录等级' : kindLabels[kind]}</h3>
          )}
          {original && (
            <p className="text-sm">
              {kindLabels[kind]} · {displayValue(original)}
            </p>
          )}
          {kind === 'level' && (
            <label>
              等级
              <input
                ref={first}
                required
                inputMode="numeric"
                value={draft.level}
                onChange={(e) => change('level', e.target.value)}
                placeholder="例如 1,000,000级"
              />
            </label>
          )}
          {(kind === 'rebirth' ||
            (kind === 'level' &&
              /^0*1(?:级)?$/.test(draft.level.replaceAll(/\s/g, '')))) && (
            <p className="text-sm text-sky-200">
              {kind === 'rebirth'
                ? '转生时的等级自动记为 1 级。'
                : '这条 1 级记录会作为新一轮的转生时间。'}
            </p>
          )}
          {(kind === 'level' || kind === 'realm') && (
            <label>
              秘境名（可选）
              <select
                ref={realmSelect}
                value={selectedRealm.parent}
                onChange={(e) => change('name', e.target.value)}
              >
                <option value="">未选择</option>
                {[...legacyRealms, ...realmNames].map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {(kind === 'level' || kind === 'realm') &&
            selectedRealm.parent === forgottenRealm && (
              <label>
                <span className="stage-label">
                  {selectedRealm.stage && <RealmArtwork name={draft.name} />}
                  遗忘次元阶段（可选）
                </span>
                <select
                  value={selectedRealm.stage}
                  onChange={(e) =>
                    change(
                      'name',
                      e.target.value
                        ? forgottenRealm + ' · ' + e.target.value
                        : forgottenRealm,
                    )
                  }
                >
                  <option value="">未选择阶段</option>
                  {forgottenStages.map((stage) => (
                    <option key={stage}>{stage}</option>
                  ))}
                </select>
              </label>
            )}
          {(kind === 'talent' || kind === 'upgrade' || kind === 'version') && (
            <label>
              {
                {
                  talent: '异能阶级',
                  upgrade: '强化名称',
                  version: '游戏版本',
                }[kind]
              }
              <input
                ref={first}
                value={draft.name}
                required
                onChange={(e) => change('name', e.target.value)}
              />
            </label>
          )}
          {kind === 'talent' && (
            <label>
              经验显示值（可选）
              <input
                value={draft.bonus}
                placeholder="例如 255%"
                onChange={(e) => change('bonus', e.target.value)}
              />
            </label>
          )}
          {kind !== 'level' && kind !== 'rebirth' && (
            <label className="check">
              <input
                type="checkbox"
                checked={draft.dayOnly}
                onChange={(e) => change('dayOnly', e.target.checked)}
              />
              只确定日期
            </label>
          )}
          {kind === 'level' && !original && autoTime && (
            <p className="text-sm text-slate-400">
              保存时记录当前时间 · {zone}
            </p>
          )}
          {draft.dayOnly ? (
            <label>
              变化日期
              <input
                type="date"
                value={draft.day}
                onChange={(e) => change('day', e.target.value)}
              />
            </label>
          ) : (
            <label>
              {label}
              <input
                ref={kind === 'rebirth' ? first : undefined}
                type="datetime-local"
                step="1"
                value={draft.instant}
                onChange={(e) => change('instant', e.target.value)}
              />
            </label>
          )}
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
                    next.instant = wallTime(Date.now(), nextZone).slice(0, 16)
                    next.day = next.instant.slice(0, 10)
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
            {draft.instant && !draft.dayOnly && repeated && (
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
          {kind === 'rebirth' && (
            <label>
              转生前的最终等级（可选）
              <input
                inputMode="numeric"
                value={draft.finalLevel}
                onChange={(e) => change('finalLevel', e.target.value)}
              />
            </label>
          )}
          {(kind === 'rebirth' || kind === 'upgrade') && (
            <label>
              {kind === 'rebirth' ? '实际结算神力（可选）' : '消耗神力（可选）'}
              <input
                value={draft.amount}
                onChange={(e) => change('amount', e.target.value)}
                placeholder="原始整数或带单位，例如 1 AA"
              />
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
                        ...(overlap.row.observedRealm && {
                          observedRealm: overlap.row.observedRealm,
                        }),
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
            {(original ||
              confirmation ||
              request.reset ||
              kind !== 'level') && (
              <button
                type="button"
                className="secondary"
                onClick={() =>
                  original ||
                  request.reset ||
                  (!confirmation && kind !== 'level')
                    ? onOpen({ kind: 'level' })
                    : setConfirmation(undefined)
                }
              >
                取消{original ? '编辑' : confirmation ? '预览' : '补记'}
              </button>
            )}
          </div>
        </fieldset>
      </form>
    </section>
  )
}
