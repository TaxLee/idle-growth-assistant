import { TrendBasis } from '../TrendBasis'
import { useMemo } from 'react'
import { Link } from 'react-router'
import { useApp } from '../../app/context'
import { calculatorGoalState } from '../../app/goals'
import { checks, checkTarget } from '../../domain/checks'
import type { GrowthProjection } from '../../domain/roundTrend'
import type { Prediction } from '../../domain/forecast'
import { formatPower, grouped } from '../../domain/power'
import { roundPace } from '../../domain/roundPace'
import { HOUR } from '../../domain/time'
import { Card, Icon } from '../../ui/shared'
import { SaveCheck } from '../forecast/CheckPanel'
import {
  arrival,
  differenceText,
  elapsed,
  levelText,
  moment,
  rateText,
} from '../forecast/presentation'
import { Horizon, horizonLabel } from './Horizon'

export function CheckSummary() {
  const { data, asOf } = useApp()
  const summary = useMemo(() => {
    try {
      const item = checks(data, asOf)[0]
      if (!item) return
      return item.source && item.difference !== undefined
        ? differenceText(item.source, item.difference)
        : item.status
    } catch {
      return '对账读取失败，请核对存档'
    }
  }, [data, asOf])
  if (!summary) return null
  return (
    <div className="between small ov-check-summary" role="region" aria-label="预测对账">
      <span>最近对账 · {summary}</span>
      <Link to="/forecast#checks">
        查看对账 <Icon name="chevron-right" />
      </Link>
    </div>
  )
}

function Pace({
  comparison,
  zone,
}: {
  comparison: ReturnType<typeof roundPace>
  zone: string
}) {
  if (!comparison) return null
  if ('reason' in comparison)
    return <p className="muted small">{comparison.reason}，两轮神力增速不可直接比较。</p>
  const percent = comparison.percent.toLocaleString('zh-CN', {
    signDisplay: 'exceptZero',
    maximumFractionDigits: 1,
  })
  return (
    <section className="ov-compare ov-flow" aria-label="上一轮速度对比">
      <strong>理论神力增速较上一轮 {percent}%</strong>
      {(
        [
          ['本轮', comparison.current],
          ['上轮', comparison.previous],
        ] as const
      ).map(([name, span]) => (
        <p key={name} className="small">
          {name} · {rateText(span.rate, false)} · {moment(span.start, zone)} 至{' '}
          {moment(span.end, zone)}
        </p>
      ))}
    </section>
  )
}
function ForecastPoint({
  title,
  point,
  zone,
}: {
  title: string
  point: Prediction
  zone: string
}) {
  const initial = point.initial && point.at !== point.originAt
  return (
    <section className="ov-projection">
      <h3>{title}</h3>
      {point.level && point.power !== undefined && point.at !== undefined ? (
        <div className="ov-flow">
          <strong className="ov-emphasis">{levelText(point.level, initial)}</strong>
          <p>理论神力 {formatPower(point.power, initial ? 1 : 3)}</p>
          <p className="muted small">{moment(point.at, zone)}</p>
        </div>
      ) : (
        <p>暂无预测</p>
      )}
    </section>
  )
}
interface Props {
  projection: GrowthProjection
  hours: number
  choose: (hours: number) => void
}
export function Projections({ hours, choose, projection }: Props) {
  const { line, data } = useApp()
  const { base: fit, trend, at } = projection
  const comparison = useMemo(() => roundPace(line, fit), [line, fit])
  const { level: goal, notice } = calculatorGoalState(data)
  const zone = data.settings.timeZone
  const latest = line.latest
  if (!latest) return <CheckSummary />
  const checkAt = checkTarget(line, 'overview')
  const tomorrow = at(checkAt)
  // Cards and curves share the exact view clock. Only the saved check uses the minute slot.
  const endpointAt = line.asOf + hours * HOUR
  const endpoint = endpointAt === checkAt ? tomorrow : at(endpointAt)
  const now = at(line.asOf)
  const declined = line.current?.declined
  const rate = trend
    ? endpoint.continuous !== undefined && now.continuous !== undefined
      ? (Number(endpoint.continuous - now.continuous) / 1e18) * (24 / hours)
      : undefined
    : fit.fixed?.rate
  const target = goal ? projection.predict({ kind: 'level', level: goal }) : undefined
  const gap =
    goal && !line.mixedPlayers && !declined && !target?.reached
      ? BigInt(goal) - BigInt(latest.level)
      : 0n
  const due =
    !line.mixedPlayers &&
    !declined &&
    target?.at !== undefined &&
    !target.reached &&
    target.at <= line.asOf
  return (
    <>
      <Card
        title="增长效率与目标预测"
        icon="graph-up"
        id="forecast"
        className="ov-projection-card"
        actions={
          <Link to="/forecast">
            更多预测 <Icon name="chevron-right" />
          </Link>
        }
      >
        <div className="ov-projections">
          <section className="ov-projection ov-target">
            {target && goal && (
              <>
                <div className="ov-goal-title">
                  <h3>计算器目标</h3>
                  <strong className="ov-emphasis">{grouped(goal)} 级</strong>
                </div>
                <Link className="ov-adjust" aria-label="调整计算器目标" to="/calculator#goal">
                  调整
                </Link>
              </>
            )}
            {target && goal ? (
              <div className="ov-flow">
                {gap > 0n && (
                  <p className="ov-gap">
                    {latest.synthetic ? '转生起点' : '末次实测'}距目标还差 {grouped(gap)} 级
                  </p>
                )}
                {line.mixedPlayers ? (
                  <Link to="/records#history">核对玩家记录</Link>
                ) : declined ? (
                  <p>本轮等级下降待核对，暂不判断是否达标。</p>
                ) : target.reached ? (
                  <p className="good">记录时已达到</p>
                ) : target.at !== undefined ? (
                  <div className="ov-time">
                    <p className="ov-eta">
                      {due
                        ? '已过预计时刻，待实测'
                        : '从现在起还需 ' + elapsed(target.at - line.asOf, target.initial)}
                    </p>
                    <p className="small muted">
                      {due ? '原预计' : '预计'} {arrival(target.at, latest.at, zone)}
                    </p>
                  </div>
                ) : target.reason && target.reason === endpoint.reason ? null : (
                  <p>{target.reason ?? '暂无预计到达时间'}</p>
                )}
              </div>
            ) : (
              <div className="ov-flow">
                {notice && <p className="error">{notice}</p>}
                <Link className="ov-set-goal" to="/calculator#goal">
                  {notice ? '核对计算器目标' : '去计算器填写目标'}
                </Link>
              </div>
            )}
          </section>
          <ForecastPoint title="当前预测" point={now} zone={zone} />
          <ForecastPoint title={horizonLabel(hours) + '后预测'} point={endpoint} zone={zone} />
        </div>
        <div className="between ov-speed">
          {rate !== undefined && (
            <strong className="small">
              {trend ? '时段平均增速' : fit.initial ? '初步估算' : '按本轮速度估算'} ·{' '}
              {rateText(rate, fit.initial)}
            </strong>
          )}
          <Horizon label="预测时段" hours={hours} choose={choose} />
        </div>
        {endpoint.reason ? (
          <p className="hint">{endpoint.reason}</p>
        ) : trend ? (
          <TrendBasis trend={trend} />
        ) : fit.initial ? (
          <p className="small muted">初步估算，请补记等级后复核。</p>
        ) : null}
        {projection.note && <p className="small muted">{projection.note}</p>}
        {comparison && (
          <details className="ov-method">
            <summary>与上轮的神力增速对比</summary>
            <Pace comparison={comparison} zone={zone} />
          </details>
        )}
        {tomorrow.level && tomorrow.at !== undefined && (
          <div className="between ov-check">
            <span className="small">
              对账时刻 {moment(checkAt, zone)} ·{' '}
              <strong>预计 {grouped(tomorrow.level)} 级</strong>
            </span>
            <SaveCheck scope="overview" prediction={tomorrow} />
          </div>
        )}
        <CheckSummary />
      </Card>
    </>
  )
}
