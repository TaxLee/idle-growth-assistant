import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { readFields, useApp, useFields } from '../app/context'
import { activeGoal } from '../app/goals'
import { ledger } from '../domain/ledger'
import { planBudget, rounds, type BudgetPlan, type PlanInput } from '../domain/planner'
import { grouped } from '../domain/power'
import { DAY } from '../domain/time'
import { Card, Icon } from '../ui/shared'
import { elapsedTarget, moment } from './forecast/presentation'
import { PlanFollowup } from './planFollowup'
import { BudgetCard, EarlyComparison } from './planning/attributes'
import { GoalEditor, RoundEditor, ScheduleControls } from './planning/controls'
import {
  goalsFor,
  planInput,
  roundInput,
  scheduleInput,
  scopes,
  type Goals,
  type View,
} from './planning/form'
import {
  assumptions,
  ledgerHistory,
  reviewRounds,
  reviewSchedule,
  scheduleCutoff,
  tryPlan,
} from './planning/presentation'
import { RoundReport } from './planning/rounds'
import { SearchReport } from './planning/schedule'
import { useSearch } from './planning/useSearch'
import './planning.css'

function Origin({ view, due, compare }: { view: View; due: boolean; compare: boolean }) {
  const { line, data } = useApp()
  const { latest } = line
  const zone = data.settings.timeZone
  return (
    <div className="plan-origin between">
      <div className="plan-caption">
        {latest ? (
          <p>
            <span className="muted">
              {latest.synthetic ? '转生起点' : '最后实测'} {moment(latest.at, zone)}
            </span>{' '}
            · <strong>{grouped(latest.level)} 级</strong>
          </p>
        ) : (
          <p>
            {view === 'rounds'
              ? '先记录当前等级，再推演后续轮次。'
              : '先记录等级，再填写属性原值。'}
          </p>
        )}
        {due && (
          <p className="plan-expired">
            {view === 'schedule' ? '操作时刻已过' : '原预计时刻已过'} ·
            待实测，以下方案仅供回看。
          </p>
        )}
      </div>
      <div className="actions">
        <Link
          className={due || !latest ? 'button primary' : 'button'}
          to={'/records?from=forecast&view=' + view}
        >
          <Icon name="plus-lg" /> {due ? '记录当前等级' : '补记等级'}
        </Link>
        {compare && (
          <a className="plan-comparison-jump" href="#schedule-comparison">
            查看日程比较 <Icon name="arrow-down" />
          </a>
        )}
      </div>
    </div>
  )
}

function MissingBudget({ message, goals }: { message?: string; goals: Goals }) {
  const noValues = !Object.keys(goals.panel).length
  return (
    <Card title="购买预算" icon="calculator">
      {message && (
        <p className="error" role="alert">
          {message}
        </p>
      )}
      {!message && (
        <p>
          {noValues ? '请在计算器填写属性原值和目标，或在实测时附上面板。' : '请填写属性目标。'}
        </p>
      )}
    </Card>
  )
}

function usePlanning(view: View) {
  const { data, snapshot, line, asOf } = useApp()
  const editor = useFields('plan')
  const draft = editor.fields
  const zone = data.settings.timeZone
  const calc = readFields(data, 'calculator')
  const books = useMemo(() => ledger(data, asOf), [data, asOf])
  const { balance, panel, panelIssues } = books
  const goals = goalsFor(draft, calc, panel, panelIssues)
  const options = useMemo(
    () => assumptions({ cost: draft.cost, payout: draft.payout }, books, data),
    [books, data, draft.cost, draft.payout],
  )
  function price(g: Goals): BudgetPlan {
    const input: PlanInput = { ...planInput(g, balance), ...options }
    return planBudget(line, input)
  }
  const quote = tryPlan(() => price(goals))
  const alternate =
    view === 'attributes' && quote.value
      ? tryPlan(() =>
          price(
            goalsFor(
              { ...draft, policy: goals.policy === 'stats' ? 'all' : 'stats' },
              calc,
              panel,
              panelIssues,
            ),
          ),
        ).value
      : undefined

  const searchInput =
    view === 'schedule' && line.latest && !line.mixedPlayers
      ? tryPlan(() => ({
          ...scheduleInput(goals, draft, zone, balance),
          ...options,
          carry: draft.carry !== '0',
        }))
      : undefined
  const input = searchInput?.value
  const request = input && !editor.conflict ? { line, input } : undefined
  const cutoff = useMemo(
    () => (view === 'schedule' ? scheduleCutoff(data, asOf) : undefined),
    [view, data, asOf],
  )
  const stamp = request
    ? JSON.stringify([snapshot.slot, snapshot.generation, cutoff, draft, calc])
    : ''
  const revision = snapshot.revision
  const evidence = useMemo(() => ({ revision, facts: ledgerHistory(data) }), [revision, data])
  const search = useSearch(stamp, request, evidence)

  const canUseBudget = options.payout === 'cube'
  const manual = readFields(data, 'forecast').goal?.trim()
  const override = calc.levelOverride?.trim()
  // Only a player-entered level can replace the threshold of the chosen basket.
  // An automatic calculator level ignores scope, custom goals and the known wallet.
  const target =
    manual || override
      ? activeGoal(data)
      : goals.preview
        ? undefined
        : quote.value?.level?.toString()
  const targetSource = manual
    ? '预测页手填等级'
    : override
      ? '计算器手填等级'
      : scopes[goals.policy] + '预算'
  const multi =
    view === 'rounds' && line.latest
      ? tryPlan(() => {
          if (
            (manual || override) &&
            !target &&
            (!draft['rounds.schedule'] || draft['rounds.schedule'] === 'auto')
          )
            throw Error('请先核对' + targetSource + '。')
          return rounds(
            line,
            roundInput(draft, target, canUseBudget ? quote.value?.gap : undefined),
          )
        })
      : undefined
  const origin = line.latest?.at
  const due =
    origin === undefined
      ? false
      : view === 'rounds' && multi?.value
        ? reviewRounds(asOf, origin, multi.value)
        : view === 'schedule' && search.result
          ? reviewSchedule(asOf, search.result)
          : view === 'attributes' && quote.value?.at !== undefined
            ? elapsedTarget(origin, asOf, quote.value.at) ||
              (!quote.value.affordable && quote.value.at === origin && asOf > origin)
            : asOf >= origin + DAY
  return {
    line,
    snapshot,
    zone,
    editor,
    books,
    panel,
    goals,
    balance,
    quote,
    alternate,
    input,
    search,
    searchError: searchInput?.error,
    canUseBudget,
    target,
    targetSource,
    multi,
    due,
  }
}

export default function Planning({ view }: { view: View }) {
  const {
    line,
    snapshot,
    zone,
    editor,
    books,
    panel,
    goals,
    balance,
    quote,
    alternate,
    input,
    search,
    searchError,
    canUseBudget,
    target,
    targetSource,
    multi,
    due,
  } = usePlanning(view)
  const { latest } = line
  const [feesOpen, setFeesOpen] = useState(false)
  if (line.mixedPlayers)
    return (
      <p className="error" role="alert">
        本档含不同玩家 ID，已暂停规划。请先<Link to="/records">核对记录</Link>或
        <Link to="/settings">切换档位</Link>。
      </p>
    )
  const budget = quote.value
  const controls =
    view === 'rounds' ? (
      <RoundEditor editor={editor} issue={multi?.error} />
    ) : (
      <GoalEditor
        view={view}
        editor={editor}
        goals={goals}
        confirmed={panel}
        feesOpen={feesOpen}
        onFees={setFeesOpen}
      />
    )
  const noTarget = !Object.keys(goals.targets).length && !Object.keys(goals.errors).length
  return (
    <div className="stack plan-shell">
      <Origin view={view} due={due} compare={!!input} />
      <div className="plan-layout" data-view={view}>
        <div className="stack plan-controls">
          {view === 'schedule' ? (
            <ScheduleControls
              editor={editor}
              goals={goals}
              zone={zone}
              input={input}
              issue={searchError}
              feesOpen={feesOpen}
            >
              {controls}
            </ScheduleControls>
          ) : (
            controls
          )}
        </div>
        <div className="stack plan-results">
          {view === 'attributes' &&
            (budget ? (
              <>
                <BudgetCard
                  result={budget}
                  line={line}
                  zone={zone}
                  goals={goals}
                  balance={balance}
                  alternate={alternate}
                />
                <EarlyComparison result={budget} zone={zone} />
              </>
            ) : (
              <MissingBudget goals={goals} message={noTarget ? undefined : quote.error} />
            ))}
          {view === 'rounds' && multi?.value && latest && (
            <RoundReport
              result={multi.value}
              zone={zone}
              goals={goals}
              budget={budget}
              budgetError={quote.error}
              target={target}
              targetSource={targetSource}
              due={due}
              origin={latest.at}
              observed={latest.level}
              canUseBudget={canUseBudget}
              balance={balance}
            />
          )}
          {view === 'schedule' && (
            <PlanFollowup
              result={search.result}
              input={input}
              expected={snapshot}
              confirmed={books}
            >
              {input && <SearchReport state={search} input={input} budget={budget} />}
            </PlanFollowup>
          )}
        </div>
      </div>
    </div>
  )
}
