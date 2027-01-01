import { useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { useApp, useFields } from '../app/context'
import { problem } from '../app/files'
import { preview, type Command } from '../domain/actions'
import {
  isTransaction,
  latestMeasurement,
  ledger,
  phaseLabels,
  settlement,
  transactionInput,
  transactionTime,
  unpairedStarts,
  type Transaction,
} from '../domain/ledger'
import {
  attributes,
  type Balance,
  type GrowthEvent,
  type Instant,
  type Journal,
  type Panel,
  type Phase,
  type Snapshot,
} from '../domain/model'
import { formatPower, grouped, parsePower, powerUnits } from '../domain/power'
import {
  displayTime,
  formatHistoryTime,
  formatLocal,
  offsetChoices,
  startOfDay,
} from '../domain/time'
import { compareOrder } from '../domain/timeline'
import { fields as labels } from '../domain/workbook'
import { Card, Icon, Modal, TextField } from '../ui/shared'
import { recordLink, returnLink } from './records/links'
import './ledger.css'

type Form = Record<string, string>
type Patch = (changes: Form) => void
type Rebirth = Extract<GrowthEvent, { type: 'rebirth' }>
const phases: Phase[] = ['beforeSettlement', 'afterSettlement', 'afterPurchase']
function transactionLink(slot: Snapshot['slot'], params: Form) {
  return '/records?' + new URLSearchParams({ ...params, slot }) + '#ledger'
}

function panelText(values: Panel) {
  return attributes
    .filter((key) => values[key] !== undefined)
    .map((key) => labels[key] + ' ' + values[key])
    .join('、')
}

export function TransactionEvidence({
  event,
  balances,
}: {
  event: GrowthEvent
  balances: readonly Balance[]
}) {
  const { snapshot } = useApp()
  if (!isTransaction(event)) return null
  const linked = balances.filter((b) => b.eventId === event.id)
  return (
    <div className="ledger-evidence wrap small">
      {event.type === 'rebirth' ? (
        <>
          {event.confirmedFinalLevel && (
            <p>转生前 {grouped(event.confirmedFinalLevel)} 级（已记录）</p>
          )}
          <p>实际结算神力 {event.actualSettledPowerRaw ?? '未记录'}</p>
        </>
      ) : (
        <>
          <p>实际花费神力 {event.costPowerRaw ?? '未记录'}</p>
          {event.rebirthId && (
            <Link to={transactionLink(snapshot.slot, { edit: event.rebirthId })}>
              关联转生 · 查看原记录
            </Link>
          )}
          {event.before && <p>购买前面板 · {panelText(event.before)}</p>}
          {event.after && <p>购买后面板 · {panelText(event.after)}</p>}
          {event.beforeMeasurement && (
            <p className="muted">
              购买前采用计算器实测 {event.beforeMeasurement.observationId}，核对于{' '}
              {formatLocal(event.beforeMeasurement.asOf, event.time.timeZone).replace('T', ' ')}
              。
            </p>
          )}
        </>
      )}
      {linked.map((b) => {
        const raw = b.versions.at(-1)?.powerRaw
        return (
          <p key={b.id}>
            {phaseLabels[b.phase]} {raw ?? '已撤回'}
          </p>
        )
      })}
      {linked.length > 0 && (
        <details>
          <summary>余额来源与修订</summary>
          {linked.map((b) => (
            <div key={b.id}>
              <strong>{phaseLabels[b.phase]} · 手填</strong>
              <ol>
                {b.versions.map((v, i) => (
                  <li key={i}>
                    {v.powerRaw ?? '撤回'} · {displayTime(v.time)} ·{' '}
                    {formatLocal(v.knownAt, v.time.timeZone).replace('T', ' ')} 录入
                  </li>
                ))}
              </ol>
            </div>
          ))}
        </details>
      )}
    </div>
  )
}

function Amount({
  name,
  label,
  form,
  patch,
}: {
  name: string
  label: string
  form: Form
  patch: Patch
}) {
  const unit = name + 'Unit'
  return (
    <div className="ledger-amount">
      <TextField
        label={label}
        inputMode="decimal"
        value={form[name] ?? ''}
        onChange={(value) => patch({ [name]: value })}
      />
      <label>
        单位
        <select
          aria-label={label + '单位'}
          value={form[unit] ?? ''}
          onChange={(e) => patch({ [unit]: e.target.value })}
        >
          <option value="">原始值</option>
          {powerUnits.map((unit) => (
            <option key={unit}>{unit}</option>
          ))}
        </select>
      </label>
    </div>
  )
}

function Conflict({ reload }: { reload: () => void }) {
  return (
    <div className="error" role="alert">
      另一页面改过草稿，本页输入已保留。请核对后选择要使用的版本。
      <button type="button" onClick={reload}>
        放弃本页输入并读取新草稿
      </button>
    </div>
  )
}

// A draft can change in another tab without changing the journal revision.
// Compare the rendered input against the transaction copy before clearing it.
function takeDraft(data: Journal, key: string, visible: Form) {
  const saved = data.drafts[key]
  if (saved !== JSON.stringify(visible) && (saved !== undefined || Object.keys(visible).length))
    throw Error('草稿已在另一页面更新，请核对新版本。')
  delete data.drafts[key]
}

function SettlementDialog({
  event,
  expected,
  close,
}: {
  event: Rebirth
  expected: Snapshot
  close: () => void
}) {
  const { save, busy, flash } = useApp()
  const key = 'settlement.' + event.id
  const { fields, replace, conflict, reload } = useFields(key)
  const legacy = new Map(expected.data.workspace.map((item) => [item.id, item.value]))
  const matches = legacy.get('overview.settlementEvent') === event.id
  const restored =
    matches && !Object.hasOwn(expected.data.drafts, key) && !Object.keys(fields).length
  const form = restored
    ? {
        amount: legacy.get('overview.settlementAmount') ?? '',
        amountUnit: legacy.get('overview.settlementUnit') ?? '',
      }
    : fields
  const [error, setError] = useState('')
  const saving = useRef(false)
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy || saving.current || conflict) return
    saving.current = true
    setError('')
    try {
      if (!form.amount?.trim()) throw Error('请填写游戏中实际到账的神力。')
      const raw = parsePower(form.amount, form.amountUnit ?? '').toString()
      const fact = settlement(expected.data, event.id, raw, Date.now())
      await save({ type: 'put', fact }, expected, (data, now) => {
        settlement(data, event.id, raw, now)
        takeDraft(data, key, fields)
        if (matches) data.drafts[key] = '{}'
      })
      flash('本轮实际到账已保存。')
      close()
    } catch (reason) {
      setError(problem(reason))
    } finally {
      saving.current = false
    }
  }
  return (
    <Modal
      title="补记实际到账"
      onClose={() => {
        if (!saving.current) close()
      }}
    >
      <form className="stack" onSubmit={submit}>
        <p>
          转生时间 {displayTime(event.time)} · {event.time.timeZone}
        </p>
        <p className="muted small">按游戏内实际收到的神力填写。确认未收到可填 0。</p>
        {restored && <p className="hint small">已带入这次转生的旧版草稿，请核对后保存。</p>}
        <Amount
          name="amount"
          label="实际到账"
          form={form}
          patch={(changes) => {
            setError('')
            replace({ ...form, ...changes })
          }}
        />
        {conflict && <Conflict reload={reload} />}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="actions">
          <button className="primary" disabled={busy || conflict}>
            保存到账
          </button>
          <button type="button" disabled={busy} onClick={close}>
            稍后再填
          </button>
        </div>
      </form>
    </Modal>
  )
}

export function CurrentSettlement() {
  const { line, snapshot, busy } = useApp()
  const event = line.current?.points[0]?.event
  const [dialog, open] = useState<{ event: Rebirth; expected: Snapshot }>()
  if (event?.type !== 'rebirth' && !dialog) return null
  return (
    <>
      {event?.type === 'rebirth' && (
        <section className="subtle between ledger-current" aria-label="本轮待办">
          {event.actualSettledPowerRaw === undefined ? (
            <>
              <div>
                <strong>本轮待办</strong>
                <p className="small muted">{displayTime(event.time)} 转生</p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => open({ event, expected: snapshot })}
              >
                补记实际到账
              </button>
            </>
          ) : (
            <>
              <details>
                <summary>本轮实际到账 {formatPower(event.actualSettledPowerRaw)}</summary>
                <p className="wrap small">原始神力 {event.actualSettledPowerRaw}</p>
              </details>
              <Link to={transactionLink(snapshot.slot, { from: 'overview', edit: event.id })}>
                核对记录
              </Link>
            </>
          )}
        </section>
      )}
      {dialog && <SettlementDialog {...dialog} close={() => open(undefined)} />}
    </>
  )
}

function stamp(time: Instant) {
  const text = formatHistoryTime(time)
  const offset = text.match(/[+-]\d\d:\d\d$/)?.[0] ?? ''
  return { time: text.slice(0, text.length - offset.length), offset }
}
function timestamp(at: number, zone: string) {
  return stamp({ timestamp: Math.floor(at / 1000) * 1000, timeZone: zone, precision: 'second' })
}
function begin(
  snapshot: Snapshot,
  kind: Transaction['type'],
  old: Transaction | undefined,
  query: URLSearchParams,
  now: number,
): Form {
  const { data } = snapshot
  const zone = old?.time.timeZone ?? data.settings.timeZone
  const at = query.get('at')
  const supplied = at && /^\d{1,13}$/.test(at) ? Number(at) : now
  const clock = old?.time
  const form: Form = {
    kind,
    id: old?.id ?? crypto.randomUUID(),
    revision: String(snapshot.revision),
    note: old?.note ?? '',
    zone,
    ...(!clock
      ? timestamp(supplied, zone)
      : clock.precision === 'date'
        ? { time: clock.date, dateOnly: '1' }
        : stamp(clock)),
  }
  if (old?.type === 'rebirth') {
    form.amount = old.actualSettledPowerRaw ?? ''
    form.final = old.confirmedFinalLevel ?? ''
  } else if (kind === 'upgrade') {
    const purchase = old?.type === 'upgrade' ? old : undefined
    form.name = purchase?.upgradeName ?? ''
    form.amount = purchase?.costPowerRaw ?? ''
    form.rebirthId = old ? (purchase?.rebirthId ?? '') : (query.get('rebirthId') ?? '')
    if (purchase?.beforeMeasurement) {
      form.measurementId = purchase.beforeMeasurement.observationId
      form.measuredAt = String(purchase.beforeMeasurement.asOf)
    }
    for (const key of attributes) {
      form['before.' + key] = purchase?.before?.[key] ?? ''
      form['after.' + key] = purchase?.after?.[key] ?? ''
    }
  }
  if (old)
    for (const b of data.balances) {
      if (b.eventId === old.id) form[b.phase] = b.versions.at(-1)?.powerRaw ?? ''
    }
  return form
}

function offsets(time: string, zone: string) {
  try {
    return offsetChoices(time, zone)
  } catch {
    return []
  }
}

function Timing({ form, patch, zone }: { form: Form; patch: Patch; zone: string }) {
  const choices = offsets(form.time, zone)
  const dated = form.dateOnly === '1'
  return (
    <div className="ledger-timing">
      <TextField
        label={
          (form.kind === 'rebirth' ? '转生' : '购买') + (dated ? '日期' : '时间') + ' · ' + zone
        }
        value={form.time}
        onChange={(time) => patch({ time, offset: '' })}
        type={dated ? 'date' : 'datetime-local'}
        step={1}
      />
      {form.priorDate && (
        <span className="small muted">原记录日期 {form.priorDate}，请填写准确时刻。</span>
      )}
      {choices.length > 1 && (
        <label>
          重复时刻的 UTC 偏移
          <select value={form.offset ?? ''} onChange={(e) => patch({ offset: e.target.value })}>
            <option value="">请选择</option>
            {choices.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
      )}
      {dated ? (
        <button
          type="button"
          onClick={() => patch({ dateOnly: '', priorDate: form.time, time: '' })}
        >
          补充时刻
        </button>
      ) : (
        <button type="button" onClick={() => patch(timestamp(Date.now(), zone))}>
          当前时间
        </button>
      )}
    </div>
  )
}

function PurchaseFields({
  form,
  patch,
  snapshot,
  old,
}: {
  form: Form
  patch: Patch
  snapshot: Snapshot
  old?: Transaction
}) {
  const { data } = snapshot
  const [report, notice] = useState('')
  const resets = useMemo(
    () =>
      data.events
        .filter((e): e is Rebirth => e.type === 'rebirth')
        .sort((a, b) => b.time.timestamp - a.time.timestamp || compareOrder(b, a)),
    [data],
  )
  const linked = !!form.measurementId
  const dated = form.dateOnly === '1'
  function useMeasurement() {
    try {
      const time = transactionTime(form, old?.time.timeZone ?? data.settings.timeZone)
      if (time.precision === 'date') throw Error('请先补充购买时刻。')
      const found = latestMeasurement(data, time, old)
      if (!found) throw Error('购买前没有可用的五项计算器实测，请手填已知项。')
      const changes: Form = { measurementId: found.row.id, measuredAt: String(Date.now()) }
      for (const key of attributes) changes['before.' + key] = found.panel[key] ?? ''
      patch(changes)
      notice('已采用 ' + displayTime(found.row.time) + ' 的面板，请核对购买前各项。')
    } catch (reason) {
      notice(problem(reason))
    }
  }
  return (
    <>
      <div className="grid">
        <TextField label="强化名称" value={form.name} onChange={(name) => patch({ name })} />
        <label>
          关联转生
          <select
            value={form.rebirthId}
            disabled={dated}
            onChange={(e) => patch({ rebirthId: e.target.value })}
          >
            <option value="">独立购买</option>
            {form.rebirthId && !resets.some((r) => r.id === form.rebirthId) && (
              <option value={form.rebirthId}>原转生已不存在，请重选</option>
            )}
            {resets.map((r) => (
              <option key={r.id} value={r.id}>
                {displayTime(r.time)} · 顺序 {r.sequence}
                {r.note ? ' · ' + r.note : ''}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="grid">
        <Amount name="amount" label="实际花费" form={form} patch={patch} />
        {!dated && <Amount name="afterPurchase" label="购买后余额" form={form} patch={patch} />}
      </div>
      {dated && <p className="hint">这笔购买只记录了日期。补充时刻后可记余额或关联转生。</p>}
      <div className="ledger-panels stack">
        <div className="between">
          <strong>购买前后面板</strong>
          {linked ? (
            <button
              type="button"
              className="small"
              onClick={() => {
                patch({ measurementId: '', measuredAt: '' })
                notice('已解除面板关联，可逐项修正。')
              }}
            >
              改为手填
            </button>
          ) : (
            !dated && (
              <button type="button" className="small" onClick={useMeasurement}>
                采用最近一次五项实测
              </button>
            )
          )}
        </div>
        {(report || linked) && (
          <p role="status" className="small muted">
            {report || '购买前已关联计算器实测。'}
          </p>
        )}
        <div className="ledger-panel-grid">
          <span>属性</span>
          <span>购买前</span>
          <span>购买后</span>
          {attributes.map((key) => (
            <div className="ledger-panel-row" key={key}>
              <span>{labels[key]}</span>
              <input
                inputMode="numeric"
                aria-label={'购买前' + labels[key]}
                readOnly={linked}
                value={form['before.' + key] ?? ''}
                onChange={(e) => patch({ ['before.' + key]: e.target.value })}
              />
              <input
                inputMode="numeric"
                aria-label={'购买后' + labels[key]}
                value={form['after.' + key] ?? ''}
                onChange={(e) => patch({ ['after.' + key]: e.target.value })}
              />
            </div>
          ))}
        </div>
      </div>
    </>
  )
}

function Editor({
  kind,
  oldId,
  query,
  back,
}: {
  kind: Transaction['type']
  oldId?: string
  query: URLSearchParams
  back: string
}) {
  const { snapshot, batch, flash, busy } = useApp()
  const navigate = useNavigate()
  const [expected, pin] = useState(snapshot)
  const old = expected.data.events.find(
    (e): e is Transaction => e.id === oldId && isTransaction(e),
  )
  const latest = snapshot.data.events.find(
    (e): e is Transaction => e.id === oldId && isTransaction(e),
  )
  const zone = old?.time.timeZone ?? expected.data.settings.timeZone
  const [initial, setInitial] = useState(() => begin(expected, kind, old, query, Date.now()))
  const draftScope = oldId
    ? 'edit.' + oldId
    : 'new.' + JSON.stringify([query.get('rebirthId'), query.get('at')])
  const key = 'ledger.' + kind + '.' + draftScope
  const { fields, replace, conflict, reload } = useFields(key)
  const form = { ...initial, ...fields }
  const [error, setError] = useState('')
  const [warnings, ask] = useState<string[]>([])
  const [discard, confirmDiscard] = useState(false)
  const [saving, setSaving] = useState(false)
  const stale =
    expected.revision !== snapshot.revision ||
    String(expected.revision) !== form.revision ||
    form.zone !== zone
  const reset = kind === 'rebirth'
  const starts = useMemo(
    () => (reset && !oldId ? unpairedStarts(expected.data) : []),
    [reset, oldId, expected.data],
  )
  function chooseStart(id: string) {
    const point = starts.find((row) => row.id === id)
    const was = starts.find((row) => row.id === form.startId)
    const final =
      form.final === undefined || form.final === (was?.confirmedFinalLevel ?? '')
        ? (point?.confirmedFinalLevel ?? '')
        : form.final
    edit({ startId: id, final })
  }
  const fromPlan = back.startsWith('/forecast')
  function edit(changes: Form) {
    setError('')
    ask([])
    replace({ ...form, ...changes })
  }
  function clear() {
    replace({})
    pin(snapshot)
    setInitial(
      begin(
        snapshot,
        kind,
        snapshot.data.events.filter(isTransaction).find((e) => e.id === oldId),
        query,
        Date.now(),
      ),
    )
    setError('')
    ask([])
    confirmDiscard(false)
  }
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (stale || conflict || busy || saving) return
    setSaving(true)
    setError('')
    try {
      const { fact, balances, beforeId } = transactionInput(
        expected.data,
        { ...form, kind },
        oldId,
      )
      const command: Command = { type: 'put', fact, beforeId }
      const check = preview(expected.data, command, Date.now())
      const messages = [...check.warnings]
      if (fact.type === 'rebirth') {
        const same = expected.data.events.find(
          (e) =>
            e.id !== fact.id &&
            e.type === 'rebirth' &&
            e.time.timestamp === fact.time.timestamp,
        )
        if (same) messages.push('同刻已有转生，继续保存将分别记账。')
        if (
          check.ids.some((id) =>
            expected.data.observations.some((o) => o.id === id && o.level === '1'),
          )
        )
          messages.push('同刻的 1 级记录将同步更新转生前等级。')
      }
      if (messages.length && JSON.stringify(messages) !== JSON.stringify(warnings)) {
        ask(messages)
        return
      }
      command.allowRisk = messages.length > 0
      const commands: Command[] = [command]
      for (const phase of phases) {
        const powerRaw = balances[phase]
        if (powerRaw !== undefined)
          commands.push({ type: 'balance', eventId: fact.id, phase, powerRaw })
      }
      await batch(commands, expected, (data) => takeDraft(data, key, fields))
      flash(old ? '交易记录已修正。' : reset ? '转生记录已保存。' : '购买记录已保存。')
      navigate(back, { replace: true })
    } catch (reason) {
      setError(problem(reason))
    } finally {
      setSaving(false)
    }
  }
  const action = old ? '保存修改' : reset ? '保存转生' : '保存购买'
  return (
    <form className="stack" onSubmit={submit}>
      <div className="between">
        <h3>
          {old ? '修正' : '记录'}
          {reset ? '转生' : '购买'}
        </h3>
        <Link to={back}>
          {fromPlan
            ? '返回原计划'
            : back === '/overview'
              ? '返回概览'
              : back === '/calculator'
                ? '返回计算器'
                : back.endsWith('#history')
                  ? '返回全部历史'
                  : '返回账本'}
        </Link>
      </div>
      <p className="small muted">
        仅填写游戏中确认的数值。留空表示未知，确认是零请填 0。
        {old && '清空已记录的余额会撤回该读数，保留历史版本。'}
      </p>
      <fieldset className="ledger-fields stack" disabled={busy || saving}>
        {reset && !oldId && (starts.length > 0 || !!form.startId) && (
          <label>
            对应的 1 级实测
            <select
              value={form.startId ?? ''}
              onChange={(e) => chooseStart(e.currentTarget.value)}
            >
              <option value="">手动填写转生时间</option>
              {form.startId && !starts.some((row) => row.id === form.startId) && (
                <option value={form.startId}>原实测已变更，请重选</option>
              )}
              {starts.map((row) => (
                <option value={row.id} key={row.id}>
                  {displayTime(row.time)} · {row.time.timeZone} · 顺序 {row.sequence}
                </option>
              ))}
            </select>
          </label>
        )}
        {reset && !oldId && form.startId ? (
          <p className="small muted">沿用所选实测的时间，转生与该笔 1 级合为同一轮起点。</p>
        ) : (
          <Timing form={form} patch={edit} zone={zone} />
        )}
        {reset ? (
          <>
            <div className="grid">
              <TextField
                label="转生前等级"
                inputMode="numeric"
                value={form.final ?? ''}
                onChange={(final) => edit({ final })}
              />
              <Amount name="amount" label="实际到账" form={form} patch={edit} />
            </div>
            <div className="grid">
              <Amount name="beforeSettlement" label="结算前余额" form={form} patch={edit} />
              <Amount name="afterSettlement" label="结算后余额" form={form} patch={edit} />
            </div>
          </>
        ) : (
          <PurchaseFields form={form} patch={edit} old={old} snapshot={expected} />
        )}
        <TextField label="交易备注" value={form.note} onChange={(note) => edit({ note })} />
      </fieldset>
      {conflict && <Conflict reload={reload} />}
      {stale && (
        <div role="alert" className="error">
          本档记录已更新，草稿已保留。请先核对最新记录。
          {latest && (
            <>
              <p>
                当前记录 · {displayTime(latest.time)} ·{' '}
                {latest.type === 'rebirth' ? '转生' : latest.upgradeName}
              </p>
              <TransactionEvidence event={latest} balances={snapshot.data.balances} />
              {latest.note && <p>备注 {latest.note}</p>}
            </>
          )}
          {form.zone === (latest?.time.timeZone ?? snapshot.data.settings.timeZone) && (
            <button
              type="button"
              disabled={busy || conflict || saving}
              onClick={() => {
                pin(snapshot)
                edit({ revision: String(snapshot.revision) })
              }}
            >
              已核对，沿用本页输入
            </button>
          )}
        </div>
      )}
      {warnings.length > 0 && (
        <div role="alert" className="hint">
          {warnings.join(' ')}
        </div>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="actions">
        <button className="primary" disabled={busy || saving || conflict || stale}>
          {saving ? '保存中…' : warnings.length ? '确认并' + action : action}
        </button>
        <button
          type="button"
          disabled={busy || saving || conflict}
          onClick={() => confirmDiscard(true)}
        >
          放弃草稿
        </button>
      </div>
      {discard && (
        <Modal title="放弃这笔交易草稿？" onClose={() => confirmDiscard(false)}>
          <p>这次尚未提交的输入会被清除。已保存的记录保持原样。</p>
          <div className="actions">
            <button type="button" onClick={() => confirmDiscard(false)}>
              继续填写
            </button>
            <button type="button" className="danger" onClick={clear}>
              确认放弃
            </button>
          </div>
        </Modal>
      )}
    </form>
  )
}

function eventTime(event: Transaction) {
  return event.time.precision === 'date' ? startOfDay(event.time) : event.time.timestamp
}
function EarlierDraft({ workspace }: { workspace: Journal['workspace'] }) {
  const saved = new Map(workspace.map((row) => [row.id, row.value]))
  const kind = saved.get('entry.kind')
  if (kind !== 'rebirth' && kind !== 'upgrade') return null
  const reset = kind === 'rebirth'
  const names: Form = {
    instant: '时刻',
    day: '日期',
    zone: '时区',
    name: '名称',
    finalLevel: '转生前等级',
    amount: reset ? '实际到账' : '实际花费',
    rebirthId: '原转生编号',
    note: '备注',
    ...phaseLabels,
  }
  for (const key of attributes) {
    names['before.' + key] = '购买前' + labels[key]
    names['after.' + key] = '购买后' + labels[key]
  }
  const content = Object.entries(names).flatMap(([key, label]) => {
    const value = saved.get('entry.' + key)
    return value
      ? [
          <p key={key}>
            {label} {value}
          </p>,
        ]
      : []
  })
  if (!content.length) return null
  return (
    <details className="subtle wrap">
      <summary>旧版未提交的{reset ? '转生' : '购买'}草稿</summary>
      <p className="small muted">原输入仅供对照，请核对本档记录后再填写。</p>
      <div className="ledger-evidence">{content}</div>
    </details>
  )
}

function Book() {
  const { data, asOf, snapshot } = useApp()
  const history = useMemo(
    () =>
      data.events
        .filter(isTransaction)
        .sort((a, b) => eventTime(b) - eventTime(a) || compareOrder(b, a)),
    [data.events],
  )
  const book = useMemo(() => ledger(data, asOf), [data, asOf])
  const [count, show] = useState(10)
  const entries = history.slice(0, count)
  const issues = new Set(Object.values(book.panelIssues))
  for (const event of entries)
    for (const message of book.warnings.get(event.id) ?? []) issues.delete(message)
  return (
    <>
      <div className="between">
        <div>
          <p className="muted small">按已记收支结余</p>
          {book.balance !== undefined ? (
            <details>
              <summary className="metric wrap">{formatPower(book.balance)}</summary>
              <p className="wrap small">原始神力 {book.balance.toString()}</p>
            </details>
          ) : (
            <strong>余额待核对</strong>
          )}
        </div>
        <div className="actions">
          <Link className="button" to="/records?transaction=rebirth#ledger">
            <Icon name="arrow-repeat" /> 记转生
          </Link>
          <Link className="button" to="/records?transaction=upgrade#ledger">
            <Icon name="bag-plus" /> 记购买
          </Link>
        </div>
      </div>
      <EarlierDraft workspace={data.workspace} />
      {book.balanceIssue && (
        <p className="error wrap">
          {book.balanceIssue.message}
          <Link
            to={recordLink(new URLSearchParams(), snapshot.slot, {
              edit: book.balanceIssue.observationId,
            })}
          >
            核对等级记录
          </Link>
        </p>
      )}
      {[...issues].map((message) => (
        <p key={message} className="error wrap">
          {message}
        </p>
      ))}
      {book.warnings.get('') && <p className="error">{book.warnings.get('')?.join(' ')}</p>}
      {history.length === 0 ? (
        <p className="muted">本档还没有转生或购买记录。等级实测可在记录页直接填写。</p>
      ) : (
        <div className="ledger-history">
          {entries.map((event) => {
            const reset = event.type === 'rebirth'
            const amount = reset ? event.actualSettledPowerRaw : event.costPowerRaw
            const warning = book.warnings.get(event.id)
            return (
              <article key={event.id} className="ledger-entry wrap">
                <div className="between">
                  <strong>{reset ? '转生' : event.upgradeName}</strong>
                  <strong className={reset ? 'good' : ''}>
                    {amount === undefined
                      ? '金额未记'
                      : (reset ? '+' : '−') + formatPower(amount)}
                  </strong>
                </div>
                <p className="small muted">
                  {displayTime(event.time)} · {event.time.timeZone}
                  {eventTime(event) > asOf ? ' · 尚未计入' : ''}
                </p>
                {warning && <p className="error small">{warning.join(' ')}</p>}
                <div className="actions">
                  <Link to={transactionLink(snapshot.slot, { edit: event.id })}>
                    核对与修正
                  </Link>
                  {reset && (
                    <Link
                      to={transactionLink(snapshot.slot, {
                        transaction: 'upgrade',
                        rebirthId: event.id,
                      })}
                    >
                      关联购买
                    </Link>
                  )}
                </div>
                <details>
                  <summary>查看收支原值</summary>
                  <TransactionEvidence event={event} balances={data.balances} />
                  {event.note && <p className="small">备注 {event.note}</p>}
                </details>
              </article>
            )
          })}
          {history.length > count && (
            <button type="button" onClick={() => show((n) => n + 10)}>
              再看 {Math.min(history.length - count, 10)} 笔
            </button>
          )}
        </div>
      )}
    </>
  )
}

export default function Ledger({ editId }: { editId?: string }) {
  const { data } = useApp()
  const { search } = useLocation()
  const query = new URLSearchParams(search)
  const old = data.events.find((e) => e.id === editId)
  const kind = old?.type ?? query.get('transaction')
  const back = returnLink(query) ?? '/records#ledger'
  return (
    <Card
      id="ledger"
      title="转生与购买"
      icon="journal-text"
      className="ledger-book"
      actions={<Link to="/records">返回记录</Link>}
    >
      {editId && (!old || !isTransaction(old)) ? (
        <p role="alert" className="error">
          该笔交易已不存在，请在记录页重新核对。
        </p>
      ) : kind === 'rebirth' || kind === 'upgrade' ? (
        <Editor key={search} kind={kind} oldId={editId} query={query} back={back} />
      ) : (
        <Book />
      )}
    </Card>
  )
}
