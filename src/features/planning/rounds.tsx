import type { BudgetPlan, RoundResult, RoundRow } from '../../domain/planner'
import { formatPower, grouped } from '../../domain/power'
import { Card } from '../../ui/shared'
import { moment } from '../forecast/presentation'
import { scopes, type Goals } from './form'
import { duration } from './presentation'
import { Amount, Condition, Flags } from './statement'

const labels: Record<RoundRow['phase'], string> = {
  'before-reset': '转生前',
  reset: '转生时刻',
  pause: '操作停顿',
  horizon: '推演终点',
}

function roundName(round: number) {
  return round ? '未来第 ' + round + ' 轮' : '本轮'
}

function targetProgress(
  rows: RoundRow[],
  observed: string,
  target: string,
  zone: string,
  due: boolean,
) {
  const goal = BigInt(target)
  if (BigInt(observed) >= goal) return '实测已达标。'
  let best: bigint | undefined
  for (const row of rows) {
    if (row.level === undefined || row.phase === 'reset' || row.phase === 'pause') continue
    const level = BigInt(row.level)
    if (level >= goal) {
      if (row === rows[0] && row.phase === 'before-reset')
        return due ? '本轮原预计首转时达标。' : '本轮预计首转时达标。'
      return (
        roundName(row.round) +
        (due ? '原预计' : '预计') +
        '到 ' +
        moment(row.at, zone) +
        ' 可达标。'
      )
    }
    if (best === undefined || level > best) best = level
  }
  return best === undefined
    ? '暂时无法判断达标轮次。'
    : '可估算各轮中，最高等级还差 ' + grouped(goal - best) + ' 级。'
}

function RoundList({ result, zone }: { result: RoundResult; zone: string }) {
  return (
    <ol className="plan-timeline" aria-label="逐轮推演">
      {result.rows.map((row) => (
        <li key={row.round}>
          <div className="between">
            <h4>
              {roundName(row.round)} · {labels[row.phase]}
            </h4>
            <span className="muted small">{moment(row.at, zone)}</span>
          </div>
          {row.level && row.power !== undefined && (
            <p>
              <strong>{grouped(row.level)} 级</strong> · 理论神力 {formatPower(row.power)}
            </p>
          )}
          <p className="small muted">
            成长 {duration(row.activeMs)}
            {row.basis ? ' · ' + row.basis : ''}
            {row.phase === 'horizon' && ' · 未结算'}
          </p>
          {row.power !== undefined && row.phase !== 'reset' && row.phase !== 'pause' && (
            <details className="plan-disclosure small">
              <summary>查看原始神力</summary>
              <p>{String(row.power)}</p>
            </details>
          )}
        </li>
      ))}
    </ol>
  )
}

type Props = {
  result: RoundResult
  zone: string
  goals: Goals
  budget?: BudgetPlan
  target?: string
  targetSource: string
  due: boolean
  origin: number
  observed: string
  budgetError?: string
  canUseBudget: boolean
  balance?: bigint
}
export function RoundReport({
  result,
  zone,
  goals,
  budget,
  target,
  targetSource,
  due,
  origin,
  observed,
  budgetError,
  canUseBudget,
  balance,
}: Props) {
  const {
    rows,
    resets,
    horizon,
    total,
    retained,
    difference,
    fundedAt,
    shortfall,
    basis,
    warnings,
    carriedRate,
  } = result
  const last = rows.at(-1)
  const tail = last?.phase === 'horizon' ? last.power : 0n
  const settled = total !== undefined && tail !== undefined ? total - tail : undefined
  const atTail = fundedAt === horizon && last?.phase === 'horizon'
  const rateUsed = rows.some((row) => row.basis.includes('沿用本轮'))
  const firstReset = rows[0]?.phase === 'before-reset' ? rows[0] : undefined
  return (
    <Card title="多轮对比" icon="arrow-repeat" className="plan-round-card">
      <div className="plan-caption" aria-live="polite">
        {difference !== undefined && (
          <h3 className="metric">
            理论神力
            {difference === 0n
              ? '与持续挂机相同'
              : '比持续挂机' +
                (difference > 0n ? '多 ' : '少 ') +
                formatPower(difference < 0n ? -difference : difference)}
          </h3>
        )}
        <p className="muted small">
          推演 {duration(horizon - origin)} · 预计转生 {resets} 次{' '}
          <span className="plan-until">截至 {moment(horizon, zone)}</span>
        </p>
      </div>
      {total !== undefined && (
        <div className="plan-split">
          <dl className="plan-pair" aria-label="同一时长的理论神力">
            <Amount label="按日程合计" value={total} />
            {retained !== undefined && <Amount label="持续挂机" value={retained} />}
          </dl>
          <dl className="plan-pair plan-parts" aria-label="按日程合计的构成">
            <Amount label="预计结算合计" value={settled} />
            <Amount label="终点未结算" value={tail} />
          </dl>
          {retained !== undefined &&
            retained !== total &&
            formatPower(retained) === formatPower(total) && (
              <p className="small muted">两项显示值经四舍五入，差额按原值计算。</p>
            )}
          <p className="small muted">按日程合计含终点未结算神力，不代表实际到账或角色强度。</p>
        </div>
      )}
      {(firstReset || target) && (
        <div className="plan-caption">
          {firstReset && (
            <p>
              {due ? '原预计首转' : '预计首转'} {moment(firstReset.at, zone)}
              {firstReset.level ? ' · ' + grouped(firstReset.level) + ' 级' : ''}
            </p>
          )}
          {target && (
            <p className="small muted">
              目标 {grouped(target)} 级。{targetProgress(rows, observed, target, zone, due)}
            </p>
          )}
        </div>
      )}
      <Flags messages={warnings} />
      {budget ? (
        <div className="hint">
          <p>
            {scopes[goals.policy]} · 目标预算 {formatPower(budget.cost)}
          </p>
          {budget.reached ? (
            <p>所选属性已达标。</p>
          ) : budget.affordable ? (
            <p>已记余额可购齐。</p>
          ) : !canUseBudget ? (
            <p>当前结算设置与多轮立方试算不同，仅展示预算。</p>
          ) : (
            <p>
              若暂存每轮预计结算，
              {balance === undefined ? '不计现有余额，' : '加上已记余额，'}
              {fundedAt !== undefined
                ? fundedAt === firstReset?.at
                  ? '首转时即可覆盖预算。'
                  : (atTail ? '需在终点也转生，预计 ' : '预计 ') +
                    moment(fundedAt, zone) +
                    ' 可覆盖预算。'
                : shortfall !== undefined
                  ? '即使在终点也转生，仍差 ' + formatPower(shortfall) + '。'
                  : '暂无法判断何时够用。'}
            </p>
          )}
        </div>
      ) : (
        budgetError && <p className="muted small">未计入属性预算。{budgetError}</p>
      )}
      <div>
        <Condition label="逐轮明细">
          <RoundList result={result} zone={zone} />
        </Condition>
        <details className="plan-disclosure">
          <summary>推演依据与原值</summary>
          <div className="plan-caption small">
            <p>
              {basis}
              {target && ' · 目标来自' + targetSource}
            </p>
            {result.history && (
              <p>
                固定参考第 {result.history.rounds.join('、')} 轮，共同覆盖至轮龄{' '}
                {duration(result.history.limitMs)}。
              </p>
            )}
            {rateUsed && carriedRate !== undefined && (
              <p>
                {result.history ? '超出覆盖的时间按本轮参考速率续算，' : '沿用本轮参考速率，'}
                {Number(carriedRate.toPrecision(5))} AA/天。
              </p>
            )}
            {total !== undefined && (
              <>
                <p>按等级立方试算，重置的 1 级不重复计入。未模拟加点提速。</p>
                <dl className="plan-raw" aria-label="原始神力">
                  <div>
                    <dt>按日程</dt>
                    <dd>{grouped(total)}</dd>
                  </div>
                  {retained !== undefined && (
                    <div>
                      <dt>持续挂机</dt>
                      <dd>{grouped(retained)}</dd>
                    </div>
                  )}
                  {difference !== undefined && (
                    <div>
                      <dt>差额</dt>
                      <dd>{grouped(difference)}</dd>
                    </div>
                  )}
                </dl>
              </>
            )}
          </div>
        </details>
      </div>
    </Card>
  )
}
