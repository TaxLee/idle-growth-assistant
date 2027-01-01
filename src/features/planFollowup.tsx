import { useMemo, useRef, useState, type PropsWithChildren } from 'react'
import { Link, useNavigate } from 'react-router'
import { useApp } from '../app/context'
import { problem } from '../app/files'
import { ledger, type Ledger } from '../domain/ledger'
import { attributes, type Panel, type Snapshot } from '../domain/model'
import {
  errorSummary,
  freezePlan,
  planAdvice,
  reviewPlans,
  type Advice,
  type FrozenPlan,
  type PlanReview,
} from '../domain/planEvidence'
import {
  replay,
  type Candidate,
  type ScheduleInput,
  type SearchResult,
} from '../domain/planner'
import { formatPower, grouped } from '../domain/power'
import { fields } from '../domain/workbook'
import { Card } from '../ui/shared'
import { moment } from './forecast/presentation'

type Props = {
  result?: SearchResult
  input?: ScheduleInput
  expected?: Snapshot
  confirmed?: Pick<Ledger, 'balance' | 'panel'>
}
const records = '/records?from=forecast&view=schedule'
const status: Record<PlanReview['status'], string> = {
  waiting: '等待实测',
  missing: '已保存日程，尚无完整实测可对照',
  deviated: '实际日程已变',
  missed: '未按期购齐',
  complete: '已完成核对',
}
function panelText(panel: Panel) {
  return attributes
    .flatMap((k) => (panel[k] === undefined ? [] : [fields[k] + ' ' + grouped(panel[k])]))
    .join('、')
}
function signed(n: number | bigint) {
  return (n > 0 ? '+' : '') + grouped(n)
}
function caution(steps: { panel: Panel }[]) {
  return (
    steps.some((s) => s.panel.exp?.split('.')[1]?.match(/[1-9]/)) && (
      <p className="hint small">经验回执只支持整数。遇到小数，请保留原始备注，暂不计入核对。</p>
    )
  )
}

function FollowLink({ next }: { next?: PlanReview['next'] }) {
  const { slot } = useApp()
  const navigate = useNavigate()
  if (!next) return null
  const { kind, edit, rebirthId, at } = next
  const what = next.finalLevel
    ? '转生前等级'
    : kind === 'observation'
      ? edit
        ? '实测记录'
        : '终点实测'
      : kind === 'rebirth'
        ? '实际转生'
        : '实际购买'
  const query = edit
    ? '&edit=' + encodeURIComponent(edit)
    : kind === 'observation'
      ? ''
      : '&transaction=' + kind
  const related = rebirthId ? '&rebirthId=' + encodeURIComponent(rebirthId) : ''
  function destination(instant?: number) {
    const timestamp = instant === undefined ? '' : '&at=' + instant
    const guard = edit || rebirthId || timestamp ? '&slot=' + slot : ''
    return (
      records + query + related + timestamp + guard + (kind === 'observation' ? '' : '#ledger')
    )
  }
  return (
    <div className="actions">
      <Link className="button" to={destination(at)}>
        {edit ? '核对' : '补记'}
        {what}
      </Link>
      {next.captureNow && (
        <button
          type="button"
          onClick={() => navigate(destination(Math.floor(Date.now() / 1000) * 1000))}
        >
          用此刻记录刚发生的{kind === 'rebirth' ? '转生' : '购买'}
        </button>
      )}
    </div>
  )
}

function SavePlan({
  choices,
  input,
  result,
  expected,
}: { choices: Candidate[] } & Required<Omit<Props, 'confirmed'>>) {
  const { run, slot, asOf, busy, flash, drafts } = useApp()
  const [selection, select] = useState(0)
  const [error, notify] = useState('')
  const working = useRef(false)
  const choice = choices[selection] ?? choices[0]
  const first = choice.steps.find((s) => s.kind !== 'tail')!
  async function save() {
    if (busy || working.current) return
    working.current = true
    notify('')
    const createdAt = Date.now()
    const local = drafts?.local('plan')
    const values = local
      ? JSON.stringify(local)
      : (drafts?.raw('plan') ?? expected.data.drafts.plan)
    const calculator = drafts?.raw('calculator') ?? expected.data.drafts.calculator
    try {
      await run(expected, (draft) => {
        if (
          slot !== expected.slot ||
          draft.drafts.plan !== values ||
          draft.drafts.calculator !== calculator
        )
          throw Error('规划输入已改变，请核对新结果再保存。')
        const entry = freezePlan(draft, slot, asOf, input, result, choice, createdAt)
        if (!draft.entries.some((previous) => previous.id === entry.id))
          draft.entries.push(entry)
      })
      flash('日程已冻结，后续实测可在这里核对。')
    } catch (reason) {
      notify(problem(reason))
    } finally {
      working.current = false
    }
  }
  return (
    <details>
      <summary>保存并跟进日程</summary>
      <div className="stack wrap">
        <label>
          准备执行的日程
          <select
            value={choices.indexOf(choice)}
            onChange={(e) => {
              select(Number(e.target.value))
              notify('')
            }}
          >
            {choices.map((c, i) => (
              <option key={i} value={i}>
                {c.title}
              </option>
            ))}
          </select>
        </label>
        <p>
          首次{first.kind === 'purchase' ? '购买' : '转生'} · {moment(first.at, input.zone)}
          {choice.hitAt !== undefined
            ? '，预计 ' + moment(choice.hitAt, input.zone) + ' 购齐。'
            : choice.score !== undefined
              ? '，期末最低项预计 ' + grouped(choice.score) + ' 点。'
              : '。'}
        </p>
        <p className="muted small">
          同一实测起点只能选定一次。请在操作前保存，之后按游戏里的实际收支核对。
        </p>
        {caution(choice.steps)}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <div className="actions">
          <button type="button" className="primary" onClick={save} disabled={busy}>
            冻结这条日程
          </button>
        </div>
      </div>
    </details>
  )
}

function Alternatives({ plan }: { plan: FrozenPlan }) {
  const [count, setCount] = useState(8)
  return (
    <details>
      <summary>同期候选（{plan.choices.length} 条）</summary>
      <ol className="stack small">
        {plan.choices.slice(0, count).map((c, i) => (
          <li key={i}>
            <strong>
              {i === plan.selected ? '已选 · ' : ''}
              {c.title ?? '候选 ' + (i + 1)}
            </strong>
            <p>
              {c.offsets.length
                ? c.offsets.map((v) => moment(plan.anchor + v, plan.zone)).join('、')
                : '期间不转生'}
            </p>
            {c.issue ? (
              <p>{c.issue}</p>
            ) : c.hitAt !== undefined ? (
              <p>预计 {moment(c.hitAt, plan.zone)} 购齐</p>
            ) : (
              c.score !== undefined && <p>预计最低项 {grouped(c.score)} 点</p>
            )}
          </li>
        ))}
      </ol>
      {count < plan.choices.length && (
        <button type="button" className="quiet" onClick={() => setCount(count + 12)}>
          查看更多候选
        </button>
      )}
    </details>
  )
}
function Receipt({ review }: { review: PlanReview }) {
  const { plan, links, deviations } = review
  const choice = plan.choices[plan.selected]
  const clock = (at: number) => moment(at, plan.zone)
  const start = plan.steps[0]?.kind === 'purchase' ? 0 : 1
  return (
    <div className="stack wrap">
      <p>
        已选 · {choice?.title ?? '候选 ' + (plan.selected + 1)} ·{' '}
        {plan.mode === 'deadline' ? '期末最低项' : '最快购齐'}
      </p>
      <p className="small muted">
        {plan.legacy && '旧档日程 · '}档位 {plan.slot} · {clock(plan.frozenAt)} 保存 ·{' '}
        {plan.zone}
      </p>
      <p>
        {clock(plan.anchor)} 实测 {grouped(plan.level)} 级，余额 {formatPower(plan.balance)}
        。截止 {clock(plan.deadline)}。
      </p>
      <p className="small">起点属性 · {panelText(plan.panel)}</p>
      <p className="small">目标 · {panelText(plan.targets) || '提高战斗三项最低值'}</p>
      <p className="muted small">
        {plan.cost === 'workbook' ? '工作簿估算费用' : '已记整笔报价'} ·{' '}
        {plan.payout === 'cube'
          ? '按理论神力结算'
          : plan.payout === 'paired'
            ? '按配对实结比例'
            : '未设结算条件'}{' '}
        · 每次操作 {plan.overhead / 60_000} 分钟
        {plan.window && ' · 每日 ' + plan.window.start + ' 至 ' + plan.window.end}
        {plan.fallbackRaw && ' · 假设日增量 ' + formatPower(plan.fallbackRaw)}
      </p>
      {caution(plan.steps)}
      <details>
        <summary>预计转生与购买</summary>
        <ol className="stack small">
          {plan.steps.map((s, i) => (
            <li key={i}>
              <p>
                {s.kind === 'reset'
                  ? '第 ' +
                    (i + start) +
                    ' 次预计 ' +
                    grouped(s.level!) +
                    ' 级，预计结算 ' +
                    formatPower(s.payout!)
                  : '使用已有余额购买'}
              </p>
              <p>
                {clock(s.at)}
                {s.end !== s.at ? ' 至 ' + clock(s.end) : ''}
              </p>
              <p>
                预计花费 {formatPower(s.spent)}，结余 {formatPower(s.balance)}。
              </p>
              <p className="muted">{panelText(s.panel)}</p>
              <details>
                <summary>查看神力原值</summary>
                {s.payout !== undefined && <p>结算 {s.payout}</p>}
                <p>
                  花费 {s.spent} · 结余 {s.balance}
                </p>
              </details>
            </li>
          ))}
        </ol>
      </details>
      {links.length > 0 && (
        <details>
          <summary>实际操作与时间</summary>
          <ol className="stack small">
            {links.map((link, i) => (
              <li key={i}>
                <strong>
                  {link.label} · {clock(link.at)}
                </strong>
                <p className="muted">{clock(link.knownAt)} 获知</p>
              </li>
            ))}
          </ol>
        </details>
      )}
      {deviations.length > 0 && (
        <div className="subtle stack small">
          <strong>实际与预计的差额</strong>
          {deviations.map((d, i) => (
            <div key={i}>
              <p>
                {plan.steps[i].kind === 'purchase'
                  ? '直接购买'
                  : '第 ' + (i + start) + ' 次转生'}{' '}
                · 时间 {signed(d.timingMs / 1000)} 秒
              </p>
              {d.actualLevel && (
                <p>
                  实测 {grouped(d.actualLevel)} 级，差 {signed(d.levelError!)} 级
                </p>
              )}
              {d.referenceLevel && d.timingMs !== 0 && (
                <p>
                  按实际转生时刻预计 {grouped(d.referenceLevel)} 级，差 {signed(d.growthError!)}{' '}
                  级
                </p>
              )}
              {d.actualPayout && (
                <p>
                  实际到账 {grouped(d.actualPayout)}，差 {signed(d.settlementError!)} 原始神力
                </p>
              )}
              {d.actualCost && (
                <p>
                  实际花费 {grouped(d.actualCost)}，差 {signed(d.costError!)} 原始神力
                </p>
              )}
              {d.purchaseTimingMs !== undefined && plan.steps[i].kind === 'reset' && (
                <p>购买时间 {signed(d.purchaseTimingMs / 1000)} 秒</p>
              )}
            </div>
          ))}
          {review.panelError !== undefined && <p>最低项差 {signed(review.panelError)} 点</p>}
          {review.etaErrorMs !== undefined && (
            <p>购齐时间差 {signed(review.etaErrorMs / 1000)} 秒</p>
          )}
          {review.balanceError !== undefined && (
            <p>余额差 {signed(review.balanceError)} 原始神力</p>
          )}
        </div>
      )}
      <Alternatives plan={plan} />
    </div>
  )
}

function Average({ reviews }: { reviews: PlanReview[] }) {
  const summary = errorSummary(reviews)
  if (!summary.complete) return null
  function mean({ sum, count }: { sum: bigint; count: number }, label: string, unit: string) {
    if (!count) return null
    const n = BigInt(count)
    const rounded = (sum * 100n + n / 2n) / n
    const value = grouped(rounded / 100n) + '.' + String(rounded % 100n).padStart(2, '0')
    return (
      <p>
        {label} · {value} {unit}（{count} 次）
      </p>
    )
  }
  return (
    <details className="small wrap">
      <summary>平均绝对误差 · 完整核对 {summary.complete} 份</summary>
      {mean(summary.level, '等级', '级')}
      {mean(summary.payout, '到账', '原始神力')}
      {mean(summary.cost, '实付', '原始神力')}
      {mean(summary.balance, '余额', '原始神力')}
      {mean(summary.panel, '最低项', '点')}
      {mean(summary.eta, '购齐时间', '毫秒')}
    </details>
  )
}
function Reviews({ reviews }: { reviews: PlanReview[] }) {
  const [id, choose] = useState('')
  const latest = reviews[0]
  const current = reviews.find((r) => r.plan.id === id) ?? latest
  return (
    <>
      <div role="status">
        <strong>最近一次跟进 · {status[latest.status]}</strong>
      </div>
      <p className="muted small">{latest.reason}</p>
      <FollowLink next={latest.next} />
      <details>
        <summary>查看冻结日程与随访误差（{reviews.length} 份）</summary>
        <div className="stack">
          {reviews.length > 1 && (
            <label>
              回看日程
              <select value={current.plan.id} onChange={(event) => choose(event.target.value)}>
                {reviews.map((r) => (
                  <option value={r.plan.id} key={r.plan.id}>
                    {moment(r.plan.anchor, r.plan.zone)} · {status[r.status]}
                  </option>
                ))}
              </select>
            </label>
          )}
          {current !== latest && (
            <>
              <p>{current.reason}</p>
              <FollowLink next={current.next} />
            </>
          )}
          <Receipt key={current.plan.id} review={current} />
        </div>
      </details>
      <Average reviews={reviews} />
    </>
  )
}

function AdviceText({
  advice,
  origin,
  zone,
}: {
  advice: Advice
  origin: number
  zone: string
}) {
  if (advice.status === 'projection')
    return <p className="muted small">条件推演 · {advice.reason}</p>
  return (
    <div className="hint wrap">
      <strong>
        {advice.status === 'qualified' ? '可给首转建议' : '有实测对照'} · 独立随访{' '}
        {advice.accepted.length} 份
      </strong>
      {advice.windows.length > 0 && (
        <p>
          {advice.status === 'qualified' ? '建议首转' : '候选首转'} ·{' '}
          {advice.windows
            .slice(0, 5)
            .map((v) => moment(origin + v, zone))
            .join('、')}
          {advice.windows.length > 5 ? '等' : ''}
        </p>
      )}
      <p className="small">{advice.reason}</p>
    </div>
  )
}

export function PlanFollowup({
  result,
  input,
  expected,
  confirmed: books,
  children,
}: PropsWithChildren<Props>) {
  const { data, slot, asOf, line } = useApp()
  const reports = useMemo(() => {
    try {
      return { reviews: reviewPlans(data, asOf, slot) }
    } catch (reason) {
      return { error: problem(reason) }
    }
  }, [data, asOf, slot])
  const comparison = useMemo(
    () =>
      input && result?.best && result.deadline > asOf && reports.reviews
        ? planAdvice(data, asOf, slot, input, result, reports.reviews, (factors) =>
            replay(line, input, result.offsets, factors),
          )
        : undefined,
    [data, asOf, slot, input, result, reports, line],
  )
  const confirmed = useMemo(
    () => books ?? (result ? ledger(data, asOf) : undefined),
    [books, data, asOf, result],
  )
  if (!reports.reviews)
    return (
      <>
        {children}
        <Card title="日程跟进">
          <p role="alert" className="error">
            {reports.error}
          </p>
        </Card>
      </>
    )
  const { reviews } = reports
  const frozen = reviews.some((r) => r.plan.slot === slot && r.plan.anchor === result?.origin)
  const choices: Candidate[] = []
  const seen = new Set<string>()
  if (result && input && expected && !frozen && asOf < result.deadline && !result.cancelled) {
    for (const c of [result.best, ...result.alternatives]) {
      const action = c?.steps.find((step) => step.kind !== 'tail')
      if (!c || !action || action.at < asOf || c.issue || seen.has(c.offsets.join())) continue
      if (input.mode === 'target' && c.hitAt === undefined) continue
      choices.push(c)
      seen.add(c.offsets.join())
    }
  }
  const ready =
    input &&
    confirmed?.balance !== undefined &&
    String(confirmed.balance) === input.balance &&
    attributes.every(
      (k) => input.panel[k] === undefined || input.panel[k] === confirmed.panel[k],
    )
  // Keep a pending action above all content that arrives with the worker reply.
  // Otherwise the button can move between pointerdown and pointerup.
  const pending = !!reviews[0]?.next
  const followup = (reviews.length > 0 || choices.length > 0) && (
    <Card title="日程跟进" icon="journal-check">
      {reviews.length > 0 && <Reviews reviews={reviews} />}
      {comparison && result && input && ready && (
        <AdviceText advice={comparison} origin={result.origin} zone={input.zone} />
      )}
      {choices.length > 0 &&
        result &&
        input &&
        expected &&
        (ready ? (
          <SavePlan
            key={JSON.stringify([
              expected.generation,
              expected.revision,
              result.origin,
              choices.map((c) => c.offsets),
            ])}
            choices={choices}
            result={result}
            input={input}
            expected={expected}
          />
        ) : (
          <div className="stack">
            <p className="muted small">先核对已保存的面板和余额，就能在执行前冻结日程。</p>
            <div className="actions">
              <Link className="button" to={records}>
                补记面板和余额
              </Link>
            </div>
          </div>
        ))}
    </Card>
  )
  return (
    <>
      {pending && followup}
      {children}
      {!pending && followup}
    </>
  )
}
