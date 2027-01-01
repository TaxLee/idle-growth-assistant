import { problem } from '../../app/files'
import { combine, inspectEmpty } from '../../domain/archive'
import { sameValue } from '../../domain/archiveIdentity'
import type { Journal, Snapshot } from '../../domain/model'

export type Mode = 'empty' | 'merge'
export type RestoreInput = { name: string; incoming: Journal; expected: Snapshot }
export type Prepared = { mode: Mode; plan: ReturnType<typeof planFor> }
export type Selection = RestoreInput & { prepared?: Prepared }

export function planFor(selected: RestoreInput, mode: Mode) {
  const { expected, incoming } = selected
  try {
    const result =
      mode === 'empty'
        ? { ...inspectEmpty(expected.data, incoming), data: incoming }
        : combine(expected.data, incoming, mode)
    return { ...result, changed: !sameValue(expected.data, result.data) }
  } catch (error) {
    return { error: problem(error) }
  }
}

export function workspaceCount(data: Journal) {
  return data.workspace.length + Object.keys(data.drafts).length
}

export function receiptCount(data: Journal) {
  return (
    data.entries.length +
    data.forecastChecks.length +
    data.validationRuns.length +
    data.planTrials.length
  )
}
