import { basePath } from './base'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import 'bootstrap-icons/font/bootstrap-icons.css'
import '../styles/app.css'
import { Application } from './app/Application'
import { startOffline } from './offline/client'

const entry = new URL(location.href)
// Pages serves each direct route from a directory with a trailing slash.
if (basePath && entry.pathname !== basePath + '/')
  entry.pathname = entry.pathname.replace(/\/$/, '')
if (entry.href !== location.href || entry.searchParams.has('launch')) {
  entry.searchParams.delete('launch')
  history.replaceState(history.state, '', entry)
}
startOffline()
createRoot(document.getElementById('root')!).render(
  <BrowserRouter basename={basePath || '/'}>
    <Application />
  </BrowserRouter>,
)
