import { ImportTemplates } from '../components/records/ImportTemplates'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Link,
  useLocation,
  useNavigate,
  useNavigationType,
  useSearchParams,
} from 'react-router'
import { ScreenshotEntry } from '../components/records/ScreenshotEntry'
import { HistorySummary } from '../components/records/HistorySummary'
import { HistoryList } from '../components/records/HistoryList'
import { RebirthLevelPrompt } from '../components/records/RebirthLevelPrompt'
import { RecordEditor } from '../components/records/RecordEditor'
import type { EditorRequest } from '../components/records/recordForm'
import { formatGamePower } from '../format/scenarioPower'
import { powerFromLevel } from '../domain/power'
import { useHistorySnapshot } from '../app/useHistorySnapshot'
import {
  defaultTimeZone,
  type HistoryRecord,
  type Observation,
} from '../domain/history'
import { segmentCycles } from '../domain/cycles'
import { previewImport } from '../import/records'
import { commitImport, planImport } from '../storage/history'

import { useWorkspace } from '../app/useWorkspace'
import { playerDatabase, useSlot } from '../app/useSlot'
import { clearFields, entryKeys } from '../storage/workspace'

type LevelEdit = { kind: 'level'; existing: Observation; revision: number }
type Preview = Awaited<ReturnType<typeof previewImport>>

export function RecordsPage() {
  const location = useLocation()
  const historyState = useHistorySnapshot()
  const slot = useSlot()
  const [params] = useSearchParams()
  let editTarget: LevelEdit | undefined
  if (params.has('edit')) {
    const { snapshot, error, retry } = historyState
    if (error)
      return (
        <p role="alert">
          本地历史读取失败。<button onClick={retry}>重新读取</button>
        </p>
      )
    if (!snapshot) return <p role="status">正在读取等级记录…</p>
    const existing = snapshot.observations.find(
      (row) => row.id === params.get('edit'),
    )
    if (!existing || params.get('slot') !== slot.id)
      return (
        <p role="alert">
          当前档位找不到这条等级记录。 <Link to="/overview">返回概览</Link>
        </p>
      )
    editTarget = { kind: 'level', existing, revision: snapshot.revision }
  }
  return (
    <RecordsWorkspace
      key={location.search}
      historyState={historyState}
      editTarget={editTarget}
    />
  )
}

function RecordsWorkspace({
  historyState,
  editTarget,
}: {
  historyState: ReturnType<typeof useHistorySnapshot>
  editTarget?: LevelEdit
}) {
  const slot = useSlot()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const location = useLocation()
  const navigationType = useNavigationType()
  const { values, write } = useWorkspace()
  const [resume] = useState(() =>
    values['entry.kind'] !== 'level' ||
    (!values['entry.id'] &&
      params.has('add') &&
      (navigationType === 'PUSH' || values['entry.route'] !== location.search))
      ? {}
      : values,
  )
  const newLevel: EditorRequest = {
    kind: 'level',
    ...(params.get('add') === 'rebirth' && { prefillLevel: '1' }),
  }
  const [routeRequest] = useState<EditorRequest | null>(() => {
    if ((!params.has('add') && !editTarget) || !resume['entry.id']) return null
    if (navigationType !== 'PUSH' && resume['entry.route'] === location.search)
      return null
    if (
      !newLevel.prefillLevel &&
      resume['entry.existing'] === editTarget?.existing.id &&
      !resume['entry.reset']
    )
      return null
    return editTarget ?? newLevel
  })
  const [editor, setEditor] = useState<{
    request: EditorRequest
    serial: number
    focus: boolean
  }>({
    request: resume['entry.id'] ? { kind: 'level' } : (editTarget ?? newLevel),
    serial: 0,
    focus: params.has('add'),
  })
  const [savedText, setSavedText] = useState('')
  const [pendingBoundary, setPendingBoundary] = useState<HistoryRecord>()
  const switchDialog = useRef<HTMLDialogElement>(null)
  const pendingEditor = useRef<EditorRequest | null>(null)
  useEffect(() => {
    if (routeRequest && !switchDialog.current?.open) {
      pendingEditor.current = routeRequest
      switchDialog.current?.showModal()
    }
  }, [routeRequest])
  function continueDraft() {
    const returnToDraft = routeRequest && pendingEditor.current === routeRequest
    pendingEditor.current = null
    switchDialog.current?.close()
    if (returnToDraft) {
      const search = resume['entry.route'] ?? ''
      if (search !== location.search)
        void navigate({ pathname: '/records', search }, { replace: true })
      else document.getElementById('entry-title')?.focus()
    }
  }
  function openEditor(request: EditorRequest) {
    write({
      ...clearFields(entryKeys),
      'entry.kind': request.kind,
      'entry.route': location.search,
    })
    setEditor((old) => ({ request, serial: old.serial + 1, focus: true }))
    setSavedText('')
  }
  function returnToOverview(levelId?: string) {
    void navigate('/overview', {
      state: levelId ? { savedLevel: { id: levelId, slot: slot.id } } : null,
      replace: true,
    })
  }
  function saved(row: HistoryRecord) {
    if (
      'level' in row &&
      row.level === '1' &&
      row.confirmedFinalLevel === undefined
    ) {
      setPendingBoundary(row)
    } else finishSave(row)
  }
  function finishSave(row: HistoryRecord) {
    if (params.get('return') === 'overview') {
      returnToOverview('level' in row ? row.id : undefined)
      return
    }
    setEditor((old) => ({
      request: { kind: 'level' },
      serial: old.serial + 1,
      focus: true,
    }))
    setSavedText(
      ('level' in row && row.level === '1') ||
        ('type' in row && row.type === 'rebirth')
        ? '转生已记录，新一轮从 1 级开始。'
        : 'level' in row
          ? '已保存 ' +
            BigInt(row.level).toLocaleString('zh-CN') +
            ' 级，对应的理论神力 ' +
            formatGamePower(powerFromLevel(BigInt(row.level))) +
            '。'
          : '记录已保存。',
    )
  }
  const { snapshot: history, error: storageError, asOf } = historyState
  const loaded = !!history
  useEffect(() => {
    if (!loaded) return
    if (location.hash === '#import') {
      document
        .querySelector<HTMLInputElement>('#import input[type=file]')
        ?.focus()
    } else if (location.hash === '#boundaries') {
      const boundaries =
        document.querySelector<HTMLDetailsElement>('#boundaries')
      if (boundaries) {
        boundaries.open = true
        boundaries.querySelector('summary')?.focus()
      } else {
        document.getElementById('local-history')?.focus()
      }
    } else if (
      location.hash === '#local-history' ||
      location.hash === '#history-list'
    ) {
      document.getElementById(location.hash.slice(1))?.focus()
    }
  }, [loaded, location.hash])
  const grouping = useMemo(
    () => history && segmentCycles(history.observations, history.events),
    [history],
  )
  const raw = values['import.raw'] ?? ''
  const fileName = values['import.fileName'] ?? ''
  const format = values['import.format'] === 'csv' ? 'csv' : 'txt'
  const zone = values['import.zone']
  const [choices, setChoices] = useState<{
    revision: number
    matches: Record<string, string | null>
  }>()
  const matches =
    choices && choices.revision === history?.revision
      ? choices.matches
      : undefined
  const [validOnly, setValidOnly] = useState(false)
  const [parsed, setPreview] = useState<Preview>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const timeZone = zone ?? history?.settings.timeZone ?? defaultTimeZone
  const preview =
    parsed &&
    parsed.source.rawText === raw &&
    parsed.source.format === format &&
    parsed.source.timeZone === timeZone &&
    (parsed.source.fileName ?? '') === fileName
      ? parsed
      : undefined

  const impact = useMemo(() => {
    if (!history || !preview) return undefined
    try {
      const plan = planImport(preview, history)
      const matched = plan.candidates.filter((c) =>
        c.peers.some((p) => p.id === matches?.[c.row.id]),
      ).length
      const added = plan.observations.length - matched
      return {
        candidates: plan.candidates,
        added,
        existing:
          preview.observations.length - added - plan.deletedObservations,
        deleted: plan.deletedObservations,
      }
    } catch (problem) {
      return {
        conflict:
          problem instanceof Error
            ? problem.message
            : '与本地历史冲突，请核对同一时刻的记录。',
      }
    }
  }, [history, preview, matches])

  function clearPreview() {
    setPreview(undefined)
    setChoices(undefined)
    setValidOnly(false)
    setError('')
    setNotice('')
  }

  async function readFile(file: File) {
    clearPreview()
    setBusy(true)
    try {
      const contents = new TextDecoder('utf-8', {
        fatal: true,
        ignoreBOM: true,
      }).decode(await file.arrayBuffer())
      write({
        'import.raw': contents,
        'import.fileName': file.name,
        'import.format': file.name.toLowerCase().endsWith('.csv')
          ? 'csv'
          : 'txt',
      })
    } catch {
      setError('无法读取文件，请选择 UTF-8 编码的 TXT 或 CSV。')
    } finally {
      setBusy(false)
    }
  }

  async function prepare() {
    clearPreview()
    setBusy(true)
    try {
      setPreview(
        await previewImport(raw, {
          format,
          timeZone,
          fileName: fileName || undefined,
        }),
      )
    } catch (problem) {
      setError(
        problem instanceof Error ? problem.message : '无法解析历史记录。',
      )
    } finally {
      setBusy(false)
    }
  }

  async function save() {
    if (!preview) return
    setError('')
    setBusy(true)
    try {
      const saved = await commitImport(
        preview,
        {
          validRowsOnly: validOnly,
          matches,
          expectedRevision: history?.revision,
        },
        playerDatabase(slot),
      )
      setPreview(undefined)
      setNotice(`导入完成，新增 ${saved.addedObservations} 条等级记录。`)
    } catch (problem) {
      setError(
        problem instanceof Error ? problem.message : '导入失败，请重试。',
      )
    } finally {
      setBusy(false)
    }
  }
  const errors =
    preview?.issues.filter((i) => i.severity === 'error').length ?? 0
  let request = editor.request
  let missingDraftRecord = false
  if (
    editor.serial === 0 &&
    history &&
    (resume['entry.existing'] || resume['entry.reset'])
  ) {
    const existing = [...history.observations, ...history.events].find(
      (r) => r.id === resume['entry.existing'],
    )
    const reset = history.observations.find(
      (r) => r.id === resume['entry.reset'],
    )
    const editable =
      existing && ('level' in existing || existing.type === 'rebirth')
        ? existing
        : undefined
    missingDraftRecord = !editable && !reset
    request = {
      ...request,
      existing: editable,
      reset,
      revision: Number(resume['entry.revision']),
    }
  }
  function requestEditor(next: EditorRequest) {
    if (
      !missingDraftRecord &&
      next.kind === request.kind &&
      next.existing?.id === request.existing?.id &&
      next.reset?.id === request.reset?.id &&
      next.prefillLevel === request.prefillLevel
    ) {
      document.getElementById('entry-title')?.focus()
      return
    }
    if (values['entry.id']) {
      pendingEditor.current = next
      switchDialog.current?.showModal()
    } else openEditor(next)
  }
  const quickLevel =
    params.get('return') === 'overview' && request.kind === 'level'
  const sections = (
    <nav className="section-switcher" aria-label="记录页内导航">
      <a href="#entry">快捷录入</a>
      <a href="#import">导入历史</a>
      <a href="#local-history">查阅历史</a>
    </nav>
  )
  return (
    <section className="history-page records-page">
      <div>
        <h1>记录</h1>
        {!quickLevel && sections}
      </div>
      {missingDraftRecord && (
        <p role="alert">
          草稿对应的历史记录已删除。
          <span className="block whitespace-pre-wrap">
            草稿 ·{' '}
            {[
              resume['entry.instant'] || resume['entry.day'],
              resume['entry.level'],
              resume['entry.name'],
              resume['entry.note'],
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>{' '}
          <button onClick={() => openEditor({ kind: 'level' })}>
            开始新记录
          </button>
        </p>
      )}
      <div className="record-entry">
        {pendingBoundary && (
          <RebirthLevelPrompt
            boundaryId={pendingBoundary.id}
            onDone={() => {
              setPendingBoundary(undefined)
              finishSave(pendingBoundary)
            }}
          />
        )}
        <dialog
          ref={switchDialog}
          className="history-panel screenshot-dialog"
          aria-labelledby="switch-entry-title"
          onCancel={(event) => {
            event.preventDefault()
            continueDraft()
          }}
        >
          <h2 id="switch-entry-title">切换录入并放弃草稿？</h2>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className="secondary" onClick={continueDraft}>
              继续填写
            </button>
            <button
              type="button"
              onClick={() => {
                const next = pendingEditor.current
                pendingEditor.current = null
                switchDialog.current?.close()
                if (next) openEditor(next)
              }}
            >
              放弃草稿并切换
            </button>
          </div>
        </dialog>
        {history && !storageError && !missingDraftRecord && (
          <RecordEditor
            key={editor.serial}
            history={history}
            quickLevel={quickLevel}
            routeSearch={location.search}
            resumeDraft={editor.serial === 0}
            request={request}
            focus={editor.focus}
            onCancelEdit={
              editTarget && request.existing?.id === editTarget.existing.id
                ? () => {
                    if (values['entry.existing'] === editTarget.existing.id)
                      write(clearFields(entryKeys))
                    returnToOverview(editTarget.existing.id)
                  }
                : undefined
            }
            onOpen={requestEditor}
            onDiscardAndOpen={openEditor}
            onSaved={saved}
          />
        )}
        {quickLevel && sections}
        {history && !storageError && (
          <ScreenshotEntry
            zone={history.settings.timeZone}
            revision={history.revision}
          />
        )}
        {savedText && (
          <p role="status" className="wrap-anywhere text-sky-200">
            {savedText}{' '}
            <Link to="/overview" className="underline">
              查看概览
            </Link>
          </p>
        )}
      </div>
      <fieldset
        id="import"
        disabled={busy}
        className="mist-cool-panel history-panel"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2>导入等级历史</h2>
          <ImportTemplates format={format} />
        </div>
        <label>
          选择历史文件
          <input
            lang="zh-CN"
            type="file"
            accept=".txt,.csv,text/plain,text/csv"
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (file) void readFile(file)
            }}
          />
        </label>
        <label>
          历史文本
          <textarea
            rows={5}
            value={raw}
            placeholder={'2026.01.15\n09:00 1200\n10:30 1500'}
            onChange={(e) => {
              clearPreview()
              write({ 'import.raw': e.target.value, 'import.fileName': null })
            }}
          />
        </label>
        {fileName && <p className="text-sm break-all">{fileName}</p>}
        <div className="grid gap-x-3 sm:grid-cols-2">
          <label>
            格式
            <select
              value={format}
              onChange={(e) => {
                clearPreview()
                write({ 'import.format': e.target.value })
              }}
            >
              <option value="txt">TXT 等级历史</option>
              <option value="csv">CSV 表格</option>
            </select>
          </label>
          <label>
            历史时区
            <input
              value={timeZone}
              onChange={(e) => {
                clearPreview()
                write({ 'import.zone': e.target.value })
              }}
            />
          </label>
        </div>
        <button
          type="button"
          disabled={!raw.trim()}
          onClick={() => void prepare()}
        >
          预览导入
        </button>
        {preview && (
          <section
            className="mt-5 border-t border-slate-700 pt-4"
            aria-labelledby="import-preview"
          >
            <h3 id="import-preview">导入预览</h3>
            {impact?.conflict ? (
              <p role="alert">{impact.conflict}</p>
            ) : (
              impact && (
                <p>
                  将新增 {impact.added} 条，本地已有 {impact.existing} 条。
                  {impact.deleted
                    ? '跳过之前删掉的 ' + impact.deleted + ' 条。'
                    : ''}
                </p>
              )
            )}
            {impact?.candidates?.map(({ row, peers }) => (
              <label key={row.id}>
                第 {row.sourceLine} 行 · {row.level} 级 · 同刻记录
                <select
                  value={
                    matches?.[row.id] === null
                      ? 'independent'
                      : matches?.[row.id]
                        ? 'record:' + matches[row.id]
                        : ''
                  }
                  onChange={(e) =>
                    setChoices({
                      revision: history!.revision,
                      matches: {
                        ...matches,
                        [row.id]:
                          e.target.value === 'independent'
                            ? null
                            : e.target.value.slice(7),
                      },
                    })
                  }
                >
                  <option value="">请选择对应关系</option>
                  {peers.map((peer) => (
                    <option key={peer.id} value={'record:' + peer.id}>
                      对应已有记录 ·{' '}
                      {'level' in peer ? peer.level + ' 级' : '转生'} · 顺序{' '}
                      {peer.sequence} {peer.note}
                    </option>
                  ))}
                  <option value="independent">独立记录，保留两条</option>
                </select>
              </label>
            ))}
            <p>
              可导入 {preview.observations.length} 条等级记录，其中有{' '}
              {preview.observations.filter((o) => o.level === '1').length}{' '}
              次转生。
              {preview.cycles.suggestions.length > 0 &&
                `另有 ${preview.cycles.suggestions.length} 次等级下降，请核对。`}
            </p>
            {preview.issues.length > 0 && (
              <details>
                <summary>
                  {errors} 条错误 · {preview.issues.length - errors} 条提示
                </summary>
                <ul className="max-h-56 overflow-y-auto">
                  {preview.issues.map((issue, i) => (
                    <li key={i}>
                      第 {issue.lineNumber} 行 · {issue.reason}
                      <code className="block break-all text-xs">
                        {issue.rawText}
                      </code>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {errors > 0 && (
              <label className="check">
                <input
                  type="checkbox"
                  checked={validOnly}
                  onChange={(e) => setValidOnly(e.target.checked)}
                />
                只导入有效行
              </label>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                disabled={
                  !preview.observations.length ||
                  !impact ||
                  !!impact.conflict ||
                  !!impact.candidates?.some(
                    (c) =>
                      matches?.[c.row.id] === undefined ||
                      matches[c.row.id] === '',
                  ) ||
                  (errors > 0 && !validOnly)
                }
                onClick={() => void save()}
              >
                确认导入
              </button>
              <button className="secondary" onClick={clearPreview}>
                取消
              </button>
            </div>
          </section>
        )}
      </fieldset>
      {error && <p role="alert">{error}</p>}
      {notice && (
        <p role="status" className="import-notice">
          {notice} <a href="#local-history">查看本地历史</a>
        </p>
      )}
      <section className="history-panel" aria-labelledby="local-history">
        <h2 id="local-history" tabIndex={-1}>
          本地历史
        </h2>
        {storageError ? (
          <p role="alert">
            无法读取本地历史。请检查浏览器是否允许站点存储，然后重新打开记录页。
          </p>
        ) : history && grouping ? (
          <>
            <HistorySummary
              asOf={asOf}
              history={history}
              grouping={grouping}
              onOpen={requestEditor}
            />
            <button
              type="button"
              className="secondary mt-3"
              onClick={() => requestEditor({ kind: 'level' })}
            >
              补记等级
            </button>
          </>
        ) : (
          <p>正在读取…</p>
        )}
      </section>
      {history && grouping && !storageError && (
        <HistoryList
          history={history}
          grouping={grouping}
          onOpen={requestEditor}
        />
      )}
      <Link className="inline-block py-2 text-sky-300 underline" to="/settings">
        备份与恢复
      </Link>
    </section>
  )
}
