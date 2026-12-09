import { Link } from 'react-router'
import { useWorkspace } from '../../app/useWorkspace'
import { type RateEstimate, projectForecast } from '../../forecast/predict'
import { formatGamePower } from '../../format/scenarioPower'
import { workbookBudget } from '../../domain/workbookScenario'
import { forecastKeys, type WorkspaceData } from '../../storage/workspace'
import { workbookInput } from './workbookInput'
import { etaText, modelNames, observationTime, rateText } from './fields'

function calculatorGoal(values: WorkspaceData) {
  try {
    if (values.levelOverride !== undefined) {
      if (
        !/^\d+$/.test(values.levelOverride) ||
        BigInt(values.levelOverride) < 1n
      )
        return { source: '请核对计算器输入' }
      return { level: BigInt(values.levelOverride), source: '计算器手填' }
    }
    if (forecastKeys.every((key) => values[key] === undefined))
      return { source: '尚未设置' }
    return {
      level: workbookBudget(workbookInput(values)).minimumLevel,
      source: '按计算器属性目标换算',
    }
  } catch {
    return { source: '请核对计算器输入' }
  }
}

export function OverviewForecast({
  rate,
  asOf,
  zone,
}: {
  rate: RateEstimate
  asOf: number
  zone: string
}) {
  const { values } = useWorkspace()
  const previous = rate.previousComparable
  const active = rate.candidates.find((c) => c.modelId === rate.modelId)
  const percent =
    previous?.rateAaPerDay && active?.rateAaPerDay
      ? (active.rateAaPerDay / previous.rateAaPerDay - 1) * 100
      : undefined
  const goal = calculatorGoal(values)
  const target =
    goal.level === undefined
      ? undefined
      : projectForecast(rate, { kind: 'level', level: String(goal.level) })
  const now = projectForecast(rate, { kind: 'time', timestamp: asOf })
  const tomorrow = projectForecast(rate, {
    kind: 'time',
    timestamp: asOf + 86_400_000,
  })
  const remaining =
    target?.estimatedAt === undefined
      ? '暂无法估算'
      : target.reached
        ? '实测已达标'
        : target.estimatedAt <= asOf
          ? '预计已达标，待实测'
          : etaText((target.estimatedAt - asOf) / 3_600_000)
  const warnings = [
    ...new Set([
      ...now.warnings,
      ...tomorrow.warnings,
      ...(target?.warnings ?? []),
    ]),
  ]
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
                {projection.estimatedPowerRaw
                  ? formatGamePower(BigInt(projection.estimatedPowerRaw))
                  : '—'}
              </dd>
            </dl>
          </section>
        ))}
        <section>
          <h3>计算器目标</h3>
          <dl>
            <dt>目标等级</dt>
            <dd>{goal.level?.toLocaleString('zh-CN') ?? goal.source}</dd>
            <dt>距目标还需</dt>
            <dd>{remaining}</dd>
          </dl>
          {goal.level !== undefined && <p>{goal.source}</p>}
          <Link to="/calculator">
            {goal.level ? '调整计算器目标' : '设置计算器目标'}
          </Link>
        </section>
      </div>
      <p>
        {rate.modelId
          ? modelNames[rate.modelId] +
            ' · ' +
            rate.observationIds.length +
            ' 条参考记录 · ' +
            rateText(rate.rateAaPerDay!) +
            ' AA/天'
          : rate.warnings.at(-1)}
      </p>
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
              {observationTime(c.endAt!, zone)} · {c.observationIds.length}{' '}
              条记录
            </p>
          ))}
        </section>
      ) : (
        <p>上一轮速度对比 · {rate.comparisonReason ?? '等待本轮可比速率。'}</p>
      )}
      {rate.lastObservedAt !== undefined && (
        <p>
          从 {observationTime(rate.lastObservedAt, zone)}{' '}
          的实测等级起算，假设本轮环境与速度延续。
        </p>
      )}
      {warnings.length > 0 && rate.modelId && (
        <details>
          <summary>外推提示（{warnings.length}）</summary>
          <ul>
            {warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </details>
      )}
      <Link to="/forecast">查看模型与样本</Link>
    </section>
  )
}
