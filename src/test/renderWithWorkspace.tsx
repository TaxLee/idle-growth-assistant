import 'fake-indexeddb/auto'
import type { ReactElement, ReactNode } from 'react'
import { render } from '@testing-library/react'
import { WorkspaceContext } from '../app/useWorkspace'
import { WorkspaceStore } from '../storage/workspaceStore'

export function renderWithWorkspace(ui: ReactElement) {
  const store = new WorkspaceStore()
  return render(ui, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <WorkspaceContext.Provider value={store}>
        {children}
      </WorkspaceContext.Provider>
    ),
  })
}
