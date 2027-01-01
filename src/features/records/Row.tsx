import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { useApp } from '../../app/context'
import { problem } from '../../app/files'
import { undoTarget } from '../../domain/actions/undo'
import { phaseLabels } from '../../domain/ledger'
import type { Snapshot } from '../../domain/model'
import { cube, formatPower, grouped } from '../../domain/power'
import { Icon } from '../../ui/shared'
import { TransactionEvidence } from '../ledger'
import { displayRealm } from '../skins/catalog'
import { Evidence } from './Evidence'
import { caption, shownTime, type HistoryRow } from './list'
import { worksheetMismatch } from './measurements'
import { recordLink } from './links'
import { sameRevision } from './useRecordSave'

type Action = 'delete' | 'undo' | 'earlier' | 'later'
const labels = {
  delete: '确认删除',
  undo: '确认撤销修改',
  earlier: '确认前移',
  later: '确认后移',
}
export function RecordRow({
  row,
  fromHistory,
  recent,
}: {
  row: HistoryRow
  fromHistory: boolean
  recent: boolean
}) {
  const { snapshot, data, slot, save, busy, flash, asOf } = useApp()
  const [query] = useSearchParams()
  const [confirm, setConfirm] = useState<{ action: Action; expected: Snapshot }>()
  const [error, setError] = useState('')
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const { fact } = row
  const name = caption(fact)
  const reading = 'level' in fact ? (fact.calculator ?? fact.calculatorReading) : undefined
  const mismatch = 'level' in fact ? worksheetMismatch(fact, row.start) : ''
  const time = shownTime(fact, data.settings.timeZone)
  const blocked = busy || pending
  const target = confirm?.action
  const stale = !!confirm && !sameRevision(confirm.expected, snapshot)
  const undo = open || target === 'undo' ? undoTarget(data, fact) : undefined
  const previous = undo?.prior
  function ask(action?: Action) {
    setConfirm(action ? { action, expected: snapshot } : undefined)
    setError('')
  }
  async function commit() {
    if (!confirm || blocked || stale) return
    const { expected, action } = confirm
    setPending(true)
    try {
      const id = fact.id
      const result = await save(
        action === 'delete' || action === 'undo'
          ? { type: action, id }
          : { type: 'move', id, direction: action === 'earlier' ? -1 : 1 },
        expected,
      )
      flash(
        result.skipped
          ? '记录没有变化。'
          : action === 'delete'
            ? '已删除记录，保留删除凭据。'
            : action === 'undo'
              ? '已恢复上一版。'
              : '已调整同刻顺序。',
      )
      ask()
    } catch (cause) {
      setError(problem(cause))
    } finally {
      setPending(false)
    }
  }
  const other = target === 'earlier' ? row.earlier : row.later
  const adjacent =
    target === 'earlier' || target === 'later'
      ? (data.observations.find((o) => o.id === other) ??
        data.events.find((e) => e.id === other))
      : undefined
  return (
    <article aria-label={name + ' · ' + time} className="records-row wrap">
      <div className="between">
        <div>
          <strong className="records-title">{name}</strong>
          {row.at > asOf && <span className="small danger"> · 晚于现在</span>}
          <p className="muted small">{time}</p>
        </div>
        <div className="row">
          <Link
            className="button quiet small"
            to={recordLink(query, slot, {
              edit: fact.id,
              ...(fromHistory ? { from: 'history' } : {}),
            })}
          >
            编辑
          </Link>
          <button
            type="button"
            className="quiet small danger"
            onClick={() => ask('delete')}
            disabled={blocked}
          >
            删除
          </button>
        </div>
      </div>
      {'level' in fact && (
        <>
          <div className="row small">
            <span>理论神力 {formatPower(cube(fact.level))}</span>
            {fact.observedRealm && <span>{displayRealm(fact.observedRealm)}</span>}
            {fact.confirmedFinalLevel && (
              <span>转生前 {grouped(fact.confirmedFinalLevel)} 级（已记录）</span>
            )}
          </div>
          {!recent && reading?.experiencePerMinute && (
            <p className="small">
              每分钟经验 {reading.experiencePerMinute} {reading.experienceUnit}
            </p>
          )}
          {mismatch && (
            <p className="small">
              <span className="danger">{mismatch}</span>{' '}
              <Link
                to={`/calculator?review=${encodeURIComponent(fact.id)}&slot=${slot}&revision=${snapshot.revision}&generation=${snapshot.generation}#observation`}
              >
                重新核对实测
              </Link>
            </p>
          )}
          {!recent && (fact.playerName || fact.playerId) && (
            <p className="small">
              {[fact.playerName, fact.playerId && 'ID ' + fact.playerId]
                .filter(Boolean)
                .join(' · ')}
            </p>
          )}
        </>
      )}
      {fact.note && <p className="records-note small">{fact.note}</p>}
      {row.pair && (
        <p className="muted small">已与同刻{'level' in fact ? '转生' : '1 级'}配对</p>
      )}
      {(row.earlier || row.later) && (
        <div className="actions small">
          <span className="muted">{fact.time.precision === 'date' ? '同日' : '同刻'}顺序</span>
          <button
            type="button"
            disabled={blocked || !row.earlier}
            className="quiet small"
            onClick={() => ask('earlier')}
          >
            <Icon name="arrow-up" />
            前移
          </button>
          <button
            type="button"
            disabled={blocked || !row.later}
            className="quiet small"
            onClick={() => ask('later')}
          >
            <Icon name="arrow-down" />
            后移
          </button>
        </div>
      )}
      <details onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary>
          详情与修订{fact.revisions ? ' · ' + fact.revisions.length + ' 次' : ''}
        </summary>
        {open && (
          <>
            <Evidence row={fact} />
            {undo?.error && <p className="error">{undo.error}</p>}
            {undo && !undo.error && (
              <button
                type="button"
                className="small"
                disabled={blocked}
                onClick={() => ask('undo')}
              >
                撤销上次修改
              </button>
            )}
          </>
        )}
      </details>
      {target && confirm && (
        <div className="subtle records-evidence" role="group" aria-label={labels[target]}>
          {stale ? (
            <p role="alert" className="danger">
              本档已更新，请取消后重新核对。
            </p>
          ) : (
            <>
              {target === 'delete' ? (
                <p>删除「{name}」？记录将退出统计，保留删除前的内容。</p>
              ) : target === 'undo' && undo ? (
                <>
                  {previous ? (
                    <>
                      <p>
                        恢复为 {shownTime(previous, data.settings.timeZone)} 的「
                        {caption(previous)}
                        」？
                      </p>
                      {'type' in previous && (
                        <TransactionEvidence event={previous} balances={[]} />
                      )}
                    </>
                  ) : (
                    <p>撤销上次余额修改？</p>
                  )}
                  {undo.balances?.map(({ phase, powerRaw }) => (
                    <p key={phase}>
                      {phaseLabels[phase]}将恢复为
                      {powerRaw === null ? '未记录' : grouped(powerRaw) + ' 原始神力'}
                    </p>
                  ))}
                </>
              ) : adjacent ? (
                <p>
                  移至「{caption(adjacent)}」{target === 'earlier' ? '之前' : '之后'}
                  ？分轮和统计会随顺序更新。
                </p>
              ) : null}
              {error && (
                <p role="alert" className="error">
                  {error}
                </p>
              )}
            </>
          )}
          <div className="actions">
            <button
              type="button"
              disabled={blocked || stale}
              className={target === 'delete' ? 'danger' : 'primary'}
              onClick={commit}
            >
              {labels[target]}
            </button>
            <button type="button" disabled={blocked} onClick={() => ask()}>
              取消
            </button>
          </div>
        </div>
      )}
    </article>
  )
}
