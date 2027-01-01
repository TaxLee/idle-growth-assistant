import { useDeferredValue, useMemo, useRef, useState } from 'react'
import { useLocation, useSearchParams } from 'react-router'
import { useApp, useFields } from '../../app/context'
import { grouped } from '../../domain/power'
import { Card } from '../../ui/shared'
import { ExportButtons } from '../transfer'
import { Deleted } from './Evidence'
import { categories, cycleId, forExport, historyRows, matching, searchIndex } from './list'
import { RecordRow } from './Row'
import { Declines, Rounds } from './Summary'

const pageSize = 20
const recentLimit = 5
type ListState = { search: string; page: number }
interface HistoryProps {
  recent: boolean
  listState: ListState
  set: (next: ListState) => void
}
export function History({ recent, listState, set }: HistoryProps) {
  const { line, data, slot, structure = line } = useApp()
  const [query] = useSearchParams()
  const { hash } = useLocation()
  const { search, page } = listState
  const deferred = useDeferredValue(search)
  const [exporting, toggle] = useState(false)
  const filter = useFields('filter')
  const { day = '', kind = 'all', cycle = 'all' } = filter.fields
  // Saving a draft can publish a new journal wrapper with unchanged facts.
  const { observations, events, deletions, settings } = data
  const rows = useMemo(
    () => historyRows({ observations, events, deletions, settings }, structure),
    [observations, events, deletions, settings, structure],
  )
  const searching = !!deferred.trim()
  const index = useMemo(() => (searching ? searchIndex(rows) : undefined), [rows, searching])
  const selection = line.rounds.find(
    (round) =>
      cycleId(round) === cycle ||
      (round.points[0].event && 'cycle:' + round.points[0].event.id === cycle),
  )
  const activeCycle = selection ? cycleId(selection) : 'all'
  const sameSlot = !query.has('slot') || query.get('slot') === slot
  const target = query.has('record') ? (sameSlot ? (query.get('record') ?? '') : '') : undefined
  const matched = useMemo(
    () =>
      recent
        ? rows
        : matching(rows, { day, kind, cycle: activeCycle }, deferred, index, target),
    [rows, day, kind, activeCycle, deferred, index, target, recent],
  )
  const exports = useMemo(
    () => (exporting && !recent ? forExport(matched) : []),
    [matched, exporting, recent],
  )
  const pages = Math.max(1, Math.ceil(matched.length / pageSize))
  const current = Math.min(page, pages)
  const visible = recent
    ? matched.slice(0, recentLimit)
    : matched.slice((current - 1) * pageSize, current * pageSize)
  const list = useRef<HTMLDivElement>(null)
  const filters = [
    day,
    selection && '第 ' + selection.number + ' 轮',
    kind !== 'all' && Object.entries(categories).find(([key]) => key === kind)?.[1],
  ]
    .filter(Boolean)
    .join(' · ')
  const selected = !!search || !!filters
  function change(key: string, value: string) {
    set({ page: 1, search })
    filter.set(key, value)
  }
  function clear() {
    filter.replace({})
    set({ page: 1, search: '' })
  }
  function turn(next: number) {
    set({ page: next, search })
    list.current?.focus({ preventScroll: true })
    list.current?.scrollIntoView?.({ block: 'start' })
  }
  return (
    <Card
      title="本地历史"
      icon="clock-history"
      actions={
        recent &&
        rows.length > recentLimit && (
          <span className="small muted">最近 {visible.length} 条</span>
        )
      }
      id="history"
      className="records-history"
    >
      {(rows.length > 0 || deletions.length > 0) && (
        <div className="between small">
          <strong>
            {grouped(data.observations.length)} 条等级记录 · 共 {grouped(line.rounds.length)} 轮
          </strong>
          {line.latest && (!recent || line.latest.id !== visible[0]?.fact.id) && (
            <span className="small muted">上次记录 {grouped(line.latest.level)} 级</span>
          )}
        </div>
      )}
      {target !== undefined ? (
        <>
          {!matched.length && (
            <p className="error" role="alert">
              当前档位找不到这条实测，可能已删除或已切换档位。
            </p>
          )}
        </>
      ) : (
        <>
          {line.mixedPlayers && (
            <p className="error">记录中有不同的玩家 ID。请先核对，再查看成长比较。</p>
          )}
          <Declines
            target={sameSlot ? query.get('decline') : null}
            focus={sameSlot && (hash === '#decline' || query.has('decline'))}
          />
          {!recent && <Rounds />}
          {recent && (filters || filter.conflict) && (
            <p className="small muted">
              {filters && <>全部历史已保存筛选 · {filters}</>}
              {filter.conflict && <> 筛选有冲突</>}
            </p>
          )}
          {!rows.length && !selected ? (
            <p className="muted small">还没有记录</p>
          ) : (
            !recent && (
              <>
                {filter.conflict && (
                  <button type="button" onClick={filter.reload}>
                    载入其他页面的筛选条件
                  </button>
                )}
                <label>
                  <span className="sr-only">搜索记录</span>
                  <input
                    type="search"
                    placeholder="搜索等级、玩家、秘境或备注"
                    value={search}
                    onChange={(e) => set({ page: 1, search: e.target.value })}
                  />
                </label>
                <details>
                  <summary>筛选{filters && ' · ' + filters}</summary>
                  <div className="records-filters">
                    <label>
                      按日期筛选
                      <input
                        type="date"
                        value={day}
                        disabled={filter.conflict}
                        onChange={(e) => change('day', e.target.value)}
                      />
                    </label>
                    <label>
                      按周期筛选
                      <select
                        value={activeCycle}
                        disabled={filter.conflict}
                        onChange={(e) => change('cycle', e.target.value)}
                      >
                        <option value="all">全部轮次</option>
                        {line.rounds
                          .map((round) => (
                            <option key={cycleId(round)} value={cycleId(round)}>
                              第 {round.number} 轮
                            </option>
                          ))
                          .reverse()}
                      </select>
                    </label>
                    <label>
                      按类型筛选
                      <select
                        value={kind}
                        disabled={filter.conflict}
                        onChange={(e) => change('kind', e.target.value)}
                      >
                        {Object.entries(categories).map(([key, name]) => (
                          <option key={key} value={key}>
                            {name}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                </details>
                {kind === 'date' && (
                  <p className="small muted">
                    仅日期的事件无法确定具体轮次。
                    {activeCycle === 'all'
                      ? '知道准确时间后，可在编辑中补全。'
                      : '请切换到全部轮次查看。'}
                  </p>
                )}
                <div className="between small">
                  <span className="muted" role="status">
                    共 {grouped(matched.length)} 条 · {data.settings.timeZone}
                  </span>
                  {selected && (
                    <button
                      type="button"
                      className="quiet small"
                      disabled={filter.conflict}
                      onClick={clear}
                    >
                      清除筛选
                    </button>
                  )}
                </div>
                {!matched.length && <p className="hint">没有符合筛选条件的记录。</p>}
              </>
            )
          )}
        </>
      )}
      {matched.length > 0 && (
        <div className="records-results" ref={list} tabIndex={-1}>
          {visible.map((row) => (
            <RecordRow
              key={row.fact.id}
              row={row}
              recent={recent}
              fromHistory={hash === '#history' || target !== undefined}
            />
          ))}
          {!recent && pages > 1 && (
            <nav className="between" aria-label="历史翻页">
              <button type="button" disabled={current === 1} onClick={() => turn(current - 1)}>
                上一页
              </button>
              <label className="row">
                第
                <select
                  aria-label="历史页码"
                  value={current}
                  onChange={(e) => turn(Number(e.target.value))}
                >
                  {Array.from({ length: pages }, (_, i) => (
                    <option key={i + 1}>{i + 1}</option>
                  ))}
                </select>{' '}
                / {pages} 页
              </label>
              <button
                type="button"
                disabled={current === pages}
                onClick={() => turn(current + 1)}
              >
                下一页
              </button>
            </nav>
          )}
        </div>
      )}
      {!recent && matched.some((row) => row.level) && (
        <details onToggle={(e) => toggle(e.currentTarget.open)}>
          <summary>导出筛选后的等级记录</summary>
          {exporting && (
            <div className="records-extra">
              <p className="small muted">全部匹配页 · 共 {exports.length} 条等级记录</p>
              <ExportButtons rows={exports} />
            </div>
          )}
        </details>
      )}
      {target === undefined && <Deleted />}
    </Card>
  )
}
