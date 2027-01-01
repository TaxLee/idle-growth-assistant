import { trendNote } from '../trendNote'
import { useMemo } from 'react'
import { Link } from 'react-router'
import { useApp } from '../../app/context'
import type { Prediction } from '../../domain/forecast'
import { growthProjection } from '../../domain/roundTrend'
import { formatPower, grouped } from '../../domain/power'
import { Icon } from '../../ui/shared'
import { SaveCheck } from './CheckPanel'
import { selectedKind, type Request, type View } from './inputs'
import { arrival, elapsed, elapsedTarget, levelText, moment, rateText } from './presentation'

function EstimateTime({
  prediction,
  zone,
  origin,
  asOf,
  reset,
}: {
  prediction: Prediction
  zone: string
  origin: number
  asOf: number
  reset: boolean
}) {
  const { at, initial, reached } = prediction
  if (reached)
    return (
      <p className="good">
        <strong>{reset ? '转生起点已达到' : '记录时已达到'} · 0 小时</strong>
      </p>
    )
  if (at === undefined) return null
  const passed = at <= asOf
  const duration = elapsed(at - origin, initial)
  const remaining = elapsed(at - asOf, initial)
  return (
    <div className="fc-block">
      <p className="fc-arrival">
        <span className="small muted">{passed ? '原预计到达时间' : '预计到达时间'}</span>{' '}
        <strong className="metric">{arrival(at, origin, zone)}</strong>
      </p>
      {!passed && duration !== remaining && (
        <p className="between small">
          <span className="muted">从现在起还需</span> <strong>{remaining}</strong>
        </p>
      )}
      <p className="between small">
        <span className="muted">
          {passed ? '原预计用时' : reset ? '从转生到目标' : '从实测到目标'}
        </span>
        <span>{duration}</span>
      </p>
    </div>
  )
}

function AtTime({
  prediction,
  zone,
  next,
  goal,
  reset,
}: {
  prediction: Prediction
  zone: string
  reset: boolean
  next?: boolean
  goal?: string
}) {
  const { level, at, power } = prediction
  if (at === undefined || !level || power === undefined) return null
  const origin = at === prediction.originAt
  const first = prediction.initial && !origin
  const prefix = at <= prediction.asOf ? '原预计' : '预计'
  const gap = goal && at > prediction.asOf ? BigInt(goal) - BigInt(level) : undefined
  return (
    <div className={next && goal ? 'fc-block fc-daily' : 'fc-block'}>
      <p className="small muted">
        {next
          ? reset
            ? '转生后 24 小时 · '
            : '实测后 24 小时 · '
          : origin
            ? '预测起点 '
            : prefix + '到 '}
        {moment(at, zone)}
      </p>
      <strong className="metric">
        {origin ? (reset ? '转生起点 ' : '实测 ') : first ? prefix : prefix + ' '}
        {levelText(level, first)}
      </strong>
      <p>
        {origin ? '' : prefix}理论神力 {formatPower(power, first ? 1 : 3)}
      </p>
      {!first && (
        <details className="small">
          <summary>原始理论神力</summary>
          <p className="fc-raw">{power.toString()}</p>
        </details>
      )}
      {gap !== undefined && gap > 0n && (
        <p>
          届时距目标约{' '}
          {first ? levelText(gap.toString(), true).replace(/^约 /, '') : grouped(gap) + ' 级'}
        </p>
      )}
      <SaveCheck scope="forecast" prediction={prediction} />
    </div>
  )
}

const method: Record<string, string> = {
  latest_interval_v1: '最近合格区间',
  short_interval_median_v1: '相邻区间中位数',
  last_positive_power_v1: '最近正增长下限',
  recent_theil_sen_v1: '近期趋势',
  segment_average_v1: '本段平均速度',
  historical_same_context_v1: '同环境历史速度',
  author_adaptive_v1: '本档实测与作者先验',
}

type ResultProps = { view: View; fields: Record<string, string>; request: Request }

export function Result({ view, fields, request }: ResultProps) {
  const { data, line, snapshot } = useApp()
  const { latest, asOf } = line
  const zone = data.settings.timeZone
  const source = '?from=forecast' + (view === 'main' ? '' : '&view=' + view)
  const records = '/records' + source
  const supplement = '/calculator' + source + '&quick=1#observation'
  const kind = selectedKind(view, fields.kind)
  const manual = view === 'custom' && fields.mode === 'MANUAL_SCENARIO'
  const title = manual ? '按自填速度估算的结果' : '预测结果'
  const { query, target, options } = request
  const { mode, manualRateAaPerDay, windowHours, minSpanHours, minPairMinutes, staleHours } =
    options
  // A target edit never changes the sampling window. Reuse the fit for
  // both curves, including the daily reading when the goal is invalid.
  const skip = view === 'custom' && !!request.issue
  const projection = useMemo(
    () =>
      skip
        ? undefined
        : growthProjection(line, {
            mode,
            manualRateAaPerDay,
            windowHours,
            minSpanHours,
            minPairMinutes,
            staleHours,
          }),
    [
      skip,
      line,
      mode,
      manualRateAaPerDay,
      windowHours,
      minSpanHours,
      minPairMinutes,
      staleHours,
    ],
  )
  const fit = projection?.base
  const trend = projection?.trend
  const prediction = query ? projection?.predict(query) : undefined
  const next = useMemo(
    () =>
      view === 'main' && projection
        ? projection.predict({ kind: 'hours', hours: 24 })
        : undefined,
    [projection, view],
  )
  const issue = request.issue ? (
    <p role="alert" className="error">
      输入待核对 · {request.issue}
    </p>
  ) : null

  if (line.mixedPlayers)
    return (
      <section aria-label={title} className="card-body fc-results">
        <p className="error" role="alert">
          本档包含不同的玩家 ID。请先核对记录，再进行预测。
        </p>
        <Link to={records + '#history'}>核对玩家记录</Link>
      </section>
    )
  if (!latest)
    return (
      <section aria-label={title} className="card-body fc-results fc-empty">
        {issue}
        {kind === 'power' && target && <p>最低等级 {grouped(target)} 级</p>}
        <p>观测不足。记下当前等级，就能查看本轮预测。</p>
        <div className="actions">
          <Link className="button primary" to={records}>
            <Icon name="pencil" />
            记录当前等级
          </Link>
          <Link className="button" to={records + '&capture=1'}>
            <Icon name="camera" />
            识别战斗截图
          </Link>
        </div>
      </section>
    )

  const drop = line.mistakes.findLast((pair) => pair.to.round === latest.round)
  const stale = fit?.stale
  const passed = elapsedTarget(latest.at, asOf, prediction?.at)
  const dayPassed = elapsedTarget(latest.at, asOf, next?.at)
  const rateSource =
    prediction?.at !== undefined && prediction.at !== latest.at
      ? prediction
      : next?.level
        ? next
        : undefined
  const rateLabel = manual
    ? '假设神力增速'
    : rateSource === next
      ? '24 小时神力增速'
      : target
        ? '达标估算增速'
        : '预计神力增速'
  const noTarget = !issue && !query && !next ? fit : undefined
  const reason = prediction?.reason ?? next?.reason ?? noTarget?.reason
  const preliminary =
    (prediction?.initial &&
      prediction.level &&
      !prediction.reached &&
      prediction.at !== latest.at) ||
    (next?.initial && next.level)
  const environment =
    latest.uncertain || line.currentUncertain
      ? '环境变更时间待核对。'
      : line.environmentChanged
        ? '上次记录后环境已变化。'
        : ''
  const expired = stale || passed || dayPassed
  const needUpdate =
    !drop &&
    (expired ||
      environment ||
      prediction?.needsObservation ||
      next?.needsObservation ||
      noTarget?.needsObservation)
  const daily = next?.level && (
    <AtTime prediction={next} zone={zone} next goal={target} reset={latest.synthetic} />
  )
  const blank =
    kind === 'time'
      ? '请选择要查询的日期和时刻。'
      : kind === 'power'
        ? '填入理论神力，查看最低等级和达标时间。'
        : '填入目标等级，查看预计到达时间。'
  return (
    <section aria-label={title} className="card-body fc-results">
      <div className="fc-main-answer">
        <h2 className={manual ? 'small' : 'sr-only'}>{title}</h2>
        {issue}
        {drop && (
          <div className="error">
            <p>
              {grouped(drop.from.level)} 级 → {grouped(drop.to.level)} 级，下降{' '}
              {grouped(BigInt(drop.from.level) - BigInt(drop.to.level))} 级
            </p>
            <Link
              to={
                records +
                '&decline=' +
                encodeURIComponent(drop.to.id) +
                '&slot=' +
                snapshot.slot
              }
            >
              核对等级下降
            </Link>
          </div>
        )}
        <div className="fc-output" aria-live="polite" aria-atomic="true">
          {preliminary && <p className="small muted">初步估算，下一次记录后更新</p>}
          {kind === 'power' && target && <p>最低等级 {grouped(target)} 级</p>}
          {!query && daily}
          {!issue && !query && !daily && !reason && <p className="muted">{blank}</p>}
          {prediction && target && (
            <EstimateTime
              prediction={prediction}
              zone={zone}
              origin={latest.at}
              reset={latest.synthetic}
              asOf={asOf}
            />
          )}
          {prediction && !target && (
            <AtTime prediction={prediction} zone={zone} reset={latest.synthetic} />
          )}
          {rateSource?.rate !== undefined && (
            <div className="between small">
              <span className="muted">{rateLabel}</span>
              <strong>{rateText(rateSource.rate, rateSource.initial)}</strong>
            </div>
          )}
          {projection?.note && <p className="small muted">{projection.note}</p>}
          {trend && (prediction?.at !== undefined || next?.level) && (
            <p className="small muted">{trendNote(trend)}</p>
          )}
          {!trend &&
            rateSource?.rate !== undefined &&
            fit?.model &&
            fit.fixedModel &&
            fit.model !== fit.fixedModel &&
            method[fit.model] &&
            method[fit.fixedModel] && (
              <p className="small muted">
                达标时间按{method[fit.model]}估算，指定时间按{method[fit.fixedModel]}
                估算，结果可能无法相互反推。
              </p>
            )}
          {reason && (!environment || reason !== fit?.reason) && <p>{reason}</p>}
        </div>
        {needUpdate && (
          <div className="hint between">
            <div>
              {!expired && !environment && <strong>观测不足</strong>}
              {environment && <p>{environment}</p>}
              {stale && <strong>该补记等级了</strong>}
              {(passed || dayPassed) && (
                <p>
                  {passed
                    ? '原预计时刻'
                    : latest.synthetic
                      ? '转生后 24 小时'
                      : '实测后 24 小时'}
                  已过，待实测。
                </p>
              )}
              {stale && !passed && !dayPassed && (
                <p>{latest.synthetic ? '转生起点已过期。' : '末次实测已过期。'}</p>
              )}
            </div>
            <Link
              to={expired ? supplement : records}
              state={expired ? { returnAfterSave: true } : null}
              className="button primary"
            >
              {expired ? '补记当前等级' : '记录当前等级'}
            </Link>
          </div>
        )}
      </div>
      {query && daily}
    </section>
  )
}
