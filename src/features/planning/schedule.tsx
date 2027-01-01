import type { BudgetPlan, Candidate, ScheduleInput, SearchResult } from '../../domain/planner'
import { formatPower, grouped } from '../../domain/power'
import { Card, Icon } from '../../ui/shared'
import { moment } from '../forecast/presentation'
import { duration } from './presentation'
import { Condition, Flags, Steps } from './statement'
import type { useSearch } from './useSearch'

function summary(c: Candidate, input: ScheduleInput) {
  if (c.issue) return '资料不足'
  if (input.mode === 'deadline')
    return c.score !== undefined ? '最低项 ' + grouped(c.score) + ' 点' : '缺少面板'
  return c.hitAt === undefined ? '期限内未达标' : moment(c.hitAt, input.zone) + ' 购齐'
}
function Lead({ result, input }: { result: SearchResult; input: ScheduleInput }) {
  const { best, origin } = result
  const { zone, mode } = input
  if (!best && input.payout === 'unknown')
    return (
      <p className="hint">
        未设置转生结算，目前只能比较余额购买。<a href="#plan-payout">调整结算</a>
      </p>
    )
  if (!best)
    return (
      <p className="hint">
        {mode === 'target'
          ? '已比较的日程中，没有可确认在期限内购齐的方案。可延长期限或调整目标。'
          : '目前没有可完整比较的日程，请核对原值和操作时段。'}
      </p>
    )
  const resets = best.steps.filter((step) => step.kind === 'reset')
  const reset = resets[0]
  const same = mode === 'target' && !!reset && best.hitAt === reset.at
  const buy = best.steps.find((step) => step.kind === 'purchase')
  const initial = mode === 'target' && !best.steps.length && best.hitAt === origin
  return (
    <>
      <div className="plan-caption">
        <h3 className="metric">
          {initial
            ? '按起点面板已达标 · 0 小时'
            : mode === 'target' && best.hitAt !== undefined
              ? best.hitAt === origin
                ? '按起点条件即可购齐'
                : '预计 ' + duration(best.hitAt - origin) + ' 购齐'
              : '期末战斗三项' + summary(best, input)}
        </h3>
        {mode === 'target' && !initial && !same && best.hitAt !== undefined && (
          <p>{moment(best.hitAt, zone)} 购齐所选目标</p>
        )}
        {buy && (
          <p>
            余额购买 {moment(buy.at, zone)}，预计花费 {formatPower(buy.spent)}
          </p>
        )}
        {reset ? (
          <p>
            首次转生 {moment(reset.at, zone)}
            {same && ' 并购齐'}
            {reset.level ? ' · ' + grouped(reset.level) + ' 级' : ''}
          </p>
        ) : (
          !initial && <p>该日程无需转生。</p>
        )}
        {!initial && (
          <p className="muted small">
            {resets.length > 0 && '转生 ' + resets.length + ' 次 · '}
            预计结余 {formatPower(best.balance)}
            {result.ties > 1 ? ' · ' + result.ties + ' 条日程并列' : ''}
          </p>
        )}
        {result.runnerUpGap !== undefined && (
          <p className="small">
            {mode === 'target'
              ? '下一档日程晚 ' + duration(Number(result.runnerUpGap)) + ' 购齐。'
              : '比下一档日程的最低项高 ' + grouped(result.runnerUpGap) + ' 点。'}
          </p>
        )}
      </div>
      {best.steps.length > 0 && (
        <Condition label="查看领先日程的逐轮账目">
          <Steps candidate={best} zone={zone} />
        </Condition>
      )}
    </>
  )
}

type Props = { state: ReturnType<typeof useSearch>; input: ScheduleInput; budget?: BudgetPlan }
export function SearchReport({ state, input, budget }: Props) {
  const { status, result, error, stop, restart } = state
  const { mode, zone } = input
  const single = result?.singleResetAt
  const leader = result?.best?.steps.filter((step) => step.kind === 'reset')
  const sameReset = leader?.length === 1 && leader[0].at === single
  const overhead = (input.overheadMinutes ?? 0) * 60_000
  return (
    <Card
      id="schedule-comparison"
      title="日程比较"
      icon="calendar-check"

      actions={
        status === 'idle' ? null : status === 'running' ? (
          <button className="small" onClick={stop}>
            取消搜索
          </button>
        ) : (
          <button className="small" onClick={restart}>
            <Icon name="arrow-clockwise" /> 重新计算日程
          </button>
        )
      }
    >
      {status === 'idle' && <p role="status">另一页面更新了草稿，请核对后重算。</p>}
      {status === 'running' && <p role="status">正在比较 {input.days} 天内可操作的日程…</p>}
      {status === 'stopped' && <p role="status">已取消日程搜索，当前输入已保留。</p>}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {result && (
        <>
          <Lead result={result} input={input} />
          {mode === 'target' && budget && (
            <p className="small">
              购买预算 {formatPower(budget.cost)}
              {budget.level
                ? '，若只转生一次至少 ' + grouped(budget.level) + ' 级。'
                : budget.affordable
                  ? '，无需额外结算。'
                  : '。'}
            </p>
          )}
          <p className="muted small">
            截止 {moment(result.deadline, zone)} · {zone}
            {input.window && ' · 每日 ' + input.window.start + '–' + input.window.end}
            {overhead > 0 && ' · 每次操作 ' + input.overheadMinutes + ' 分钟'}
          </p>
          <details className="plan-disclosure small">
            <summary>
              <span role="status">
                搜索完成 · 比较 {result.evaluated} 条日程
                {!result.exhaustive && ' · 只比较了部分组合，结果仅供参考。'}
              </span>
            </summary>
            <div className="plan-caption muted">
              <p>
                {result.scored} 条有完整结果。
                {result.exhaustive && '已比较常规候选时刻的全部可行组合。'}
              </p>
              {result.gridStepMs !== undefined && (
                <p>
                  常规候选间隔 {duration(result.gridStepMs)}，另计每个可操作时段的首尾。
                  {mode === 'target' && '购齐前操作相同的方案只计一次并列。'}
                </p>
              )}
              {single !== undefined && (
                <p>日程按指定时刻估算等级，和预算页的达标时间可能有差异。</p>
              )}
            </div>
          </details>
          {single !== undefined && !sameReset && (
            <p className="small muted">
              只转一次时，最早可在 {moment(single, zone)} 开始转生
              {overhead ? '，预计 ' + moment(single + overhead, zone) + ' 购齐。' : '并购齐。'}
            </p>
          )}
          <Flags
            messages={result.warnings.filter(
              (message) =>
                result.best ||
                (!message.includes('没有可确认按时购齐') &&
                  !(input.payout === 'unknown' && message.includes('结算未知'))),
            )}
          />
          {result.alternatives.length > 0 && (
            <Condition label="比较候选与并列日程">
              <div className="plan-alternatives">
                {result.alternatives.map((candidate, i) => (
                  <Condition
                    key={i}
                    label={candidate.title + ' · ' + summary(candidate, input)}
                  >
                    <Steps candidate={candidate} zone={zone} />
                  </Condition>
                ))}
              </div>
            </Condition>
          )}
        </>
      )}
    </Card>
  )
}
