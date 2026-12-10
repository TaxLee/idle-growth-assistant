import { createContext, useContext, useSyncExternalStore } from 'react'
import type { WorkspaceStore } from '../storage/workspaceStore'

type WorkspaceAccess = Pick<
  WorkspaceStore,
  'getSnapshot' | 'subscribe' | 'write' | 'retry'
>

export const WorkspaceContext = createContext<WorkspaceAccess | null>(null)

export function useWorkspace() {
  const store = useContext(WorkspaceContext)
  if (!store) throw new Error('本地页面存储尚未初始化。')
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot)
  return { ...snapshot, write: store.write, retry: store.retry }
}
