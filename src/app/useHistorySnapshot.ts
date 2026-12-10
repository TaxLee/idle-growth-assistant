import { useState, useEffect } from 'react'
import { liveQuery } from 'dexie'
import { readHistory } from '../storage/history'
import { useSlot } from './useSlot'

export function useHistorySnapshot() {
  const { database, example } = useSlot()
  const [snapshot, setSnapshot] =
    useState<Awaited<ReturnType<typeof readHistory>>>()
  const [error, setError] = useState(false)
  const [retry, setRetry] = useState(0)
  const [asOf, setAsOf] = useState(Date.now)
  useEffect(() => {
    if (!database) return
    const refreshClock = () => setAsOf(Date.now())
    const sub = liveQuery(() => readHistory(database)).subscribe({
      next: (value) => {
        setSnapshot(value)
        setError(false)
        refreshClock()
      },
      error: () => setError(true),
    })
    const timer = window.setInterval(refreshClock, 60000)
    window.addEventListener('focus', refreshClock)
    return () => {
      sub.unsubscribe()
      window.clearInterval(timer)
      window.removeEventListener('focus', refreshClock)
    }
  }, [database, retry])
  if (example) return { ...example, error: false, retry: () => {} }
  return { snapshot, error, retry: () => setRetry((n) => n + 1), asOf }
}
