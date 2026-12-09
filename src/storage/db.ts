import Dexie, { type Table } from 'dexie'
import type {
  Deletion,
  RecordAlias,
  HistoryEvent,
  Observation,
  Settings,
  SourceFile,
} from '../domain/history'

import type { WorkspaceKey, WorkspaceRow } from './workspace'

export interface LocalState {
  id: 'state'
  revision: number
  aliases?: RecordAlias[]
  settings: Settings
}

export class HistoryDatabase extends Dexie {
  declare observations: Table<Observation, string>
  declare events: Table<HistoryEvent, string>
  declare sources: Table<SourceFile, string>
  declare deletions: Table<Deletion, string>
  declare workspace: Table<WorkspaceRow, WorkspaceKey>
  declare metadata: Table<LocalState, string>

  constructor(name = 'idle-growth-assistant') {
    super(name)
    this.version(1).stores({
      observations: 'id, sourceFileId, time.timestamp',
      events: 'id, type',
      sources: 'id',
      metadata: 'id',
    })
    this.version(2).stores({ deletions: 'id' })
    this.version(3).stores({ workspace: 'id' })
  }
}

export const db = new HistoryDatabase()
