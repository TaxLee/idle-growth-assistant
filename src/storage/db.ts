import Dexie, { type Table } from 'dexie'
import type {
  BalanceObservation,
  Deletion,
  RecordAlias,
  HistoryEvent,
  Observation,
  Settings,
  SourceFile,
} from '../domain/history'

import type { WorkspaceKey, WorkspaceRow } from './workspace'
import { originalDatabaseName } from './slots'

import type { ForecastCheck } from '../forecast/forecastCheck'
import type { PlanTrial } from '../forecast/planTrial'

export interface LocalState {
  id: 'state'
  revision: number
  generation?: number
  lastBackupGeneratedAt?: number
  aliases?: RecordAlias[]
  settings: Settings
}

export class HistoryDatabase extends Dexie {
  private openedGeneration = 0
  declare forecastChecks: Table<ForecastCheck, string>
  declare planTrials: Table<PlanTrial, string>
  declare observations: Table<Observation, string>
  declare balances: Table<BalanceObservation, string>
  declare events: Table<HistoryEvent, string>
  declare sources: Table<SourceFile, string>
  declare deletions: Table<Deletion, string>
  declare workspace: Table<WorkspaceRow, WorkspaceKey>
  declare metadata: Table<LocalState, string>

  constructor(name = originalDatabaseName) {
    super(name)
    this.version(1).stores({
      observations: 'id, sourceFileId, time.timestamp',
      events: 'id, type',
      sources: 'id',
      metadata: 'id',
    })
    this.version(2).stores({ deletions: 'id' })
    this.version(3).stores({ workspace: 'id' })
    this.version(4).stores({
      events: 'id, type, rebirthId',
      balances: 'id, eventId, &[eventId+phase]',
    })
    this.version(5).stores({ planTrials: 'id' })
    this.version(6).stores({ forecastChecks: 'id, savedAt' })
    this.on('ready', async () => {
      this.openedGeneration = await this.readGeneration()
    })
  }

  get generation() {
    return this.openedGeneration
  }

  async readGeneration() {
    return (await this.metadata.get('state'))?.generation ?? 0
  }

  // A delayed import, save, or draft from before a reset must not repopulate the slot.
  writeTransaction<T>(tables: Table[], action: () => Promise<T>) {
    return this.transaction(
      'rw',
      [...new Set([...tables, this.metadata])],
      async () => {
        if ((await this.readGeneration()) !== this.generation)
          throw new Error('此档位已重置，请重新打开后再操作。')
        return action()
      },
    )
  }
}

export const db = new HistoryDatabase()
