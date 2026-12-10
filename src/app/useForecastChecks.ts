import { useEffect, useState } from 'react'
import { liveQuery } from 'dexie'
import { useSlot } from './useSlot'
import type { ForecastCheck } from '../forecast/forecastCheck'

export function useForecastChecks() {
  const { database } = useSlot()
  const [rows, setRows] = useState<ForecastCheck[]>([])
  const [error, setError] = useState(false)
  useEffect(() => {
    if (!database) return
    const query = liveQuery(() =>
      database.forecastChecks.orderBy('savedAt').reverse().toArray(),
    ).subscribe({
      next: (value) => {
        setRows(value)
        setError(false)
      },
      error: () => setError(true),
    })
    return () => query.unsubscribe()
  }, [database])
  return { rows, error }
}
