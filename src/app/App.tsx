import { useEffect, useRef, useState } from 'react'
import { liveQuery } from 'dexie'
import { playerDatabase, useSlot } from './useSlot'
import { SlotProvider } from './SlotProvider'
import {
  Link,
  Navigate,
  NavLink,
  Outlet,
  Route,
  Routes,
  useLocation,
} from 'react-router'
import { primaryRoutes } from './routes'
import { SettingsPage } from '../pages/SettingsPage'
import { NotFoundPage } from '../pages/NotFoundPage'
import { Icon } from '../components/Icon'
import { RealmSkinEffect } from './RealmSkinEffect'
import { LocalWorkspace } from './LocalWorkspace'

function LocalStatus() {
  const slot = useSlot()
  const { id } = slot
  const database = playerDatabase(slot)
  const [status, setStatus] = useState('读取中')
  useEffect(() => {
    const sub = liveQuery(() =>
      database.transaction(
        'r',
        database.observations,
        database.events,
        async () =>
          (await database.observations.count()) +
          (await database.events.count()),
      ),
    ).subscribe({
      next: (n) => setStatus(`${n} 条记录`),
      error: () => setStatus('存储不可用'),
    })
    return () => sub.unsubscribe()
  }, [database])
  return (
    <span className="local-status">
      <Icon name="storage" />
      档位 {id} · {status}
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
          to="/calculator"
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
    <SlotProvider>
      <Routes>
        <Route element={<AppLayout />}>
          <Route index element={<Navigate to="/calculator" replace />} />
          {primaryRoutes.map(({ path, Page }) => (
            <Route key={path} path={path} element={<Page />} />
          ))}
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
    </SlotProvider>
  )
}
