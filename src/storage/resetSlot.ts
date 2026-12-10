import { db } from './db'
import { initialState } from './history'
import { discardOldJournals } from './workspaceJournal'

export async function resetSlot(database = db) {
  const generation = await database.writeTransaction(
    database.tables,
    async () => {
      const next = database.generation + 1
      await Promise.all(database.tables.map((table) => table.clear()))
      await database.metadata.put({ ...initialState(), generation: next })
      return next
    },
  )
  discardOldJournals(database, generation)
}
