import { useForecastChecks } from '../../app/useForecastChecks'
import type { HistoryTimeline } from '../../domain/timeline'
import type { RecordAlias } from '../../domain/history'
import { ForecastChecks, SaveForecastCheck } from './ForecastChecks'
import { overviewDayTarget } from '../../forecast/horizons'
import { Link } from 'react-router'
import { useWorkspace } from '../../app/useWorkspace'
import { type RateEstimate, projectForecast } from '../../forecast/predict'
import { formatGamePower } from '../../format/scenarioPower'
import { calculatorGoal } from './workbookInput'
import { etaText, observationTime, rateText } from './fields'

export function OverviewForecast({
  rate: etaRate,
  timeline,
  revision,
  aliases,
  asOf,
  zone,
}: {
  rate: RateEstimate
  timeline: HistoryTimeline
  revision: number
  aliases?: RecordAlias[]
  asOf: number
  zone: string
}) {
  const checks = useForecastChecks()
  const { values } = useWorkspace()
  const rate = etaRate.timed ?? etaRate
  const previous = rate.previousComparable
  const active = rate.candidates.find((c) => c.modelId === rate.modelId)
  const percent =
    previous?.rateAaPerDay && active?.rateAaPerDay !== undefined
      ? (active.rateAaPerDay / previous.rateAaPerDay - 1) * 100
      : undefined
  const goal = calculatorGoal(values)
  const target =
    goal.level === undefined
      ? undefined
      : projectForecast(etaRate, { kind: 'level', level: String(goal.level) })
  const now = projectForecast(rate, { kind: 'time', timestamp: asOf })
  const tomorrow = projectForecast(rate, {
    kind: 'time',
    timestamp: overviewDayTarget(asOf),
  })
  const remaining =
    target?.estimatedAt === undefined
      ? target?.unreachable
        ? '按当前增速无法达到'
        : '暂无法估算'
      : target.reached
        ? '实测已达标'
        : target.estimatedAt <= asOf
          ? '预计已达标，待实测'
          : etaText((target.estimatedAt - asOf) / 3_600_000)
  return (
    <section className="mist-panel projections" aria-label="增长效率与目标预测">
      <div className="mist-section-title">
        <h2>成长预测</h2>
        <span>
          更新于 {observationTime(asOf, zone)} · {zone}
        </span>
      </div>
      <div className="projection-grid">
        {(
          [
            ['当前预测', now],
            ['24 小时后预测', tomorrow],
          ] as const
        ).map(([label, projection]) => (
          <section key={label}>
            <h3>{label}</h3>
            <dl>
              <dt>等级</dt>
              <dd>
                {projection.estimatedLevel
                  ? BigInt(projection.estimatedLevel).toLocaleString('zh-CN')
                  : '—'}
              </dd>
              <dt>理论神力</dt>
              <dd>
                {projection.levelPowerRaw
                  ? formatGamePower(BigInt(projection.levelPowerRaw))
                  : '—'}
              </dd>
            </dl>
            {label === '24 小时后预测' &&
              projection.estimatedAt !== undefined && (
                <p>
                  对账时刻 · {observationTime(projection.estimatedAt, zone)}
                </p>
              )}
            {label === '24 小时后预测' && (
              <SaveForecastCheck
                result={projection}
                basis="view"
                revision={revision}
                rows={checks.rows}
              />
            )}
          </section>
        ))}
        <section>
          <h3>计算器目标</h3>
          <dl>
            <dt>目标等级</dt>
            <dd>{goal.level?.toLocaleString('zh-CN') ?? goal.notice}</dd>
            <dt>距目标还需</dt>
            <dd>{remaining}</dd>
          </dl>
          <Link to="/calculator">
            {goal.level ? '调整计算器目标' : '设置计算器目标'}
          </Link>
        </section>
      </div>
      <ForecastChecks
        {...checks}
        timeline={timeline}
        aliases={aliases}
        zone={zone}
      />
      {(tomorrow.status === 'invalid_input' ||
        tomorrow.status === 'insufficient_data') && (
        <p role="status">{tomorrow.warnings.at(-1)}</p>
      )}
      {percent !== undefined &&
      Number.isFinite(percent) &&
      active &&
      previous ? (
        <section aria-label="上一轮速度对比">
          <h3>
            较上一轮{' '}
            {percent.toLocaleString('zh-CN', {
              maximumFractionDigits: 1,
              signDisplay: 'exceptZero',
            })}
            %
          </h3>
          {(
            [
              ['本轮', active],
              ['上轮', previous],
            ] as const
          ).map(([label, c]) => (
            <p key={label}>
              {label} · {rateText(c.rateAaPerDay!)} AA/天 ·{' '}
              {observationTime(c.startAt!, zone)} 至{' '}
              {observationTime(c.endAt!, zone)}
            </p>
          ))}
        </section>
      ) : (
        rate.rateAaPerDay !== undefined && (
          <p>预计增速 {rateText(rate.rateAaPerDay)} AA/天</p>
        )
      )}
      <Link to="/forecast">查看成长预测</Link>
    </section>
  )
}
