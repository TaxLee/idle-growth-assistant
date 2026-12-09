import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import { App } from './App'
import { startOfflineSupport } from '../pwa/client'
import './styles.css'

const root = document.getElementById('root')
if (!root) throw new Error('应用挂载节点缺失。')
startOfflineSupport()

createRoot(root).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
)
