// WebKit can reject new worker and resource requests between beforeunload
// and pagehide. A cancelled navigation has no pageshow, so the first input
// in the visible document also resumes work. Never prompt or block leaving.
export function pageActivity(pause: () => void, resume: () => void) {
  let paused = false
  const clearInput = () => {
    window.removeEventListener('pointerdown', back)
    window.removeEventListener('keydown', back)
  }
  function back() {
    if (!paused || document.visibilityState !== 'visible') return
    clearInput()
    paused = false
    resume()
  }
  function hide() {
    clearInput()
    paused = true
    pause()
  }
  function leave() {
    hide()
    window.addEventListener('pointerdown', back, { once: true })
    window.addEventListener('keydown', back, { once: true })
  }
  function show(event: PageTransitionEvent) {
    clearInput()
    if (!paused && !event.persisted) return
    paused = false
    resume()
  }
  function watch(enabled: boolean) {
    if (enabled) window.addEventListener('beforeunload', leave, { passive: true })
    else window.removeEventListener('beforeunload', leave)
  }
  window.addEventListener('pagehide', hide)
  window.addEventListener('pageshow', show)
  return {
    watch,
    dispose() {
      watch(false)
      clearInput()
      window.removeEventListener('pagehide', hide)
      window.removeEventListener('pageshow', show)
    },
  }
}
