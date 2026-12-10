import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { primaryRoutes } from '../app/routes'
import { SlotContext, type CaseHistory } from '../app/useSlot'
import { WorkspaceContext } from '../app/useWorkspace'
import { SettingsPage } from '../pages/SettingsPage'
import { NotFoundPage } from '../pages/NotFoundPage'
import { exampleFields } from '../components/forecast/workbookInput'
import { chapters, type Lesson } from './lessons'
import type { WorkspaceData } from '../storage/workspace'

function readOnly() {
  throw new Error('请退出教程，在自己的档位保存。')
}
const subscribe = () => () => {}

function makeCaseWorkspace() {
  const values: WorkspaceData = {
    ...exampleFields(),
    'entry.id': 'tutorial-draft',
    'entry.kind': 'level',
    'entry.route': '',
    'entry.instant': '2026-12-02T09:27',
    'entry.level': '1',
  }
  const snapshot = {
    values,
    ready: true,
    saving: false,
    hasUnsavedEdits: false,
    error: '',
    warning: '',
  }
  return {
    getSnapshot: () => snapshot,
    subscribe,
    write: readOnly,
    retry: readOnly,
  }
}

const workspace = makeCaseWorkspace()
const stepCount = chapters.reduce(
  (total, chapter) => total + chapter.lessons.length,
  0,
)

function finishTour() {
  if (window.parent === window) {
    window.location.assign('/calculator')
    return
  }
  window.parent.postMessage('end-case-tutorial', location.origin)
}

function CaseScreen({
  chapter,
  lesson,
  history,
}: {
  chapter: number
  lesson: Lesson
  history: CaseHistory
}) {
  const viewport = useRef<HTMLDivElement>(null)
  const route = lesson.route ?? chapters[chapter].route
  useLayoutEffect(() => {
    const view = viewport.current!
    const target = view.querySelector<HTMLElement>(lesson.target)
    if (!target) return
    // Reveal the actual disclosure or dialog in the inert preview, without invoking an action.
    for (
      let el: HTMLElement | null = target;
      el && el !== view;
      el = el.parentElement
    ) {
      if (el instanceof HTMLDetailsElement || el instanceof HTMLDialogElement)
        el.open = true
    }
    target.classList.add('case-target')
    function align() {
      if (!target) return
      view.scrollTop +=
        target.getBoundingClientRect().top -
        view.getBoundingClientRect().top -
        18
    }
    align()
    const resize = new ResizeObserver(align)
    resize.observe(view)
    resize.observe(view.firstElementChild!)
    return () => resize.disconnect()
  }, [lesson])
  return (
    <div className="case-viewport" ref={viewport}>
      <div className="mist-layout case-screen" inert>
        <MemoryRouter initialEntries={[route]}>
          <SlotContext.Provider
            value={{ id: '1', example: history, switchSlot: readOnly }}
          >
            <WorkspaceContext.Provider value={workspace}>
              <Routes>
                {primaryRoutes.map(({ path, Page }) => (
                  <Route key={path} path={path} element={<Page />} />
                ))}
                <Route path="/settings" element={<SettingsPage />} />
                <Route path="*" element={<NotFoundPage />} />
              </Routes>
            </WorkspaceContext.Provider>
          </SlotContext.Provider>
        </MemoryRouter>
      </div>
    </div>
  )
}

export function CaseTour({ history }: { history: CaseHistory }) {
  const [[page, index], go] = useState([0, 0])
  const chapter = chapters[page]
  const lesson = chapter.lessons[index]
  const stepNumber = chapters
    .slice(0, page)
    .reduce((total, previous) => total + previous.lessons.length, index + 1)
  const last = stepNumber === stepCount
  function move(direction: number) {
    const next = index + direction
    if (next < 0 && page > 0)
      go([page - 1, chapters[page - 1].lessons.length - 1])
    else if (next >= chapter.lessons.length && page < chapters.length - 1)
      go([page + 1, 0])
    else if (next >= 0 && next < chapter.lessons.length) go([page, next])
  }
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape' && window.parent !== window) {
        event.preventDefault()
        finishTour()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  return (
    <main className="case-player" aria-label="成长助手使用教程">
      <CaseScreen
        key={page + ':' + index}
        chapter={page}
        lesson={lesson}
        history={history}
      />
      <aside className="case-bubble" aria-label="当前步骤说明">
        <div className="case-progress">
          <select
            aria-label="选择教程章节"
            value={page}
            onChange={(e) => go([Number(e.target.value), 0])}
          >
            {chapters.map((c, n) => (
              <option key={c.route} value={n}>
                {c.name}
              </option>
            ))}
          </select>
          <span className="case-counter">
            第 {stepNumber} / {stepCount} 步
          </span>
        </div>
        <div className="case-explanation" aria-live="polite" aria-atomic="true">
          <h1>{lesson.title}</h1>
          <p>{lesson.text}</p>
        </div>
        <nav className="case-controls" aria-label="切换教程步骤">
          <button disabled={stepNumber === 1} onClick={() => move(-1)}>
            上一步
          </button>
          <button
            className="case-next"
            onClick={() => (last ? finishTour() : move(1))}
          >
            {last ? '完成教程' : '下一步'}
          </button>
        </nav>
      </aside>
    </main>
  )
}
