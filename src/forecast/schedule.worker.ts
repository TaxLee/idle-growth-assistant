import { runSchedule, type ScheduleRequest } from './scheduleRun'

let cancelled = false
self.onmessage = (e: MessageEvent<ScheduleRequest | 'cancel'>) => {
  if (e.data === 'cancel') {
    cancelled = true
    return
  }
  const start = performance.now()
  const run = runSchedule(e.data, () => cancelled)
  function batch() {
    const until = performance.now() + 20
    let next = run.next()
    while (!next.done && performance.now() < until) next = run.next()
    self.postMessage({
      ...next.value,
      elapsedMs: Math.round(performance.now() - start),
    })
    if (!next.done) setTimeout(batch, 0)
  }
  batch()
}
