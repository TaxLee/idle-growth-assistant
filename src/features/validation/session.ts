import type { Journal } from '../../domain/model'
import type { Mode, ValidationRequest, ValidationResponse } from '../../domain/validation/types'

/** One committed snapshot. Never clone drafts, source files or unrelated reports. */
export function request(data: Journal, asOf: number, mode: Mode): ValidationRequest {
  const { observations, events, deletions, settings } = data
  const history = { observations, events, deletions, settings }
  return {
    asOf,
    mode,
    history: mode === 'saved' ? { ...history, validationRuns: data.validationRuns } : history,
    entries: mode === 'saved' ? data.entries.filter((item) => item.kind === 'validation') : [],
  }
}

/** Terminating a worker does not retract messages already queued on the UI thread. */
export function start(input: ValidationRequest, receive: (reply: ValidationResponse) => void) {
  let worker: Worker | undefined
  let live = true
  function stop() {
    if (!live) return
    live = false
    worker?.terminate()
  }
  function finish(reply: ValidationResponse) {
    if (!live) return
    stop()
    receive(reply)
  }
  const failed = () => finish({ error: '请检查本机离线资源后重试。' })
  try {
    worker = new Worker(new URL('../../workers/validation.worker.ts', import.meta.url), {
      type: 'module',
    })
    worker.onerror = failed
    worker.onmessageerror = failed
    worker.onmessage = ({ data }: MessageEvent<ValidationResponse>) => finish(data)
    worker.postMessage(input)
  } catch {
    queueMicrotask(failed)
  }
  return stop
}
