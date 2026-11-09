import { Link, Navigate, NavLink, Outlet, Route, Routes } from 'react-router'
import { ForecastPage } from '../pages/ForecastPage'
import { GuidesPage } from '../pages/GuidesPage'
import { NotFoundPage } from '../pages/NotFoundPage'
import { OverviewPage } from '../pages/OverviewPage'
import { RecordsPage } from '../pages/RecordsPage'
import { SettingsPage } from '../pages/SettingsPage'

const primaryRoutes = [
  { path: '/overview', label: '概览', Page: OverviewPage },
  { path: '/records', label: '记录', Page: RecordsPage },
  { path: '/forecast', label: '预测', Page: ForecastPage },
  { path: '/guides', label: '攻略', Page: GuidesPage },
]

function AppLayout() {
  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-10 focus:rounded-md focus:bg-slate-800 focus:px-4 focus:py-3"
      >
        跳到主要内容
      </a>
      <header className="border-b border-slate-800 bg-slate-900 pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-4 px-4 py-2 sm:px-8">
          <Link
            to="/overview"
            className="flex min-h-11 items-center rounded-md font-semibold"
          >
            无限升级·成长助手
          </Link>
          <NavLink
            to="/settings"
            className="flex min-h-11 shrink-0 items-center rounded-md px-3 text-sm text-slate-300 hover:bg-slate-800 aria-[current=page]:bg-violet-400/15 aria-[current=page]:text-violet-200"
          >
            设置
          </NavLink>
        </div>
      </header>
      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto w-full max-w-4xl flex-1 px-4 py-8 sm:px-8 sm:py-12"
      >
        <Outlet />
      </main>
      <footer className="sticky bottom-0 border-t border-slate-800 bg-slate-900 pb-[env(safe-area-inset-bottom)]">
        <nav
          aria-label="主导航"
          className="mx-auto grid max-w-xl grid-cols-4 gap-2 px-4 py-2"
        >
          {primaryRoutes.map(({ path, label }) => (
            <NavLink
              key={path}
              to={path}
              end
              className="flex min-h-11 items-center justify-center rounded-md border border-transparent px-2 text-sm text-slate-300 hover:bg-slate-800 aria-[current=page]:border-violet-400/40 aria-[current=page]:bg-violet-400/15 aria-[current=page]:font-semibold aria-[current=page]:text-violet-200"
            >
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
