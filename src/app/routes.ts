import type { IconName } from '../components/Icon'
import { CalculatorPage } from '../pages/CalculatorPage'
import { ForecastPage } from '../pages/ForecastPage'
import { GuidesPage } from '../pages/GuidesPage'
import { OverviewPage } from '../pages/OverviewPage'
import { RecordsPage } from '../pages/RecordsPage'

export const primaryRoutes = [
  {
    path: '/calculator',
    icon: 'calculator',
    label: '计算器',
    Page: CalculatorPage,
  },
  { path: '/overview', icon: 'overview', label: '概览', Page: OverviewPage },
  { path: '/records', icon: 'records', label: '记录', Page: RecordsPage },
  { path: '/forecast', icon: 'forecast', label: '预测', Page: ForecastPage },
  { path: '/guides', icon: 'guides', label: '攻略', Page: GuidesPage },
] satisfies {
  path: string
  icon: IconName
  label: string
  Page: typeof OverviewPage
}[]
