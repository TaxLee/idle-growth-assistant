import { createRoot } from 'react-dom/client'
import '../app/styles.css'
import './tour.css'
import { CaseTour } from './CaseTour'
import { loadCase } from './caseData'

const root = createRoot(document.getElementById('root')!)
async function start() {
  root.render(
    <p role="status" className="p-4">
      正在打开教程…
    </p>,
  )
  try {
    const history = await loadCase()
    root.render(<CaseTour history={history} />)
  } catch {
    root.render(
      <p role="alert" className="p-4">
        教程暂时打不开。<button onClick={() => void start()}>重试</button>
      </p>,
    )
  }
}
void start()
