import {
  useEffect,
  useLayoutEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router'
import { useApp } from '../../app/context'
import { problem } from '../../app/files'
import { attributes, type Observation as Row, type Snapshot } from '../../domain/model'
import { grouped } from '../../domain/power'
import { formatLocal, parseLocal } from '../../domain/time'
import { protect } from '../../offline/client'
import { fields as attributeNames, units } from '../../domain/workbook'
import { Card, Icon, Modal } from '../../ui/shared'
import { moment } from '../forecast/presentation'
import { recordLink } from '../records/links'
import { BattleFields } from '../records/BattleFields'
import {
  battle,
  incomeNumber,
  nextReading,
  sameReading,
  shortGap,
  unit,
  worksheetZone,
  type Editor,
} from './form'
import { evidenceKey, saveGuard, unsavedReading } from './draft'
import { answerReset, prepareSave, recordedStart, type SavePlan } from './save'

interface Props {
  editor: Editor
  returnTo?: string
  sample: boolean
  edit?: Row
  stale: boolean
  conflict: boolean
  onEdit: (row: Row) => void
  onCancel: () => void
  capture?: ReactNode
  captureButton?: ReactNode
  captureActive: boolean
}

function spacing(seconds: number) {
  const min = Math.floor(seconds / 60)
  const sec = seconds % 60
  return [min && min + ' 分钟', sec && sec + ' 秒'].filter(Boolean).join(' ')
}

type Review = { snapshot: Snapshot; plan: SavePlan; tag: string }
type Feedback = {
  tag: string
  message: string
  failed?: boolean
  revision?: number
  id?: string
}
export function Observation({
  editor: { fields: f, patch },
  returnTo,
  sample,
  edit,
  stale,
  conflict,
  onEdit,
  onCancel,
  capture,
  captureButton,
  captureActive,
}: Props) {
  const { data, line, snapshot, batch, busy, asOf, flash } = useApp()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const location = useLocation()
  // A completed save belongs to its own route and slot. Another action
  // during the write must keep the page the player chose.
  const activePage = useRef<symbol | null>(null)
  useLayoutEffect(() => {
    activePage.current = Symbol()
    return () => {
      activePage.current = null
    }
  }, [location.key, snapshot.slot, snapshot.generation])
  const level = useRef<HTMLInputElement>(null)
  const [choice, choose] = useState(false)
  const [saving, setSaving] = useState(false)
  const [review, setReview] = useState<Review>()
  const [reply, setReply] = useState<Feedback>()
  const [affirm, confirm] = useState('')
  const [final, setFinal] = useState('')
  const [finalError, setFinalError] = useState('')
  const sending = useRef(false)
  const editing = !!edit || stale
  const originalStart = recordedStart(edit)
  const rechecking = editing && !!f.reviewVersion
  const direct = attributes.filter((key, i) => {
    const value = edit?.observedPanel?.[key]
    return (
      value !== undefined &&
      edit?.calculator &&
      value !== BigInt(edit.calculator.current[i]).toString()
    )
  })
  const separate =
    params.get('from') === 'forecast'
      ? recordLink(params, snapshot.slot, { add: 'level' })
      : '/records?from=calculator'
  const last = line.points.findLast((p) => p.observation)?.observation
  const current = f.level ?? ''
  const timestamp = f.observedAt ?? (current ? '' : formatLocal(asOf, worksheetZone, 'minute'))
  const player = f.playerId?.trim()
  const mismatch = useMemo(
    () =>
      player &&
      data.observations.find((o) => o.id !== edit?.id && o.playerId && o.playerId !== player)
        ?.playerId,
    [data.observations, player, edit],
  )
  const seconds = sample ? undefined : shortGap(data.observations, f, edit?.id)
  const proof = evidenceKey(f)
  const tag = JSON.stringify([snapshot.revision, proof])
  const checked = affirm === tag
  const disabled =
    busy ||
    saving ||
    stale ||
    conflict ||
    captureActive ||
    !!mismatch ||
    !current.trim() ||
    !timestamp ||
    (seconds !== undefined && !checked)
  const pending = review?.tag === tag ? review : undefined
  const feedback =
    reply?.tag === proof &&
    (reply.failed ||
      (reply.revision === snapshot.revision &&
        data.observations.some((row) => row.id === reply.id && sameReading(f, row))))
      ? reply
      : undefined
  useEffect(() => {
    if (pending) return protect('保存前核对')
  }, [pending])

  function quick() {
    if (unsavedReading(data.observations, f)) {
      choose(true)
      return
    }
    choose(false)
    setReply(undefined)
    const next = nextReading(Date.now())
    // Keep the current round's clock. A later reset recorded elsewhere
    // invalidates the clock on an otherwise saved calculator draft.
    if (
      f.level?.trim() &&
      f.rebirthAt &&
      parseLocal(f.rebirthAt, worksheetZone).timestamp !== line.current?.start
    )
      next.rebirthAt = ''
    patch(next)
    level.current?.focus()
    return true
  }

  // Consume the request once. Reloading the page or editing a field must
  // never restart a measurement, even when coming from another forecast view.
  const started = useRef<string | undefined>(undefined)
  const requested = params.get('quick') === '1'
  const startRequested = useEffectEvent(() => {
    const allowed = !editing && !sample && !captureActive && !conflict && !busy && !saving
    const opened = allowed && quick()
    if (!allowed) choose(true)
    const rest = new URLSearchParams(params)
    rest.delete('quick')
    void navigate(
      { search: rest.toString(), hash: '#observation' },
      {
        replace: true,
        state: opened && location.state?.returnAfterSave ? { returnAfterSave: true } : null,
      },
    )
  })
  useEffect(() => {
    if (requested && location.key !== started.current) {
      started.current = location.key
      startRequested()
    }
  }, [requested, location.key])

  function typeLevel(value: string) {
    choose(false)
    patch({
      level: value,
      ...(!sample &&
      !captureActive &&
      !current &&
      f.observedAt === undefined &&
      !f.screenshotText &&
      value
        ? { observedAt: formatLocal(Date.now(), worksheetZone) }
        : {}),
    })
  }
  function feedbackFor(message: string, failed = false) {
    setReply({ tag: proof, message, failed })
  }

  async function commit(review: Review, answer?: string | null) {
    if (disabled || sending.current) return
    let commands = review.plan.commands
    if (answer !== undefined) {
      try {
        commands = answerReset(commands, answer)
      } catch (error) {
        setFinalError(problem(error))
        return
      }
    }
    const page = activePage.current
    sending.current = true
    setSaving(true)
    setReview(undefined)
    try {
      const changes = await batch(
        commands.map((command) => ({ ...command, allowRisk: review.plan.warnings.length > 0 })),
        review.snapshot,
        (data, now) => saveGuard(data, now, f, review.plan.fact, edit),
      )
      const duplicate = changes.every((change) => change.skipped > 0)
      if (!edit && returnTo && location.state?.returnAfterSave && !duplicate) {
        // A correction remounts the editor on success and must still show
        // its result. Only automatic navigation needs the original page.
        if (activePage.current !== page) return
        flash('本次实测已保存。')
        void navigate(returnTo, { replace: true })
        return
      }
      if (edit)
        flash(
          duplicate ? '记录没有变化。' : rechecking ? '本次实测已保存。' : '上次实测已修正。',
        )
      else
        setReply({
          tag: proof,
          revision: review.snapshot.revision + 1,
          id: changes.at(-1)?.ids[0],
          message: review.plan.keptExisting
            ? duplicate
              ? '已保留原记录，没有覆盖已填内容。'
              : '已补充缺项，原记录已有的内容保持不变。'
            : duplicate
              ? '这次实测已经保存。'
              : '本次实测已保存。',
        })
    } catch (error) {
      if (activePage.current === page) feedbackFor(problem(error), true)
    } finally {
      sending.current = false
      setSaving(false)
    }
  }

  function submit(matchId?: string | null) {
    if (disabled || sample || sending.current) return
    setReply(undefined)
    setFinal('')
    setFinalError('')
    try {
      const plan = prepareSave(data, f, Date.now(), { old: edit, matchId })
      const active = { snapshot, plan, tag }
      const warnings = plan.warnings.filter(
        (message) => !checked || !message.includes('10 分钟'),
      )
      if (plan.peers.length || plan.question || warnings.length) setReview(active)
      else void commit(active)
    } catch (error) {
      feedbackFor(problem(error), true)
    }
  }

  const selectedUnit = unit(f.experienceUnit)
  const extra = useRef<HTMLDetailsElement>(null)
  const playerDetails = useRef<HTMLDetailsElement>(null)
  const checkedFields = useMemo(() => {
    if (!selectedUnit) return false
    try {
      if (f.experiencePerMinute?.trim()) incomeNumber(f.experiencePerMinute, selectedUnit)
      if (f.rebirthAt) {
        const start = parseLocal(f.rebirthAt, worksheetZone).timestamp
        if (f.observedAt && start > parseLocal(f.observedAt, worksheetZone).timestamp)
          return false
      }
      return true
    } catch {
      return false
    }
  }, [f.experiencePerMinute, f.rebirthAt, f.observedAt, selectedUnit])
  const revealBattle = !!mismatch || (!!feedback?.failed && Object.keys(battle(f)).length > 0)
  const revealExtra = sample || editing || !checkedFields || revealBattle || !!feedback?.failed
  useLayoutEffect(() => {
    if (revealExtra && extra.current) extra.current.open = true
    if (revealBattle && playerDetails.current) playerDetails.current.open = true
  }, [revealExtra, revealBattle])
  const details = (
    <details className="calc-battle" ref={playerDetails}>
      <summary>{f.screenshotText ? '核对截图中的玩家与关卡' : '玩家与关卡（选填）'}</summary>
      <BattleFields battle={battle(f)} onChange={(key, value) => patch({ [key]: value })} />
      {f.screenshotText && (
        <details>
          <summary>识别原文</summary>
          <pre>{f.screenshotText}</pre>
        </details>
      )}
    </details>
  )
  return (
    <Card
      title={
        <>
          <label htmlFor="calculator-level">观测等级</label>
          <span className="sr-only">记录</span>
        </>
      }
      actions={
        !sample &&
        !editing && (
          <>
            <button
              className="small quiet"
              onClick={quick}
              disabled={saving || busy || captureActive || conflict}
            >
              <Icon name="pencil" />
              记当前等级
            </button>
            {captureButton}
          </>
        )
      }

      icon="bar-chart-line"
      id="observation"
      className="calc-observation"
    >
      {sample ? (
        <p className="hint">试算示例 · 可修改输入，不会写入档位。</p>
      ) : editing ? (
        <div className="between">
          <strong>{rechecking ? '重新核对实测' : '修正上次记录'}</strong>
          <button onClick={onCancel} disabled={busy || saving}>
            取消编辑
          </button>
        </div>
      ) : null}
      {capture}
      {rechecking && edit?.calculator && (
        <p className="hint">
          将修订原实测 · {edit.calculator.level} 级 ·{' '}
          {edit.calculator.observedAt.replace('T', ' ')}。
          请核对记录的等级、观测时间和本轮转生起点。
        </p>
      )}
      {direct.length > 0 && (
        <p className="hint">
          记录页另有独立面板（
          {direct.map((k) => attributeNames[k] + ' ' + edit?.observedPanel?.[k]).join('、')}
          ），与原算表不一致。 在这里修改算表会保留独立面板。
        </p>
      )}
      {choice && (
        <div className="hint stack" role="group" aria-label="已有观测草稿">
          <p>这次观测尚未保存。</p>
          <div className="actions">
            <button
              onClick={() => {
                choose(false)
                level.current?.focus()
              }}
            >
              继续填写
            </button>
            <Link to={separate}>保留草稿，另记一笔</Link>
          </div>
        </div>
      )}
      {stale && (
        <p className="error" role="alert">
          {rechecking
            ? '原实测或核对输入已改变。请恢复原记录的等级、时间，或取消编辑后从记录页重新核对。'
            : '这条记录已被更改或删除。当前输入已保留，请核对后取消编辑并重新打开。'}
        </p>
      )}
      {conflict && (
        <p className="error" role="alert">
          另一页面改动了草稿，核对后再保存。
        </p>
      )}
      <form
        className="calc-entry"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <div className="calc-input">
          <input
            name="level"
            id="calculator-level"
            inputMode="numeric"
            autoComplete="off"
            placeholder="例如 1,000,000"
            ref={level}
            value={current}
            onChange={(event) => typeLevel(event.target.value)}
          />
          {!sample && (
            <button className="primary" disabled={disabled} type="submit">
              <Icon name="floppy" />
              {saving ? '保存中…' : editing ? '保存修改' : '保存本次记录'}
            </button>
          )}
        </div>
        <div className="calc-clock">
          <label htmlFor="calculator-time">观测时间（北京时间）</label>
          <input
            id="calculator-time"
            type="datetime-local"
            step="1"
            value={timestamp}
            onChange={(event) => patch({ observedAt: event.target.value })}
          />
          <button
            type="button"
            aria-label="当前时间"
            title="当前时间"
            onClick={() => patch({ observedAt: formatLocal(Date.now(), worksheetZone) })}
          >
            <Icon name="clock" />
            <span>当前时间</span>
          </button>
        </div>
        {mismatch && (
          <p className="error" role="alert">
            本档玩家 ID {mismatch} 与本次的 {player} 不同，请核对或
            <Link to="/settings">切换档位</Link>。
          </p>
        )}
        {seconds !== undefined && (
          <div className="hint calc-check">
            <p>与相邻记录相隔 {spacing(seconds)}，请核对。</p>
            <label>
              <input
                type="checkbox"
                checked={checked}
                onChange={(e) => confirm(e.target.checked ? tag : '')}
              />
              已核对等级和时间
            </label>
          </div>
        )}
      </form>
      {feedback && (
        <p
          role={feedback.failed ? 'alert' : 'status'}
          className={feedback.failed ? 'error' : 'good'}
        >
          {feedback.message}
        </p>
      )}
      {pending && (
        <Modal
          title={
            pending.plan.peers.length
              ? '核对同刻记录'
              : pending.plan.question
                ? '转生前是多少级？'
                : '核对记录'
          }
          onClose={() => setReview(undefined)}
        >
          {pending.plan.peers.length ? (
            <>
              <p>
                同一时刻已有这个等级。选择对应记录只补充缺项，保留原有的值。也可以独立保存。
              </p>
              {pending.plan.peers.map((peer, i) => (
                <button key={peer.id} onClick={() => submit(peer.id)}>
                  对应第 {i + 1} 条 ·{' '}
                  {'level' in peer ? grouped(peer.level) + ' 级' : '转生起点'}
                </button>
              ))}
              <button onClick={() => submit(null)}>独立保存</button>
            </>
          ) : (
            <>
              {pending.plan.warnings.map((w) => (
                <p className="error" key={w}>
                  {w}
                </p>
              ))}
              {pending.plan.question ? (
                <form
                  className="stack"
                  onSubmit={(e) => {
                    e.preventDefault()
                    void commit(pending, final)
                  }}
                >
                  <p>
                    转生时间 ·{' '}
                    {(pending.plan.fact.level === '1' ? f.observedAt : f.rebirthAt)?.replace(
                      'T',
                      ' ',
                    )}
                  </p>
                  <p className="muted">
                    {pending.plan.question.estimate
                      ? '上轮最近实测为 ' +
                        grouped(pending.plan.question.estimate) +
                        ' 级。跳过后按上次实测估计。'
                      : '跳过后保留转生起点。'}
                  </p>
                  <label>
                    转生前等级
                    <input
                      inputMode="numeric"
                      value={final}
                      onChange={(e) => setFinal(e.target.value)}
                    />
                  </label>
                  {finalError && (
                    <p className="error" role="alert">
                      {finalError}
                    </p>
                  )}
                  <div className="actions">
                    <button type="submit" className="primary">
                      确认保存
                    </button>
                    <button type="button" onClick={() => void commit(pending, null)}>
                      跳过
                    </button>
                  </div>
                </form>
              ) : (
                <div className="actions">
                  <button className="primary" onClick={() => void commit(pending)}>
                    {pending.plan.warnings.some((s) => s.includes('下降'))
                      ? '确认等级下降并保存'
                      : '仍然保存'}
                  </button>
                  <button onClick={() => setReview(undefined)}>返回修改</button>
                </div>
              )}
            </>
          )}
        </Modal>
      )}
      {!sample && !editing && last && (
        <div className="between calc-last">
          <div className="small muted calc-last-reading" id="calc-last-reading">
            <span>最近实测 · {grouped(last.level)} 级</span>
            <span>{moment(last.time.timestamp, worksheetZone)}</span>
          </div>
          <button
            className="small quiet"
            onClick={() => onEdit(last)}
            disabled={busy || saving || captureActive}
          >
            修正上次
          </button>
        </div>
      )}
      <details className="calc-extra" ref={extra}>
        <summary>
          {f.experiencePerMinute || f.rebirthAt || f.screenshotText
            ? [
                f.experiencePerMinute && f.experiencePerMinute + (selectedUnit || '') + '/分',
                f.rebirthAt && '起点 ' + f.rebirthAt.slice(5, 16).replace('T', ' '),
                f.screenshotText && '截图',
              ]
                .filter(Boolean)
                .join(' · ')
            : '经验收益与转生时间（选填）'}
        </summary>
        <div className="calc-income">
          <label>
            每分钟经验收益
            <input
              inputMode="decimal"
              id="calculator-income"
              autoComplete="off"
              value={f.experiencePerMinute ?? ''}
              onChange={(event) => patch({ experiencePerMinute: event.target.value })}
            />
          </label>
          <label>
            经验单位
            <select
              value={selectedUnit ?? ''}
              aria-invalid={!selectedUnit}
              onChange={(event) => patch({ experienceUnit: event.target.value })}
            >
              {!selectedUnit && (
                <option value="" disabled>
                  {f.experienceUnit}（待核实）
                </option>
              )}
              {units.map((u) => (
                <option key={u}>{u}</option>
              ))}
            </select>
          </label>
        </div>
        <label>
          转生时间（北京时间）
          <input
            type="datetime-local"
            step="1"
            readOnly={!!originalStart}
            value={f.rebirthAt ?? ''}
            onChange={(event) => patch({ rebirthAt: event.target.value })}
          />
        </label>
        {rechecking ? (
          <p className="small muted">按已有轮次核对时间，保留原转生记录。</p>
        ) : originalStart ? (
          <p className="small muted">
            这里保留当时填写的时间。请在<Link to="/records#history">记录</Link>中修改转生事件。
          </p>
        ) : (
          f.rebirthAt &&
          !sample && (
            <p className="small muted">
              保存观测时将同时记录该转生起点。录入 1 级时使用观测时间。
            </p>
          )
        )}

        {!sample && !!f.screenshotText && (
          <>
            {f.screenshotText
              .split('\n')
              .slice(0, 3)
              .filter((line) => line.startsWith('时间取自'))
              .map((line) => (
                <p className="muted small" key={line}>
                  {line}
                </p>
              ))}
          </>
        )}
        {!sample && details}
      </details>
    </Card>
  )
}
