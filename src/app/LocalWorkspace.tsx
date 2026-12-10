import { useEffect, useState, type ReactNode } from 'react'
import { WorkspaceStore } from '../storage/workspaceStore'
import { WorkspaceContext, useWorkspace } from './useWorkspace'
import { playerDatabase, useSlot } from './useSlot'

function WorkspaceContent({ children }: { children: ReactNode }) {
  const { ready, error, warning, retry } = useWorkspace()
  return (
    <>
      {warning && (
        <p className="mx-auto max-w-4xl p-3" role="status">
          {warning}
        </p>
      )}
      {error && (
        <p className="mx-auto max-w-4xl p-3 text-amber-200" role="alert">
          {error}{' '}
          {ready && (
            <button className="underline" onClick={retry}>
              重试
            </button>
          )}
        </p>
      )}
      {ready ? children : !error && <p className="p-4">正在读取本地数据…</p>}
    </>
  )
}

export function LocalWorkspace({ children }: { children: ReactNode }) {
  const database = playerDatabase(useSlot())
  const [store] = useState(() => new WorkspaceStore(database))
  useEffect(() => store.start(), [store])
  return (
    <WorkspaceContext.Provider value={store}>
      <WorkspaceContent>{children}</WorkspaceContent>
    </WorkspaceContext.Provider>
  )
}
