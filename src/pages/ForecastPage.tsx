import { Link, Navigate, useSearchParams } from 'react-router'
import { HistoryForecast } from '../components/forecast/HistoryForecast'

import { AttributePlanner } from '../components/forecast/AttributePlanner'
import { SchedulePlanner } from '../components/forecast/SchedulePlanner'
import { MultiRoundForecast } from '../components/forecast/MultiRoundForecast'

const views = [
  ['', '本轮预测'],
  ['query', '指定时间与神力'],
  ['attributes', '三维达标'],
  ['schedule', '日程规划'],
  ['custom', '自定义情景'],
  ['rounds', '多轮推演'],
] as const

export function ForecastPage() {
  const [params] = useSearchParams()
  const requested = params.get('view')
  if (requested === 'workbook') return <Navigate to="/calculator" replace />
  const view = views.find(([id]) => id === requested)?.[0] ?? ''
  return (
    <section aria-labelledby="forecast-title">
      <h1 id="forecast-title">预测</h1>
      {!view && <HistoryForecast view="summary" />}
      <div
        role="group"
        aria-label="预测范围"
        className={
          'forecast-views' +
          (!view || view === 'query' ? ' max-[480px]:grid-cols-3!' : '')
        }
      >
        {views
          .filter(([id]) => id !== 'query' || !view || view === 'query')
          .map(([id, label]) => (
            <Link
              key={id}
              to={id ? '/forecast?view=' + id : '/forecast'}
              aria-current={view === id ? 'page' : undefined}
            >
              {label}
            </Link>
          ))}
      </div>
      {view === 'schedule' && <SchedulePlanner />}
      {view === 'attributes' && <AttributePlanner />}
      {view === 'rounds' && <MultiRoundForecast />}
      {(view === 'query' || view === 'custom') && (
        <HistoryForecast view={view} />
      )}
    </section>
  )
}
