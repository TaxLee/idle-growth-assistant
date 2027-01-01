import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { Link } from 'react-router'
import { useApp, useFields } from '../app/context'
import { readFields } from '../app/drafts'
import { download, problem, readText } from '../app/files'
import { preview, type Change, type Command } from '../domain/actions'
import { sameValue } from '../domain/archiveIdentity'
import type { Fact, History, Observation, Snapshot, Source } from '../domain/model'
import { grouped } from '../domain/power'
import {
  parseText,
  sourceSummary,
  toCsv,
  toTxt,
  toUtcCsv,
  type TextPreview,
} from '../domain/text'
import { displayTime } from '../domain/time'
import { compareOrder, rebirthPairs } from '../domain/timeline'
import { cancelRefresh, offlineStatus, protect } from '../offline/client'
import { Card, Icon } from '../ui/shared'
import './transfer.css'

type Format = Source['format']
type Import = Extract<Command, { type: 'import' }>
type Matches = NonNullable<Import['matches']>
const examples: Record<Format, string> = {
  txt: '2026.12.08\n10:02 12904900\n10:15 1\n\n2026.12.09\n08:20 90000',
  csv: 'date,time,level,note\r\n2026-12-08,10:02,12904900,转生前\r\n2026-12-08,10:15,1,新一轮',
}

function chronological(a: Observation, b: Observation) {
  return a.time.timestamp - b.time.timestamp || compareOrder(a, b)
}

// Export the entire saved history, even when a filter or the display clock hides rows.
function entireHistory(data: History) {
  const paired = new Set(rebirthPairs(data).values())
  const rows = [...data.observations]
  for (const event of data.events) {
    if (event.type === 'rebirth' && !paired.has(event.id)) {
      const { id, sequence, source, time, note } = event
      rows.push({ id, sequence, source, time, note, level: '1' })
    }
  }
  return rows.sort(chronological)
}

function exportFile(name: string, format: Format, contents: string) {
  const mime = format === 'txt' ? 'text/plain' : 'text/csv'
  download(name + '.' + format, contents, mime + ';charset=utf-8')
}

export function ExportButtons({ rows }: { rows: readonly Observation[] }) {
  const { slot, data } = useApp()
  const [error, setError] = useState('')
  function dispatch(kind: Format | 'utc') {
    try {
      const ordered = [...rows].sort(chronological)
      const zone = data.settings.timeZone
      const text =
        kind === 'utc'
          ? toUtcCsv(ordered)
          : kind === 'csv'
            ? toCsv(ordered, zone)
            : toTxt(ordered, zone, 'filtered')
      const name = '无限升级-档位' + slot + '-筛选记录' + (kind === 'utc' ? '-UTC' : '')
      exportFile(name, kind === 'txt' ? 'txt' : 'csv', text)
      setError('')
    } catch (error) {
      setError(problem(error))
    }
  }
  return (
    <>
      <div className="actions">
        <button type="button" disabled={!rows.length} onClick={() => dispatch('txt')}>
          导出 TXT
        </button>
        <button type="button" disabled={!rows.length} onClick={() => dispatch('csv')}>
          导出 CSV
        </button>
        <button type="button" disabled={!rows.length} onClick={() => dispatch('utc')}>
          导出 UTC CSV
        </button>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </>
  )
}

function Templates({ format }: { format: Format }) {
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const text = examples[format]
  async function copy() {
    try {
      if (!navigator.clipboard?.writeText) throw new Error()
      await navigator.clipboard.writeText(text)
      setNote('已复制模板。')
      setError('')
    } catch {
      setNote('')
      setError('无法使用剪贴板，请选取上方模板文字手动复制。')
    }
  }
  function get() {
    try {
      exportFile('无限升级-等级记录模板', format, text)
      setError('')
    } catch (error) {
      setNote('')
      setError(problem(error))
    }
  }
  return (
    <details className="transfer-template">
      <summary>{format.toUpperCase()} 模板与填写方法</summary>
      <div className="stack small">
        <p>
          {format === 'txt'
            ? '日期单独一行。当天每次记录写一行，用空格隔开时间和等级。'
            : '第一行保留表头，备注可留空。内容含英文逗号或换行时，请用英文双引号包住。'}
        </p>
        <pre>{text}</pre>
        <div className="actions">
          <button type="button" onClick={copy}>
            <Icon name="copy" />
            复制模板
          </button>
          <button type="button" onClick={get}>
            <Icon name="download" />
            下载模板
          </button>
        </div>
        {note && (
          <p role="status" className="good">
            {note}
          </p>
        )}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <p>
          时间可写到秒。当地时间重复时须标明偏移量，如 01:30-04:00。秘境和异能变化请另行记录。
        </p>
      </div>
    </details>
  )
}

function Pages<T>({
  items,
  children,
}: {
  items: readonly T[]
  children: (item: T, index: number) => ReactNode
}) {
  const [page, setPage] = useState(0)
  const size = 12
  const count = Math.ceil(items.length / size)
  const start = Math.min(page, Math.max(0, count - 1)) * size
  return (
    <>
      <ul className="transfer-list small">
        {items.slice(start, start + size).map((item, index) => (
          <li key={start + index}>{children(item, start + index)}</li>
        ))}
      </ul>
      {count > 1 && (
        <div className="row">
          <button type="button" disabled={!start} onClick={() => setPage(start / size - 1)}>
            上一页
          </button>
          <span aria-live="polite" className="muted small">
            第 {start / size + 1} / {count} 页
          </span>
          <button
            type="button"
            disabled={start + size >= items.length}
            onClick={() => setPage(start / size + 1)}
          >
            下一页
          </button>
        </div>
      )}
    </>
  )
}

const origins: Record<Fact['source'], string> = {
  manual: '手填',
  screenshot: '截图',
  txt_import: 'TXT',
  csv_import: 'CSV',
  confirmed_history: '历史记录',
}
function peerName(peer: Fact, index: number) {
  const origin = 'type' in peer ? '转生' : origins[peer.source]
  return [
    `候选 ${index + 1} · 同刻顺序 ${peer.sequence} · ${origin}`,
    peer.sourceLine && `第 ${peer.sourceLine} 行`,
    peer.note,
  ]
    .filter(Boolean)
    .join(' · ')
}

function skipped({ skipped, skippedDeleted = 0 }: Change) {
  return (
    '本地已有 ' +
    (skipped - skippedDeleted) +
    ' 条。' +
    (skippedDeleted ? '已删除 ' + skippedDeleted + ' 条，跳过且不恢复。' : '')
  )
}

function inspect(
  expected: Snapshot,
  command: Import,
  asOf: number,
): { change?: Change; error?: string } {
  if (!command.rows.length) return { error: '没有可导入的等级记录，请检查格式和原文。' }
  try {
    return { change: preview(expected.data, command, asOf) }
  } catch (error) {
    return { error: problem(error) }
  }
}

interface ReviewProps {
  parsed: TextPreview
  changed: boolean
  saving: boolean
  error: string
  onCancel: () => void
  onAccept: (cmd: Import, plan: Change, expected: Snapshot) => void
}

function Review({ parsed, changed, saving, error, onCancel, onAccept }: ReviewProps) {
  const { snapshot, asOf, busy } = useApp()
  // The owner remounts the review on a new archive revision. A ticking clock or
  // an unrelated draft update must not reinterpret the player's selections.
  const [{ expected, clock }] = useState(() => ({ expected: snapshot, clock: asOf }))
  const { rows, source, issues, duplicates } = parsed
  const [matches, setMatches] = useState<Matches>({})
  const [partial, setPartial] = useState(false)
  const [risk, setRisk] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const label = useId()
  useEffect(() => {
    heading.current?.focus()
  }, [])
  const base = useMemo<Import>(() => ({ type: 'import', source, rows }), [source, rows])
  const initial = useMemo(() => inspect(expected, base, clock), [base, expected, clock])
  const decisions = initial.change?.candidates ?? []
  const unresolved = decisions.filter(({ row }) => matches[row.id] === undefined).length
  const { change, error: blocked } = useMemo(
    () =>
      !unresolved && Object.keys(matches).length
        ? inspect(expected, { ...base, matches }, clock)
        : initial,
    [expected, base, clock, matches, initial, unresolved],
  )
  const { resets, overlaps, hints } = useMemo(() => sourceSummary(parsed), [parsed])
  const unchanged =
    change &&
    !unresolved &&
    !change.candidates?.length &&
    !change.added &&
    !change.updated &&
    !change.sourceChanged
  const warnings = unresolved ? [] : (change?.warnings ?? [])
  const waiting =
    busy ||
    saving ||
    !!unresolved ||
    !!change?.candidates?.length ||
    (!!issues.length && !partial) ||
    (!!warnings.length && !risk)
  const assigned = new Set(Object.values(matches))

  function choose(id: string, value: string) {
    const next = { ...matches }
    if (!value) delete next[id]
    else next[id] = value === 'independent' ? null : value.slice('record:'.length)
    setRisk(false)
    setMatches(next)
  }
  function accept() {
    if (!change || waiting || unchanged) return
    onAccept({ ...base, matches, allowRisk: risk }, change, expected)
  }

  return (
    <section className="transfer-review stack" aria-labelledby={label}>
      <h3 ref={heading} tabIndex={-1} id={label}>
        导入预览
      </h3>
      {changed && <p className="hint">本档记录有更新，已按新内容重新核对。请再次确认。</p>}
      <div aria-live="polite">
        {unchanged && (
          <p role="status">
            <strong>无需重复导入。</strong>
            {skipped(change)}
          </p>
        )}
        {rows.length > 0 && !unchanged && (
          <strong>
            可导入 {rows.length} 条等级记录{resets > 0 ? '，含 ' + resets + ' 次转生' : ''}。
          </strong>
        )}
        {change && !unresolved && !unchanged && (
          <p>
            将新增 {change.added} 条，{skipped(change)}
          </p>
        )}
        {!!change?.updated && !unresolved && <p>将调整 {change.updated} 条已有记录的顺序。</p>}
        {change?.sourceChanged && !change.added && !unresolved && (
          <p>将补充本次导入原文和对应关系。</p>
        )}
        {duplicates > 0 && <p>已合并 {duplicates} 条同刻相邻的重复记录。</p>}
        {overlaps > 0 && (
          <p className="muted small">
            有 {overlaps} 组同刻记录，按原文顺序保留，不计算同刻增速。
          </p>
        )}
      </div>
      {hints.length > 0 && (
        <details>
          <summary>原文提示 · {hints.length} 项</summary>
          <Pages items={hints}>{(message) => message}</Pages>
        </details>
      )}
      {issues.length > 0 && (
        <div className="transfer-issues">
          <details open={rows.length === 0}>
            <summary>有 {issues.length} 行无法识别，查看原文与原因</summary>
            <Pages items={issues}>
              {(issue) => (
                <>
                  <b>
                    第 {issue.line} 行 · {issue.reason}
                  </b>
                  <code>{issue.raw}</code>
                </>
              )}
            </Pages>
          </details>
          {rows.length > 0 && !unchanged && (
            <label className="transfer-check">
              <input
                type="checkbox"
                checked={partial}
                disabled={saving}
                onChange={(e) => setPartial(e.target.checked)}
              />
              只导入有效行
            </label>
          )}
        </div>
      )}
      {decisions.length > 0 && (
        <div className="stack">
          <p className="hint">
            同一时刻已有相同等级，待核对 {unresolved}{' '}
            条。选择对应后保留本档内容，并保存来源原文。
          </p>
          <Pages items={decisions}>
            {({ row, peers }) => (
              <label>
                第 {row.sourceLine} 行 · {displayTime(row.time)} · {grouped(row.level)} 级
                {row.note && ' · ' + row.note}
                {peers.every(
                  (peer) => assigned.has(peer.id) && matches[row.id] !== peer.id,
                ) && (
                  <span className="muted small">
                    同刻记录已对应本文件的其他行。可独立保留本行或取消导入。
                  </span>
                )}
                <select
                  disabled={saving}
                  value={
                    matches[row.id] === undefined
                      ? ''
                      : matches[row.id] === null
                        ? 'independent'
                        : 'record:' + matches[row.id]
                  }
                  onChange={(e) => choose(row.id, e.target.value)}
                >
                  <option value="">请选择对应记录</option>
                  {peers.map((peer, index) => (
                    <option
                      key={peer.id}
                      value={'record:' + peer.id}
                      disabled={assigned.has(peer.id) && matches[row.id] !== peer.id}
                    >
                      {peerName(peer, index)}
                    </option>
                  ))}
                  <option value="independent">保留为独立记录</option>
                </select>
              </label>
            )}
          </Pages>
        </div>
      )}
      {warnings.length > 0 && (
        <div className="transfer-issues">
          <strong>有 {warnings.length} 项提醒</strong>
          <Pages items={warnings}>{(message) => message}</Pages>
          {!unchanged && (
            <label className="transfer-check">
              <input
                type="checkbox"
                checked={risk}
                disabled={saving}
                onChange={(e) => setRisk(e.target.checked)}
              />
              已核对提醒，仍要导入
            </label>
          )}
        </div>
      )}
      {rows.length > 0 && (
        <details>
          <summary>查看等级明细与原始行号</summary>
          <Pages items={rows}>
            {(row) => (
              <>
                <div className="between">
                  <span>
                    第 {row.sourceLine} 行 · {displayTime(row.time)}
                  </span>
                  <b>
                    {grouped(row.level)} 级{row.level === '1' && ' · 转生'}
                  </b>
                </div>
                {row.note && <p>{row.note}</p>}
              </>
            )}
          </Pages>
        </details>
      )}
      {((blocked && (rows.length > 0 || !issues.length)) || error) && (
        <p role="alert" className="error">
          {blocked || error}
        </p>
      )}
      <div className="actions">
        {rows.length > 0 && !unchanged && (
          <button
            type="button"
            className="primary"
            disabled={!change || waiting}
            onClick={accept}
          >
            {saving ? '正在导入…' : '确认导入'}
          </button>
        )}
        <button type="button" disabled={saving} onClick={onCancel}>
          返回修改
        </button>
      </div>
    </section>
  )
}

export default function TextTransfer() {
  const { snapshot, data, slot, save, busy } = useApp()
  const { fields, replace, patch, conflict } = useFields('import')
  const source = fields.sourceId
    ? data.sources.find((item) => item.id === fields.sourceId)
    : undefined
  const format = fields.format === 'csv' ? 'csv' : 'txt'
  const zone = fields.zone ?? data.settings.timeZone
  const raw = fields.raw ?? source?.rawText ?? ''
  const fileName = fields.fileName || undefined
  const [review, setReview] = useState<{ parsed: TextPreview; revision: number }>()
  const [activity, setActivity] = useState<'reading' | 'parsing' | 'saving'>()
  const [error, setError] = useState('')
  const [result, setResult] = useState('')
  const [exportError, setExportError] = useState('')
  const ticket = useRef(0)
  const zones = useId()
  const editor = useRef<HTMLTextAreaElement>(null)
  const saving = activity === 'saving'
  const hasHistory =
    data.observations.length > 0 || data.events.some((event) => event.type === 'rebirth')

  // Drafts are local to the slot. Approvals and in-progress reads belong
  // only to the visible input, never to another page or a later edit.
  const unsubmitted =
    !!raw.trim() &&
    !result &&
    (!source ||
      source.rawText !== raw ||
      source.format !== format ||
      source.timeZone !== zone.trim())
  const pending = unsubmitted || !!activity || !!review
  useLayoutEffect(() => {
    if (pending) return protect('历史导入')
  }, [pending])

  // File reads and parsing can finish out of order. Only a confirmed save
  // belongs to the application and must finish even after this panel closes.
  const invalidate = useCallback(() => {
    ticket.current++
    setReview(undefined)
    setError('')
    setResult('')
    setExportError('')
    setActivity(undefined)
    return ticket.current
  }, [])
  useLayoutEffect(() => {
    invalidate()
  }, [raw, format, fileName, zone, conflict, invalidate])
  useEffect(
    () => () => {
      ticket.current++
    },
    [],
  )
  function edit(text: string, name = '', nextFormat: Format = format) {
    invalidate()
    const { sourceId: _, ...previous } = fields
    replace({ ...previous, raw: text, fileName: name, format: nextFormat, zone })
  }

  function discard() {
    edit('')
    editor.current?.focus()
  }

  async function pick(file: File) {
    const id = invalidate()
    setActivity('reading')
    try {
      if (!/\.(?:txt|csv)$/i.test(file.name)) throw new Error('请选择 .txt 或 .csv 文件。')
      const text = await readText(file, true)
      if (id !== ticket.current) return
      if (!text.trim()) throw new Error('文件为空，请选择含有等级记录的文件。')
      edit(text, file.name, /\.csv$/i.test(file.name) ? 'csv' : 'txt')
    } catch (error) {
      if (id === ticket.current) setError(problem(error))
    } finally {
      if (id === ticket.current) setActivity(undefined)
    }
  }

  async function prepare() {
    const id = invalidate()
    setActivity('parsing')
    try {
      const parsed = await parseText(raw, format, zone.trim(), fileName)
      if (id === ticket.current) setReview({ parsed, revision: snapshot.revision })
    } catch (error) {
      if (id === ticket.current) setError(problem(error))
    } finally {
      if (id === ticket.current) setActivity(undefined)
    }
  }

  async function commit(cmd: Import, plan: Change, expected: Snapshot) {
    const id = ++ticket.current
    setActivity('saving')
    setError('')
    try {
      const changes = plan.added || plan.updated || plan.sourceChanged
      // Keep a reference instead of copying a potentially large raw file
      // into every subsequent draft write. Only the confirmed transaction
      // may replace a pending draft, and only while it still matches.
      const { raw: _, ...options } = fields
      const completed = { ...options, format, zone, sourceId: cmd.source.id }
      const saved = changes
        ? await save(cmd, expected, (journal) => {
            if (!sameValue(readFields(journal, 'import'), fields))
              throw Error('历史文本已在另一页面更新，请重新预览。')
            journal.drafts.import = JSON.stringify(completed)
          })
        : plan
      if (id !== ticket.current) return
      if (!changes && !sameValue(fields, completed)) replace(completed)
      setReview(undefined)
      setResult(`导入完成，新增 ${saved.added} 条，${skipped(saved)}`)
    } catch (error) {
      if (id === ticket.current) {
        // A rejection can also happen before the transaction acquires its own guard.
        if (offlineStatus().pending) cancelRefresh()
        setError(problem(error))
      }
    } finally {
      if (id === ticket.current) setActivity(undefined)
    }
  }

  function exportAll() {
    try {
      const rows = entireHistory(data)
      const text = format === 'txt' ? toTxt(rows, zone.trim()) : toCsv(rows, zone.trim())
      exportFile('无限升级-档位' + slot + '-记录历史', format, text)
      setExportError('')
    } catch (error) {
      setExportError(problem(error))
    }
  }

  return (
    <Card title="导入/导出记录历史" icon="arrow-down-up" className="transfer">
      <div className="transfer-inputs">
        <label>
          格式
          <select
            value={format}
            disabled={saving}
            onChange={(e) => {
              invalidate()
              patch({ format: e.target.value === 'csv' ? 'csv' : 'txt' })
            }}
          >
            <option value="txt">TXT</option>
            <option value="csv">CSV</option>
          </select>
        </label>
        <label>
          历史时区
          <input
            value={zone}
            list={zones}
            spellCheck={false}
            disabled={saving}
            onChange={(e) => {
              invalidate()
              patch({ zone: e.target.value })
            }}
          />
        </label>
        <datalist id={zones}>
          {[
            'Asia/Shanghai',
            'Asia/Hong_Kong',
            'Asia/Taipei',
            'Asia/Tokyo',
            'America/New_York',
            'America/Los_Angeles',
            'Europe/London',
            'UTC',
          ].map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
        <label className="transfer-file">
          选择历史文件
          <span className="transfer-picker">
            <span className="button" aria-hidden="true">
              <Icon name="file-earmark-text" />
              <span>{fileName ?? '选取 TXT 或 CSV'}</span>
            </span>
            <input
              type="file"
              aria-label="选择历史文件"
              accept=".txt,.csv"
              disabled={saving}
              onChange={(e) => {
                const file = e.target.files?.[0]
                e.target.value = ''
                if (file) void pick(file)
              }}
            />
          </span>
        </label>
      </div>
      {fileName && (
        <span className="sr-only" role="status">
          已读取 {fileName}
        </span>
      )}
      <label>
        历史文本
        <textarea
          ref={editor}
          rows={5}
          spellCheck={false}
          disabled={saving}
          value={raw}
          placeholder={'可粘贴 ' + format.toUpperCase() + ' 内容，例如\n' + examples[format]}
          onChange={(e) => edit(e.target.value)}
          onPaste={(e) => {
            const field = e.currentTarget
            if (field.selectionStart !== 0 || field.selectionEnd !== field.value.length) return
            const text = e.clipboardData.getData('text/plain')
            if (text) {
              e.preventDefault()
              edit(text)
            }
          }}
        />
      </label>
      {unsubmitted && !saving && (
        <p className="small muted">文本会作为本档草稿保存。确认导入后才会写入等级记录。</p>
      )}
      {fields.sourceId && !source && fields.raw === undefined && (
        <p className="error" role="alert">
          找不到上次导入的原文，请重新选择文件或粘贴文本。
        </p>
      )}
      <Templates key={format} format={format} />
      {!review && error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {activity === 'reading' && <p role="status">正在读取文件…</p>}
      {!review && (
        <div className="actions">
          <button
            type="button"
            className="primary"
            disabled={!raw.trim() || !!activity || busy || conflict}
            onClick={prepare}
          >
            {activity === 'parsing' ? '正在核对…' : '预览导入'}
          </button>
          {(raw || activity) && (
            <button
              type="button"
              className="quiet"
              onClick={() => {
                if (activity) {
                  invalidate()
                  editor.current?.focus()
                } else discard()
              }}
            >
              {activity === 'reading'
                ? '取消读取'
                : activity === 'parsing'
                  ? '取消预览'
                  : '清空文本'}
            </button>
          )}
        </div>
      )}
      {review && (
        <Review
          key={snapshot.generation + '-' + snapshot.revision}
          parsed={review.parsed}
          changed={review.revision !== snapshot.revision}
          saving={saving}
          onAccept={commit}
          error={error}
          onCancel={() => {
            invalidate()
            editor.current?.focus()
          }}
        />
      )}
      {result && (
        <div className="hint row" role="status">
          <span>{result}</span>
          <Link to="/overview">查看概览</Link>
        </div>
      )}
      <div className="transfer-export">
        <button type="button" disabled={!hasHistory || busy || !!activity} onClick={exportAll}>
          <Icon name="download" />
          按模板导出历史记录
        </button>
        <p className="small muted">
          {hasHistory
            ? '按上方时区导出本档全部等级。TXT 按日期分组，CSV 另含备注。'
            : '本档还没有可以导出的等级记录。'}{' '}
          <Link to="/settings#backup">完整存档备份</Link>
        </p>
        {exportError && (
          <p role="alert" className="error">
            {exportError}
          </p>
        )}
      </div>
    </Card>
  )
}
