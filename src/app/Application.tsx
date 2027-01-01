import { Component, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, NavLink, Navigate, Route, Routes, useLocation } from 'react-router'
import { Session, useApp } from './context'
import { PreviousInputs } from './PreviousInputs'
import { Icon } from '../ui/shared'
import { onDemand } from '../ui/onDemand'
import { SkinProvider } from '../features/skins'
import { UpdateNotice } from '../offline/panel'
import Calculator from '../features/calculator'
const Overview = onDemand(() => import('../features/overview'))
const Records = onDemand(() => import('../features/records'))
const Forecast = onDemand(() => import('../features/forecast'))
const Guides = onDemand(() => import('../features/guides'))
const Settings = onDemand(() => import('../features/settings'))
const Tutorial = onDemand(
  () => import('../features/tutorial'),
  <p className="toast" role="status">
    正在打开教程…
  </p>,
)
const routes = [
  ['/calculator', '计算器'],
  ['/overview', '概览'],
  ['/records', '记录'],
  ['/forecast', '预测'],
  ['/guides', '攻略'],
] as const

// Keep existing bookmarks on the same focus paths as links in the new pages.
const legacyFragments = new Map([
  ['/settings#backup-title', '#backup'],
  ['/settings#offline-title', '#offline'],
  ['/calculator#attribute-title', '#attributes'],
  ['/calculator#observation-title', '#observation'],
  ['/calculator#calculator-target', '#goal'],
  ['/records#history-list', '#history'],
])

function Navigation() {
  const { slot, data } = useApp()
  const count = data.observations.length + data.events.length
  const { pathname } = useLocation()
  const active = routes.findIndex(([path]) => path === pathname.replace(/\/+$/, ''))
  return (
    <header className="mast">
      <div className="mast-inner">
        <Link className="brand" to="/calculator">
          <span className="logotype" aria-hidden="true" />
          <strong>无限升级 · 成长助手</strong>
        </Link>
        <nav aria-label="主导航">
          {routes.map(([path, label]) => (
            <NavLink key={path} to={path}>
              {label}
            </NavLink>
          ))}
          <span
            aria-hidden="true"
            className="nav-indicator"
            style={{
              transform: 'translateX(' + Math.max(0, active) * 100 + '%)',
              opacity: active < 0 ? 0 : 1,
            }}
          />
        </nav>
        <div className="personal">
          <Link
            to="/settings#storage"
            className="account"
            aria-label={'档位 ' + slot + '，' + count + ' 条记录'}
          >
            <Icon name="layers" />
            <span>
              档位 {slot}
              <span className="count"> · {count} 条记录</span>
            </span>
          </Link>
          <NavLink to="/settings" className="settings-link" aria-label="设置">
            <Icon name="gear" />
            <span>设置</span>
          </NavLink>
        </div>
      </div>
    </header>
  )
}

class Failure extends Component<
  { children: ReactNode; close?: () => void },
  { failed: boolean }
> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <section className="error stack" role="alert">
        <h2>此页暂时无法打开</h2>
        <p>本机记录仍保留。请检查离线资源或恢复网络后重试。</p>
        <div className="actions">
          <button onClick={() => location.reload()}>重新载入</button>
          {this.props.close ? (
            <button onClick={this.props.close}>关闭</button>
          ) : (
            <Link to="/calculator">返回计算器</Link>
          )}
        </div>
      </section>
    )
  }
}
function Pages() {
  const location = useLocation()
  const path = location.pathname
  const previousPath = useRef(path)
  const content = useRef<HTMLElement>(null)
  const fragment = legacyFragments.get(path + location.hash)
  const old =
    path === '/forecast' && new URLSearchParams(location.search).get('view') === 'workbook'
  useEffect(() => {
    const changed = previousPath.current !== path && previousPath.current !== '/'
    previousPath.current = path
    if (fragment) return
    if (!location.hash) {
      const main = content.current
      // Direct entry and correction forms may already have focused a field.
      if (changed && main && !main.contains(document.activeElement)) {
        main.focus({ preventScroll: true })
      }
      if (document.activeElement === main || !main?.contains(document.activeElement))
        window.scrollTo(0, 0)
      return
    }
    const seek = () => {
      const destination = document.getElementById(location.hash.slice(1))
      if (destination) destination.scrollIntoView({ block: 'start' })
      return !!destination
    }
    if (seek()) return
    const watcher = new MutationObserver(() => {
      if (seek()) watcher.disconnect()
    })
    watcher.observe(document.body, { childList: true, subtree: true })
    const end = setTimeout(() => watcher.disconnect(), 3000)
    return () => {
      clearTimeout(end)
      watcher.disconnect()
    }
  }, [fragment, location.hash, path])
  if (fragment)
    return (
      <Navigate
        replace
        to={{ pathname: path, search: location.search, hash: fragment }}
        state={location.state}
      />
    )
  return (
    <SkinProvider>
      <a
        href="#content"
        className="jump"
        onClick={(event) => {
          // Skip the masthead without changing the page's own fragment.
          event.preventDefault()
          content.current?.focus({ preventScroll: true })
          window.scrollTo(0, 0)
        }}
      >
        跳到主要内容
      </a>
      <Navigation />
      <UpdateNotice />
      <main ref={content} className="workspace" id="content" tabIndex={-1}>
        <PreviousInputs />
        <Failure key={path}>
          <Routes>
            <Route path="/calculator" element={<Calculator />} />
            <Route path="/overview" element={<Overview />} />
            <Route path="/records" element={<Records />} />
            <Route
              path="/forecast"
              element={old ? <Navigate to="/calculator" replace /> : <Forecast />}
            />
            <Route path="/guides" element={<Guides />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="*" element={<Navigate to="/calculator" replace />} />
          </Routes>
        </Failure>
      </main>
    </SkinProvider>
  )
}
export function Application() {
  const [lesson, setLesson] = useState<'tour' | 'practice'>()
  const close = () => setLesson(undefined)
  return (
    <Failure>
      <Session tutorial={setLesson}>
        <Pages />
        {lesson && (
          <Failure close={close}>
            <Tutorial kind={lesson} onClose={close} />
          </Failure>
        )}
      </Session>
    </Failure>
  )
}
