import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { liveQuery } from 'dexie'
import { useNavigate } from 'react-router'
import { HistoryDatabase } from '../storage/db'
import {
  databaseName,
  initialSlot,
  rememberSlot,
  type SlotId,
} from '../storage/slots'
import { SlotContext } from './useSlot'

export function SlotProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate()
  const [selection, setSelection] = useState(() => ({ id: initialSlot() }))
  const focusAfterSwitch = useRef(false)
  const restorePickerFocus = useCallback((picker: HTMLSelectElement | null) => {
    if (picker && focusAfterSwitch.current) {
      focusAfterSwitch.current = false
      picker.focus()
    }
  }, [])
  const [opened, setOpened] = useState<{
    selection: typeof selection
    database: HistoryDatabase
  }>()

  const onReset = useEffectEvent(() => {
    focusAfterSwitch.current = false
    void navigate('/overview', { replace: true })
    setSelection({ id: selection.id })
  })

  useEffect(() => {
    const database = new HistoryDatabase(databaseName(selection.id))
    const session = { selection, database }
    const sub = liveQuery(() => database.readGeneration()).subscribe({
      next: (generation) => {
        if (generation !== database.generation) onReset()
        else setOpened(session)
      },
      // Let the normal page storage errors and retry controls remain available.
      error: () => setOpened(session),
    })
    return () => {
      sub.unsubscribe()
      database.close()
    }
  }, [selection])

  // Unmount the whole previous workspace, including forms, previews, and live queries.
  if (opened?.selection !== selection)
    return (
      <p className="p-4" role="status">
        正在打开档位 {selection.id}…
      </p>
    )

  function switchSlot(id: SlotId) {
    if (selection.id === id) return
    rememberSlot(id)
    focusAfterSwitch.current = true
    setSelection({ id })
  }
  return (
    <SlotContext.Provider
      value={{
        id: selection.id,
        database: opened.database,
        switchSlot,
        restorePickerFocus,
      }}
    >
      {children}
    </SlotContext.Provider>
  )
}
