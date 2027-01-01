import type { Entry, Journal, Snapshot } from '../domain/model'
import type { Store } from '../storage/store'
import { apply, type Change, type Command } from '../domain/actions'
import { historyAt, compareOrder } from '../domain/timeline'
import { freeze } from '../domain/validation/freeze'
import { sameValue } from '../domain/archiveIdentity'
import { savedGoal } from './goals'

export type Guard = string | ((data: Journal, at: number) => void)
export function assertRevision(expected: Snapshot, current: Snapshot) {
  if (expected.slot !== current.slot || expected.generation !== current.generation)
    throw Error('此档已切换或重置，请重新打开。')
  if (expected.revision !== current.revision)
    throw Error('本档记录已更新。已保留输入，请核对最新记录后再保存。')
}

export function addEntry(data: Journal, entry: Entry) {
  const previous = data.entries.find((row) => row.id === entry.id)
  if (previous) {
    if (!sameValue(previous, entry)) throw Error('同一依据已保存不同记录，请先核对。')
    return
  }
  data.entries.push(entry)
}

export async function commitFacts(
  store: Store,
  expected: Snapshot,
  commands: Command[],
  now: number,
  guard?: Guard,
) {
  const copy = structuredClone(commands)
  if (!copy.length) throw Error('没有要保存的内容。')
  for (const command of copy) {
    if (command.type === 'import') {
      const { parseText } = await import('../domain/text')
      const { source, rows } = command
      const verified = await parseText(
        source.rawText,
        source.format,
        source.timeZone,
        source.fileName,
      )
      if (!sameValue(source, verified.source) || !sameValue(rows, verified.rows))
        throw Error('预览与原文不一致，请重新预览。')
    }
  }
  const changes: Change[] = []
  const next = await store.commit(
    expected,
    (data) => {
      if (typeof guard === 'string') {
        if (data.drafts[guard] !== expected.data.drafts[guard])
          throw Error('原草稿已改变，请先核对。')
        if (guard === 'record' && data.workspace.some((i) => i.id.startsWith('entry.')))
          data.drafts[guard] = '{}'
        else delete data.drafts[guard]
      } else guard?.(data, now)
      const ids = new Set(data.observations.map((o) => o.id))
      for (const command of copy) changes.push(apply(data, command, now))
      const newReads = data.observations.filter((o) => !ids.has(o.id))
      if (!newReads.length) return
      // One receipt for the newly observed head, never for a correction, past
      // backfill, or old row made visible by a deletion.
      const last = historyAt(data, now)
        .observations.filter((o) => o.time.timestamp <= now)
        .reduce<(typeof data.observations)[number] | undefined>((latest, row) => {
          if (!latest || row.time.timestamp > latest.time.timestamp) return row
          if (row.time.timestamp === latest.time.timestamp && compareOrder(row, latest) > 0)
            return row
          return latest
        }, undefined)
      if (!last || !newReads.some((row) => row.id === last.id)) return
      const frozen = freeze(data, now, savedGoal(data), data.entries)
      if (frozen) addEntry(data, frozen)
    },
    now,
    { readonlyEvidence: true },
  )
  return { next, changes }
}
