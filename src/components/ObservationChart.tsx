import { chartForecast, horizons } from '../forecast/horizons'
import type { RateEstimate } from '../forecast/types'
import { formatGamePower } from '../format/scenarioPower'
import { formatInstant } from '../format/instant'
import {
  Component,
  lazy,
  Suspense,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import type { summarizeHistory } from '../analysis/overview'
import { compareTimed } from '../domain/history'
import { makeChart } from '../analysis/overview'

import { useWorkspace } from '../app/useWorkspace'

const PowerChart = lazy(() => import('./PowerChart'))

class ChartBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    return this.state.failed ? (
      <p role="status">曲线暂时无法显示，可展开下方原始观测查看记录。</p>
    ) : (
      this.props.children
    )
  }
}

function PointList({
  chart,
  zone,
}: {
  chart: ReturnType<typeof makeChart>
  zone: string
}) {
  const [page, setPage] = useState(0)
  const points = useMemo(
    () =>
      chart.groups
        .flatMap((group) => group.points)
        .sort(
          (a, b) =>
            b.observation.time.timestamp - a.observation.time.timestamp ||
            compareTimed(a.observation, b.observation),
        ),
    [chart],
  )
  const pages = Math.ceil(points.length / 20)
  const index = Math.min(page, pages - 1)
  return (
    <details className="mt-3 border-t border-slate-700 pt-1">
      <summary>原始观测（{points.length}）</summary>
      <ul className="divide-y divide-slate-800">
        {points
          .slice(index * 20, (index + 1) * 20)
          .map(({ observation, raw }) => (
            <li
              key={observation.id}
              className="grid gap-1 py-2 text-sm sm:grid-cols-2"
            >
              <span>{formatInstant(observation.time, zone)}</span>
              <span>
                {BigInt(observation.level).toLocaleString('zh-CN')} 级
              </span>
              <span className="wrap-anywhere font-mono text-xs text-slate-400 sm:col-span-2">
                原始神力 {String(raw)}
              </span>
            </li>
          ))}
      </ul>
      {pages > 1 && (
        <div className="flex items-center justify-between gap-2 text-sm">
          <button disabled={index === 0} onClick={() => setPage(index - 1)}>
            上一页
          </button>
          {index + 1} / {pages}
          <button
            disabled={index + 1 === pages}
            onClick={() => setPage(index + 1)}
          >
            下一页
          </button>
        </div>
      )}
    </details>
  )
}

export function ObservationChart({
  summary,
  rate,
  zone,
}: {
  rate: RateEstimate
  summary: ReturnType<typeof summarizeHistory>
  zone: string
}) {
  const { values, write } = useWorkspace()
  const hourly = values['overview.hourly'] === '1'
  const all = values['overview.scope'] === 'all'
  const { segments, current } = summary
  const [hours, setHours] = useState<number>(24)
  const projected = useMemo(() => chartForecast(rate, hours), [rate, hours])
  const cycleId = current?.id
  const chart = useMemo(
    () =>
      makeChart(
        all ? segments : segments.filter((s) => s.cycleId === cycleId),
        projected,
      ),
    [all, segments, cycleId, projected],
  )
  const pointCount = chart.groups.reduce((n, g) => n + g.points.length, 0)
  return (
    <section
      className="overview-panel overview-chart"
      aria-labelledby="chart-title"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="chart-title">理论神力曲线</h2>
        <div role="group" aria-label="曲线范围" className="flex gap-1">
          {(['本轮', '全部周期'] as const).map((label, i) => (
            <button
              key={label}
              aria-pressed={all === Boolean(i)}
              onClick={() => write({ 'overview.scope': i ? 'all' : 'current' })}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {pointCount ? (
        <>
          <p className="my-2 text-xs text-slate-400">
            圆点为实测等级{chart.projected.length === 3 && '，菱形为指定预测点'}{' '}
            · {chart.unit} · {pointCount} 条等级记录 · {zone}
          </p>
          {chart.plottable ? (
            <>
              <label className="hourly-toggle">
                <input
                  type="checkbox"
                  checked={hourly}
                  onChange={(event) =>
                    write({
                      'overview.hourly': event.target.checked ? '1' : '0',
                    })
                  }
                />
                按 1 小时查看拟合数据
              </label>
              <ChartBoundary>
                <Suspense fallback={<p className="py-12">正在载入曲线…</p>}>
                  <PowerChart
                    chart={chart}
                    zone={zone}
                    hourly={hourly}
                    rate={rate}
                  />
                </Suspense>
              </ChartBoundary>
            </>
          ) : (
            <p>当前数值超出曲线的可用精度，请展开原始观测查看精确值。</p>
          )}
          <div className="chart-horizons" role="group" aria-label="预测时长">
            {horizons.map(([h, label]) => (
              <button
                key={h}
                type="button"
                aria-pressed={hours === h}
                onClick={() => setHours(h)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="chart-caption" aria-live="polite">
            {projected.length === 3 ? (
              <>
                <p>实线为历史观测，虚线从最后实测延伸至所选时段。</p>
                {projected.slice(1).map((p) => (
                  <p key={p.label}>
                    <strong>{p.label}</strong> ·{' '}
                    {BigInt(p.level).toLocaleString('zh-CN')} 级 ·{' '}
                    {formatGamePower(p.raw)}
                  </p>
                ))}
                {projected[2].warnings.length > 0 && (
                  <p>{projected[2].warnings.join(' ')}</p>
                )}
              </>
            ) : (
              <p>{rate.warnings.at(-1) ?? '当前时段缺少可用预测。'}</p>
            )}
          </div>
          <PointList key={all ? 'all' : 'current'} chart={chart} zone={zone} />
        </>
      ) : (
        <p className="mt-3">记下一次等级，就能查看本轮曲线。</p>
      )}
    </section>
  )
}
