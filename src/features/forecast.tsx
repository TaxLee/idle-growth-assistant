import { onDemand } from '../ui/onDemand'
import { Link, useSearchParams } from 'react-router'
import { useApp, useFields } from '../app/context'
import { calculatorGoalState } from '../app/goals'
import { Icon, PageTitle } from '../ui/shared'
import { CheckHistory } from './forecast/CheckPanel'
import { ForecastForm } from './forecast/Form'
import { Result } from './forecast/Result'
import { resolveInputs, type View } from './forecast/inputs'
import './forecast.css'

const Planning = onDemand(() => import('./planning'), <p role="status">正在准备规划工具…</p>)
const tabs = [
  ['main', '本轮预测', 'graph-up-arrow'],
  ['attributes', '五维达标', 'bullseye'],
  ['schedule', '日程规划', 'calendar3'],
  ['rounds', '多轮推演', 'arrow-repeat'],
] as const

function SingleRound({ view }: { view: View }) {
  const { data } = useApp()
  const draft = useFields('forecast')
  const manual = draft.fields.goal
  const calculator = manual?.trim() ? undefined : calculatorGoalState(data)
  const goal = calculator ? (calculator.level ?? '') : manual
  const request = resolveInputs(view, draft.fields, goal, data.settings.timeZone)
  return (
    <>
      <section className="card fc-layout" aria-label="历史预测结果">
        <ForecastForm
          view={view}
          draft={draft}
          goal={goal}
          goalNotice={calculator?.notice}
          target={request.target}
          issue={request.issue}
        />
        <Result view={view} fields={draft.fields} request={request} />
      </section>
      <CheckHistory scope="forecast" view={view} />
    </>
  )
}

export default function Forecast() {
  const [params] = useSearchParams()
  const route = params.get('view')
  const active = tabs.find(([id]) => id === route)?.[0] ?? 'main'
  // The original query and scenario URLs remain stable for bookmarks and record returns.
  const view = route === 'query' || route === 'custom' ? route : active
  return (
    <div className="stack">
      <PageTitle title="成长预测" />
      <nav className="fc-tabs" aria-label="预测与规划">
        {tabs.map(([id, name, icon]) => (
          <Link
            key={id}
            to={id === 'main' ? '/forecast' : '/forecast?view=' + id}
            aria-current={id === active ? 'page' : undefined}
            aria-label={name}
          >
            <Icon name={icon} />
            {name}
          </Link>
        ))}
      </nav>
      {view === 'attributes' || view === 'schedule' || view === 'rounds' ? (
        <Planning view={view} />
      ) : (
        <SingleRound view={view} />
      )}
    </div>
  )
}
