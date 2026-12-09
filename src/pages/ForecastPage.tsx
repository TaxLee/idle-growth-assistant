import { Navigate, useSearchParams } from 'react-router'
import { HistoryForecast } from '../components/forecast/HistoryForecast'

export function ForecastPage() {
  const [params] = useSearchParams()
  if (params.get('view') === 'workbook')
    return <Navigate to="/calculator" replace />
  return (
    <section aria-labelledby="forecast-title">
      <h1 id="forecast-title">预测</h1>
      <HistoryForecast />
    </section>
  )
}
