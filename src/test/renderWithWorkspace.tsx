import 'fake-indexeddb/auto'
import type { ReactElement, ReactNode } from 'react'
import { render } from '@testing-library/react'
import { WorkspaceContext } from '../app/useWorkspace'
import { WorkspaceStore } from '../storage/workspaceStore'
import { db } from '../storage/db'
import { SlotContext } from '../app/useSlot'

export function renderWithWorkspace(ui: ReactElement) {
  const store = new WorkspaceStore()
  return render(ui, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <SlotContext.Provider
        value={{ id: '1', database: db, switchSlot: () => {} }}
      >
        <WorkspaceContext.Provider value={store}>
          {children}
        </WorkspaceContext.Provider>
      </SlotContext.Provider>
    ),
  })
}
