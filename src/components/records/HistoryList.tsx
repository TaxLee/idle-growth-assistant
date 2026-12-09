import { Link } from 'react-router'
import {
  measurementMismatch,
  workbookZone,
} from '../../domain/calculatorMeasurement'
import { currentKeys } from '../../storage/workspace'
import { useMemo, useState } from 'react'
import {
  compareTimed,
  knownRealmChange,
  type HistoryRecord,
  type Instant,
  type Observation,
} from '../../domain/history'
import {
  exportTextTime,
  localDate,
  wallTime,
  parseInstant,
} from '../../domain/historyTime'
import { type Cycle, type segmentCycles } from '../../domain/cycles'
import { observedDailyRate } from '../../analysis/overview'
import { deleteRecord } from '../../storage/history'
import { csvRows } from '../../import/csv'
import {
  displayNote,
  displayTime,
  displayValue,
  kindOf,
  kindLabels,
  type EditorRequest,
  type Snapshot,
} from './recordForm'

import { useWorkspace } from '../../app/useWorkspace'

type Grouping = ReturnType<typeof segmentCycles>
interface Props {
  history: Snapshot
  grouping: Grouping
  onOpen: (r: EditorRequest) => void
}

function dayOf(row: HistoryRecord, zone: string) {
  return row.time.precision === 'date'
    ? row.time.date
    : localDate(row.time.timestamp, zone)
}

function cycleMembership(cycles: Cycle[], history: Snapshot) {
  const memberships = new Map<string, string[]>()
  function include(id: string, cycle: string) {
    const prior = memberships.get(id) ?? []
    if (!prior.includes(cycle)) memberships.set(id, [...prior, cycle])
  }
  const anchors: {
    cycle: Cycle
    point: { id: string; time: Instant; sequence: number }
  }[] = []
  const events = new Map(history.events.map((e) => [e.id, e]))
  for (const cycle of cycles) {
    for (const obs of cycle.observations) include(obs.id, cycle.id)
    const start = cycle.startEventId
      ? events.get(cycle.startEventId)
      : cycle.observations[0]
    if (start && start.time.precision !== 'date')
      anchors.push({ cycle, point: { ...start, time: start.time } })
    for (const id of [cycle.startEventId, cycle.endEventId])
      if (id) include(id, cycle.id)
  }
  for (const event of history.events) {
    if (memberships.has(event.id) || event.time.precision === 'date') continue
    const point = { ...event, time: event.time }
    const found = anchors.findLast((a) => compareTimed(a.point, point) <= 0)
    if (found) memberships.set(event.id, [found.cycle.id])
  }
  return memberships
}

function download(rows: Observation[], zone: string, format: 'txt' | 'csv') {
  let output: string
  if (format === 'csv') {
    const quote = (s: string) => '"' + s.replaceAll('"', '""') + '"'
    const lines = rows.map((row) => {
      const utc = new Date(row.time.timestamp)
        .toISOString()
        .replace('.000Z', 'Z')
      const time =
        row.time.precision === 'minute' ? utc.replace(/:00Z$/, 'Z') : utc
      const note = row.note ?? ''
      return [
        time,
        row.level,
        quote(/^[=+@\-\t\r]/.test(note) ? "'" + note : note),
      ].join(',')
    })
    output = ['observedAt,level,note', ...lines].join('\r\n')
  } else {
    let lastDay = ''
    const lines: string[] = []
    for (const row of rows) {
      const local = exportTextTime(row.time, zone),
        day = local.slice(0, 10)
      if (day !== lastDay) {
        lines.push(day.replaceAll('-', '.'))
        lastDay = day
      }
      lines.push(local.slice(11) + ' ' + row.level)
    }
    output = lines.join('\n')
  }
  const url = URL.createObjectURL(
    new Blob([output], {
      type:
        format === 'csv'
          ? 'text/csv;charset=utf-8'
          : 'text/plain;charset=utf-8',
    }),
  )
  const link = document.createElement('a')
  link.href = url
  link.download = '等级记录.' + format
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function originalLine(row: HistoryRecord, history: Snapshot) {
  const source = history.sources.find((s) => s.id === row.sourceFileId)
  if (!source) return
  if (source.format === 'txt')
    return source.rawText.split(/\r\n?|\n/)[row.sourceLine! - 1]
  for (const item of csvRows(source.rawText.replace(/^\uFEFF/, '')))
    if (item.lineNumber === row.sourceLine) return item.rawText
}

export function HistoryList({ history, grouping, onOpen }: Props) {
  const { values, write } = useWorkspace()
  const types = new Set<string>([
    'level',
    'realm',
    ...history.events.map(kindOf),
  ])
  if (history.observations.some((o) => o.level === '1')) types.add('rebirth')
  if (history.observations.some((o) => o.calculator)) types.add('calculator')
  const preferredKind = values['filter.kind'] ?? 'all'
  const kind = types.has(preferredKind) ? preferredKind : 'all'
  const day = values['filter.day'] ?? ''
  const [cycle, setCycle] = useState('all')
  const [limit, setLimit] = useState(20)
  const [pending, setPending] = useState<{ id: string; revision: number }>()
  const [sourceId, setSourceId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const selectedCycle =
    grouping.cycles.find(
      (c) => c.id === cycle || 'cycle:' + c.observations[0]?.id === cycle,
    )?.id ?? 'all'
  const zone = history.settings.timeZone
  const membership = useMemo(
    () => cycleMembership(grouping.cycles, history),
    [grouping, history],
  )
  const cycleOf = useMemo(
    () =>
      new Map(
        grouping.cycles.flatMap((c) =>
          c.observations.map((o) => [o.id, c] as const),
        ),
      ),
    [grouping],
  )
  const paired = useMemo(
    () =>
      new Set([...grouping.rebirthLevels.values()].map((level) => level.id)),
    [grouping],
  )
  const rows = useMemo(() => {
    const list = [...history.observations, ...history.events].map((row) => ({
      row,
      day: dayOf(row, zone),
    }))
    return list
      .filter(
        (item) =>
          (kind === 'all' ||
            kindOf(item.row) === kind ||
            (kind === 'realm' &&
              'level' in item.row &&
              !!item.row.observedRealm) ||
            (kind === 'calculator' &&
              'level' in item.row &&
              !!item.row.calculator) ||
            (kind === 'rebirth' &&
              'level' in item.row &&
              item.row.level === '1' &&
              !paired.has(item.row.id)) ||
            (kind === 'level' &&
              'type' in item.row &&
              grouping.rebirthLevels.get(item.row.id)?.id === item.row.id)) &&
          (!day || item.day === day) &&
          (selectedCycle === 'all' ||
            membership.get(item.row.id)?.includes(selectedCycle)),
      )
      .sort((x, y) => {
        if (x.day !== y.day) return x.day < y.day ? 1 : -1
        const a = x.row,
          b = y.row
        if (a.time.precision === 'date' || b.time.precision === 'date') {
          if (a.time.precision !== b.time.precision)
            return a.time.precision === 'date' ? 1 : -1
        } else if (a.time.timestamp !== b.time.timestamp)
          return b.time.timestamp - a.time.timestamp
        return (
          a.sequence - b.sequence || (a.id < b.id ? -1 : Number(a.id > b.id))
        )
      })
      .map((i) => i.row)
  }, [selectedCycle, day, history, kind, membership, zone, grouping, paired])
  const exportable = useMemo(() => {
    const levels = new Map<string, Observation>()
    for (const row of rows) {
      const level = 'level' in row ? row : grouping.rebirthLevels.get(row.id)
      if (level) levels.set(level.id, level)
    }
    return [...levels.values()].sort(compareTimed)
  }, [rows, grouping])
  async function remove() {
    if (!pending) return
    setBusy(true)
    setError('')
    try {
      await deleteRecord(pending.id, pending.revision)
      setPending(undefined)
      setNotice('记录已删除，周期已重新计算。')
    } catch (problem) {
      setError(
        problem instanceof Error ? problem.message : '删除失败，请重试。',
      )
      setPending(undefined)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="history-panel" aria-labelledby="history-list">
      <h2 id="history-list" tabIndex={-1}>
        历史列表
      </h2>
      <div className="grid gap-x-3 sm:grid-cols-3">
        <label>
          按类型筛选
          <select
            value={kind}
            onChange={(e) => {
              write({ 'filter.kind': e.target.value })
              setLimit(20)
            }}
          >
            <option value="all">全部类型</option>
            {Object.entries({
              ...kindLabels,
              realm: '秘境记录',
              calculator: '计算器实测',
            })
              .filter(([id]) => types.has(id))
              .map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
          </select>
        </label>
        <label>
          按日期筛选
          <input
            type="date"
            value={day}
            onChange={(e) => {
              write({ 'filter.day': e.target.value })
              setLimit(20)
            }}
          />
        </label>
        <label>
          按周期筛选
          <select
            value={selectedCycle}
            onChange={(e) => {
              setCycle(e.target.value)
              setLimit(20)
            }}
          >
            <option value="all">全部周期</option>
            {grouping.cycles.toReversed().map((c, i) => (
              <option value={c.id} key={c.id}>
                第 {grouping.cycles.length - i} 轮
              </option>
            ))}
          </select>
        </label>
      </div>
      {selectedCycle !== 'all' &&
        history.events.some((e) => e.time.precision === 'date') && (
          <p className="text-sm">仅知日期的事件可在「全部周期」中查看。</p>
        )}
      {rows.length === 0 && (
        <p className="py-3">
          {history.events.length || history.observations.length
            ? '没有符合筛选条件的记录。'
            : '记下等级或转生时间后，就能在这里看到。'}
        </p>
      )}
      {!!rows.length && (
        <p className="mb-2 text-sm text-slate-400">
          共 {rows.length} 条 · 时区 {zone}
        </p>
      )}
      <ul className="divide-y divide-slate-800">
        {rows.slice(0, limit).map((row) => {
          const entryKind = kindOf(row)
          const start = cycleOf.get(row.id)?.startTime
          const mismatch =
            'level' in row && row.calculator && measurementMismatch(row, start)
          const source = history.sources.find((s) => s.id === row.sourceFileId)
          return (
            <li key={row.id} className="py-3">
              <article
                aria-label={kindLabels[entryKind] + ' ' + displayValue(row)}
                className="min-w-0 wrap-anywhere"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <strong className="text-slate-100">
                    {displayValue(row)}
                  </strong>
                  <span className="text-sm text-slate-400">
                    {'level' in row && row.level === '1'
                      ? '转生 · 新一轮开始'
                      : kindLabels[entryKind]}
                  </span>
                </div>
                <p className="mt-1 text-sm tabular-nums">
                  {displayTime(row, zone)}
                </p>
                {'type' in row && row.type === 'rebirth' && (
                  <p className="text-sm">
                    {row.confirmedFinalLevel &&
                      '转生前的最终等级 ' + row.confirmedFinalLevel + ' · '}
                    实际结算神力{' '}
                    {row.actualSettledPowerRaw === undefined
                      ? '未填写'
                      : row.actualSettledPowerRaw + ' 原始神力'}
                  </p>
                )}
                {'type' in row &&
                  row.type === 'upgrade' &&
                  row.costPowerRaw !== undefined && (
                    <p className="text-sm">消耗 {row.costPowerRaw} 原始神力</p>
                  )}
                {'level' in row && row.observedRealm && (
                  <p className="text-sm">秘境 · {row.observedRealm}</p>
                )}
                {'level' in row && row.calculator && (
                  <p className="text-sm">
                    计算器实测 · 每分钟经验 {row.calculator.experiencePerMinute}{' '}
                    {row.calculator.experienceUnit} ·{' '}
                    {mismatch ? '暂不纳入估算：' + mismatch : '快照与记录一致'}
                    {mismatch && (
                      <Link
                        className="ml-2 underline"
                        to={
                          '/calculator?' +
                          new URLSearchParams({
                            review: row.id,
                            revision: String(history.revision),
                          })
                        }
                        onClick={() => {
                          const c = row.calculator!
                          const time = wallTime(
                            row.time.timestamp,
                            workbookZone,
                          )
                          const round = cycleOf.get(row.id)
                          const boundary =
                            history.events.find(
                              (e) => e.id === round?.startEventId,
                            )?.time ?? round?.observations[0]?.time
                          let rebirthAt = c.rebirthAt
                          if (
                            start !== undefined &&
                            parseInstant(c.rebirthAt, workbookZone)
                              .timestamp !== start
                          ) {
                            rebirthAt = wallTime(start, workbookZone)
                            if (boundary?.precision === 'minute')
                              rebirthAt = rebirthAt.slice(0, 16)
                          }
                          write({
                            level: row.level,
                            observedAt:
                              row.time.precision === 'minute'
                                ? time.slice(0, 16)
                                : time,
                            rebirthAt,
                            experiencePerMinute: c.experiencePerMinute,
                            experienceUnit: c.experienceUnit,
                            ...Object.fromEntries(
                              currentKeys.map((k, i) => [k, c.current[i]]),
                            ),
                          })
                        }}
                      >
                        重新核对实测
                      </Link>
                    )}
                  </p>
                )}
                {row.note && (
                  <p className="mt-1 whitespace-pre-wrap">{displayNote(row)}</p>
                )}
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="secondary"
                    onClick={() =>
                      onOpen({
                        kind: entryKind,
                        existing: row,
                        revision: history.revision,
                      })
                    }
                  >
                    编辑
                  </button>
                  {'level' in row &&
                    row.level === '1' &&
                    !paired.has(row.id) && (
                      <button
                        type="button"
                        className="secondary"
                        onClick={() =>
                          onOpen({
                            kind: 'rebirth',
                            reset: row,
                            revision: history.revision,
                          })
                        }
                      >
                        补记转生详情
                      </button>
                    )}
                  <button
                    type="button"
                    className="secondary"
                    aria-expanded={sourceId === row.id}
                    onClick={() =>
                      setSourceId(sourceId === row.id ? '' : row.id)
                    }
                  >
                    查看来源
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => {
                      setPending({ id: row.id, revision: history.revision })
                      setError('')
                      setNotice('')
                    }}
                  >
                    删除
                  </button>
                </div>
                {sourceId === row.id && (
                  <div className="mt-2 text-sm">
                    <p>
                      {source
                        ? (source.fileName ||
                            source.format.toUpperCase() + ' 原文') +
                          ' · 第 ' +
                          row.sourceLine +
                          ' 行'
                        : row.source === 'screenshot'
                          ? '截图识别 · 玩家确认'
                          : row.source === 'manual'
                            ? 'level' in row && row.calculator
                              ? row.revisions?.some(
                                  (r) => 'level' in r.row && !r.row.calculator,
                                )
                                ? '手动录入 · 后经计算器核对'
                                : '收益计算器 · 玩家确认'
                              : '手动录入'
                            : '玩家确认的历史说明'}
                      {row.editedAt !== undefined && ' · 已手动修订'}
                    </p>
                    {'level' in row && row.screenshotText && (
                      <pre className="whitespace-pre-wrap wrap-anywhere">
                        {row.screenshotText}
                      </pre>
                    )}
                    {history.sources.flatMap((s) =>
                      (s.matches ?? [])
                        .filter((m) => m.recordId === row.id)
                        .map((m) => (
                          <div key={s.id}>
                            <p>
                              已核对的导入原文 ·{' '}
                              {s.fileName ?? s.format.toUpperCase()} · 第{' '}
                              {m.line} 行
                            </p>
                            <pre className="whitespace-pre-wrap wrap-anywhere">
                              {originalLine(
                                {
                                  ...row,
                                  sourceFileId: s.id,
                                  sourceLine: m.line,
                                },
                                history,
                              )}
                            </pre>
                          </div>
                        )),
                    )}
                    {row.revisions?.map(
                      (v, i) =>
                        'level' in v.row &&
                        v.row.calculator && (
                          <p key={i}>
                            修订前实测 · {v.row.calculator.observedAt} ·{' '}
                            {v.row.calculator.level} 级 ·{' '}
                            {v.row.calculator.experiencePerMinute}{' '}
                            {v.row.calculator.experienceUnit} · 原值{' '}
                            {v.row.calculator.current.join(' / ')}
                          </p>
                        ),
                    )}
                    {source && (
                      <pre className="mt-1 whitespace-pre-wrap wrap-anywhere">
                        {originalLine(row, history)}
                      </pre>
                    )}
                    {row.source === 'confirmed_history' &&
                      row.id === knownRealmChange().id && (
                        <p>原始说明 · 2026-10-19 进入遗忘 IV，具体时刻未知。</p>
                      )}
                  </div>
                )}
                {pending?.id === row.id && (
                  <div
                    role="group"
                    aria-label="删除确认"
                    className="mt-3 rounded border border-amber-900 p-3"
                  >
                    <p>
                      确认删除这条{kindLabels[entryKind]}
                      ？周期和统计将重新计算。
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void remove()}
                      >
                        确认删除
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        className="secondary"
                        onClick={() => setPending(undefined)}
                      >
                        取消删除
                      </button>
                    </div>
                  </div>
                )}
              </article>
            </li>
          )
        })}
      </ul>
      {rows.length > limit && (
        <button
          type="button"
          className="secondary"
          onClick={() => setLimit(limit + 20)}
        >
          显示更多记录
        </button>
      )}
      {exportable.length > 0 && (
        <details className="mt-3">
          <summary className="min-h-11">导出筛选后的等级记录</summary>
          <p className="mb-2 text-sm">
            CSV 包含 UTC 时间、等级与备注，TXT 使用 {zone}{' '}
            的当地时间。事件和原始来源可从设置页备份。
          </p>
          <div className="flex gap-2">
            <button
              className="secondary"
              onClick={() => download(exportable, zone, 'csv')}
            >
              导出 CSV
            </button>
            <button
              className="secondary"
              onClick={() => download(exportable, zone, 'txt')}
            >
              导出 TXT
            </button>
          </div>
        </details>
      )}
      {grouping.cycles.length > 0 && (
        <details className="mt-3">
          <summary className="min-h-11">查看每一轮的记录</summary>
          <ul className="divide-y divide-slate-800">
            {grouping.cycles
              .map((c, i) => {
                const last = c.observations.at(-1),
                  max = c.observations.reduce(
                    (m, o) => (BigInt(o.level) > m ? BigInt(o.level) : m),
                    0n,
                  )
                return (
                  <li key={c.id} className="py-2 text-sm wrap-anywhere">
                    <strong>
                      第 {i + 1} 轮 ·{' '}
                      {
                        {
                          active: '进行中',
                          completed: '已完成',
                        }[c.status]
                      }
                    </strong>
                    <p>
                      转生起点{' '}
                      {c.startTime === undefined
                        ? '未知'
                        : wallTime(c.startTime, zone).replace('T', ' ')}{' '}
                      · 最后观测 {last ? displayTime(last, zone) : '尚无'}
                    </p>
                    <p>
                      本轮最高记录 {last ? max.toLocaleString('zh-CN') : '尚无'}
                    </p>
                    {grouping.segments
                      .filter((s) => s.cycleId === c.id)
                      .map((segment, index) => {
                        const rate = observedDailyRate(segment)
                        return (
                          <p key={segment.id}>
                            第 {index + 1} 段日均神力增长 ·{' '}
                            {rate === undefined
                              ? '再记一次等级后可计算'
                              : rate + ' AA/天'}
                          </p>
                        )
                      })}
                  </li>
                )
              })
              .reverse()}
          </ul>
        </details>
      )}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
    </section>
  )
}
