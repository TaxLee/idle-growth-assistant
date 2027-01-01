import { useEffect, useEffectEvent, useMemo, useState } from 'react'
import { sameValue } from '../../domain/archiveIdentity'
import type { LedgerHistory } from '../../domain/model'
import type { PlanRequest, PlanReply, SearchResult } from '../../domain/planner'
import { pageActivity } from '../../offline/pageActivity'

type Evidence = { revision: number; facts: LedgerHistory }
type Result = {
  session: { group: object }
  status: 'stopped' | 'done' | 'error'
  facts?: LedgerHistory
  result?: SearchResult
  error?: string
}

// The key includes the slot, generation, cutoff and inputs. The group
// prevents late A replies from reappearing after a quick A → B → A edit.
export function useSearch(key: string, request?: PlanRequest, evidence?: Evidence) {
  const [retry, setRetry] = useState(0)
  const [last, setLast] = useState<Result>()
  const enabled = !!request
  const group = useMemo(() => ({ key, retry, enabled }), [key, retry, enabled])
  const revision = evidence?.revision
  const session = useMemo(() => ({ group, revision }), [group, revision])
  const current = useMemo(() => {
    if (last?.session === session) return last
    // Saving a frozen schedule increments the revision without changing
    // a calculation. Compare facts only across revisions of this query.
    if (
      last?.session.group === session.group &&
      last.status === 'done' &&
      evidence &&
      last.facts &&
      sameValue(last.facts, evidence.facts)
    )
      return last
  }, [last, session, evidence])
  const running = enabled && !current
  const read = useEffectEvent(() => ({ request, facts: evidence?.facts }))
  useEffect(() => {
    if (!running) return
    let worker: Worker | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    let active = true
    const finish = (reply: PlanReply, facts?: LedgerHistory) => {
      if (!active) return
      active = false
      setLast(
        'result' in reply
          ? { session, status: 'done', result: reply.result, facts }
          : { session, status: 'error', error: reply.error },
      )
    }
    function run() {
      timer = undefined
      if (!active || worker) return
      const failed = { error: '日程计算中断，请重试。' }
      try {
        const job = new Worker(new URL('../../workers/plans.ts', import.meta.url), {
          type: 'module',
        })
        worker = job
        const { request, facts } = read()
        const fail = () => {
          if (worker === job) finish(failed)
        }
        job.onerror = fail
        job.onmessageerror = fail
        job.onmessage = ({ data }: MessageEvent<PlanReply>) => {
          if (worker === job) finish(data, facts)
        }
        job.postMessage(request)
      } catch {
        finish(failed)
      }
    }
    function pause() {
      clearTimeout(timer)
      timer = undefined
      const old = worker
      worker = undefined
      old?.terminate()
    }
    function queue() {
      if (active && !worker && timer === undefined) timer = setTimeout(run, 120)
    }
    const page = pageActivity(pause, queue)
    page.watch(true)
    queue()
    return () => {
      active = false
      page.dispose()
      pause()
    }
  }, [session, running])
  return {
    status: !enabled ? 'idle' : (current?.status ?? 'running'),
    result: current?.result,
    error: current?.error,
    stop: () => setLast({ session, status: 'stopped' }),
    restart: () => setRetry((v) => v + 1),
  }
}
