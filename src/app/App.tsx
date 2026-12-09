import { useEffect, useRef, useState } from 'react'
import { liveQuery } from 'dexie'
import { db } from '../storage/db'
import {
  Link,
  Navigate,
  NavLink,
  Outlet,
  Route,
  Routes,
  useLocation,
} from 'react-router'
import { CalculatorPage } from '../pages/CalculatorPage'
import { ForecastPage } from '../pages/ForecastPage'
import { GuidesPage } from '../pages/GuidesPage'
import { NotFoundPage } from '../pages/NotFoundPage'
import { OverviewPage } from '../pages/OverviewPage'
import { RecordsPage } from '../pages/RecordsPage'
import { SettingsPage } from '../pages/SettingsPage'

import { Icon, type IconName } from '../components/Icon'
import { RealmSkinEffect } from './RealmSkinEffect'
import { LocalWorkspace } from './LocalWorkspace'

const primaryRoutes = [
  { path: '/overview', icon: 'overview', label: '概览', Page: OverviewPage },
  { path: '/records', icon: 'records', label: '记录', Page: RecordsPage },
  { path: '/forecast', icon: 'forecast', label: '预测', Page: ForecastPage },
  {
    path: '/calculator',
    icon: 'calculator',
    label: '收益计算器',
    Page: CalculatorPage,
  },
  { path: '/guides', icon: 'guides', label: '攻略', Page: GuidesPage },
] satisfies {
  path: string
  icon: IconName
  label: string
  Page: typeof OverviewPage
}[]

function LocalStatus() {
  const [status, setStatus] = useState('读取中')
  useEffect(() => {
    const sub = liveQuery(() =>
      db.transaction(
        'r',
        db.observations,
        db.events,
        async () => (await db.observations.count()) + (await db.events.count()),
      ),
    ).subscribe({
      next: (n) => setStatus(`本机 · ${n} 条记录`),
      error: () => setStatus('存储不可用'),
    })
    return () => sub.unsubscribe()
  }, [])
  return (
    <span className="local-status">
      <Icon name="storage" />
      {status}
    </span>
  )
}

function AppLayout() {
  const { pathname, search, hash } = useLocation()
  const previousPath = useRef(pathname)
  useEffect(() => {
    if (
      previousPath.current !== pathname &&
      !hash &&
      !(pathname === '/records' && new URLSearchParams(search).has('add'))
    )
      document.getElementById('main-content')?.focus({ preventScroll: true })
    previousPath.current = pathname
    if (!hash && (window.scrollY || window.scrollX)) window.scrollTo(0, 0)
  }, [pathname, search, hash])
  return (
    <div className="app-layout mist-layout">
      <a href="#main-content" className="skip-link">
        跳到主要内容
      </a>
      <header className="app-header">
        <Link
          to="/overview"
          className="brand"
          aria-label="无限升级·成长助手"
          aria-describedby="brand-credit"
        >
          <img src="/icons/growth-192.png" width="48" height="48" alt="" />
          <span className="brand-name">
            无限升级<span>成长助手</span>
            <small id="brand-credit" className="brand-credit">
              碎金 · 独立开发 · <bdi>ID 642242</bdi>
            </small>
          </span>
        </Link>
        <div className="rail-tools">
          <LocalStatus />
          <NavLink to="/settings" className="settings-link" aria-label="设置">
            <Icon name="settings" />
            <span>设置</span>
          </NavLink>
        </div>
      </header>
      <main id="main-content" tabIndex={-1} className="app-main">
        <LocalWorkspace>
          <RealmSkinEffect>
            <Outlet />
          </RealmSkinEffect>
        </LocalWorkspace>
      </main>
      <footer className="app-navigation">
        <nav aria-label="主导航" className="primary-links">
          {primaryRoutes.map(({ path, icon, label }) => (
            <NavLink key={path} to={path} end className="primary-link">
              <Icon name={icon} />
              {label}
            </NavLink>
          ))}
        </nav>
      </footer>
    </div>
  )
}

export function App() {
  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route index element={<Navigate to="/overview" replace />} />
        {primaryRoutes.map(({ path, Page }) => (
          <Route key={path} path={path} element={<Page />} />
        ))}
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  )
}
