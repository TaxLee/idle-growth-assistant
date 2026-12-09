import { createContext, useContext, useSyncExternalStore } from 'react'
import { WorkspaceStore } from '../storage/workspaceStore'

export const WorkspaceContext = createContext<WorkspaceStore | null>(null)

export function useWorkspace() {
  const store = useContext(WorkspaceContext)
  if (!store) throw new Error('本地页面存储尚未初始化。')
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot)
  return { ...snapshot, write: store.write, retry: store.retry }
}
