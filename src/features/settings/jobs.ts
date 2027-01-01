import { readText } from '../../app/files'
import { decodeBackup } from '../../domain/archive'
import type { Journal, Snapshot } from '../../domain/model'
import { isStaged } from '../../storage/prepare'
import { planFor, type Mode, type Prepared, type RestoreInput, type Selection } from './restore'
import { verifiedJson } from './transfer'

export type Job =
  | { kind: 'select'; file: File; expected: Snapshot; mode: Mode }
  | { kind: 'inspect'; input: RestoreInput; mode: Mode }
  | { kind: 'save'; data: Journal; legacy: boolean }
  | { kind: 'verify'; data: Journal }
export type Reply =
  | { kind: 'select'; data: Journal; prepared: Prepared }
  | { kind: 'inspect'; plan: Prepared['plan'] }
  | { kind: 'save'; text: string }
  | { kind: 'verified' }
  | { kind: 'failed'; message: string }

// A long series of v14 predictions repeats most input triples in every
// training prefix. The structured clone algorithm can transmit an identical
// triple once. Share references only in the worker's read-only export input,
// never in a restored journal or the live database.
async function send(worker: Worker, job: Job, signal: AbortSignal) {
  if ((job.kind !== 'save' && job.kind !== 'verify') || job.data.validationRuns.length < 2) {
    worker.postMessage(job)
    return
  }
  const { drafts, ...body } = job.data
  const data = { ...body, drafts: { ...drafts } }
  const canYield = isStaged(body)
  const seen = new Map<string, unknown[]>()
  const share = (item: unknown) => {
    if (
      !Array.isArray(item) ||
      item.length !== 3 ||
      typeof item[0] !== 'string' ||
      typeof item[1] !== 'number' ||
      (item[2] !== null && typeof item[2] !== 'number') ||
      Object.keys(item).length !== 3
    )
      return item
    const last = seen.get(item[0])
    if (last && Object.is(last[1], item[1]) && Object.is(last[2], item[2])) return last
    const copy = [item[0], item[1], item[2]]
    seen.set(item[0], copy)
    return copy
  }
  const validationRuns: unknown[] = []
  let sincePause = 0
  for (const run of data.validationRuns) {
    if (
      !run ||
      typeof run !== 'object' ||
      Array.isArray(run) ||
      !('inputs' in run) ||
      !Array.isArray(run.inputs)
    ) {
      validationRuns.push(run)
      continue
    }
    validationRuns.push({ ...run, inputs: run.inputs.map(share) })
    sincePause += run.inputs.length
    // This preparation is outside a transaction. Let the user cancel
    // even before the worker has received the first message.
    if (sincePause >= 65_536 && canYield) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
      signal.throwIfAborted()
      sincePause = 0
    }
  }
  worker.postMessage({ ...job, data: { ...data, validationRuns } })
}

// Workers only see detached values. A startup failure is safe to retry on
// the caller, but never retry a reported validation failure or any write.
async function request(job: Job, signal?: AbortSignal) {
  if (typeof Worker === 'undefined') return
  let worker: Worker
  try {
    worker = new Worker(new URL('./backup.worker.ts', import.meta.url), { type: 'module' })
  } catch {
    return
  }
  const transfer = new AbortController()
  let abort: (() => void) | undefined
  try {
    const result = await new Promise<Reply | undefined>((resolve, reject) => {
      abort = () => reject(signal?.reason)
      signal?.addEventListener('abort', abort, { once: true })
      worker.onmessage = (event: MessageEvent<Reply>) => resolve(event.data)
      worker.onerror = (event) => {
        event.preventDefault()
        resolve(undefined)
      }
      worker.onmessageerror = () => resolve(undefined)
      void send(worker, job, transfer.signal).catch(() => resolve(undefined))
    })
    if (result?.kind === 'failed') throw Error(result.message)
    return result
  } finally {
    if (abort) signal?.removeEventListener('abort', abort)
    transfer.abort()
    worker.terminate()
  }
}

const fileLimit = 512 * 1024

// A short history can contain hundreds of signed training prefixes or a
// large pasted import. Estimate cost from lengths without serializing it.
export function largeJournal(data: Journal) {
  let rows =
    data.observations.length +
    data.events.length +
    data.deletions.length +
    data.balances.length +
    data.aliases.length +
    data.workspace.length +
    data.sources.length
  if (
    rows >= 4096 ||
    data.entries.length +
      data.validationRuns.length +
      data.planTrials.length +
      data.forecastChecks.length >=
      128
  )
    return true
  let size = 0
  for (const run of data.validationRuns) {
    if (run && typeof run === 'object' && 'inputs' in run && Array.isArray(run.inputs))
      size += 32 * run.inputs.length
  }
  for (const { payload } of data.entries) size += payload.length
  for (const { value } of data.workspace) size += value.length
  for (const raw of Object.values(data.drafts)) size += raw.length
  for (const { rawText } of data.sources) size += rawText.length
  if (size >= fileLimit) return true
  for (const row of data.observations) rows += row.revisions?.length ?? 0
  for (const row of data.events) rows += row.revisions?.length ?? 0
  for (const row of data.balances) rows += row.versions.length
  return rows >= 4096
}

async function decodeLocal(file: File, signal: AbortSignal) {
  const content = await readText(file)
  signal.throwIfAborted()
  const result = await decodeBackup(content)
  signal.throwIfAborted()
  return result
}

// Prepare the first restore preview where the file was decoded. The plan
// and the incoming journal cross the worker boundary in a single message.
export async function readSelection(
  file: File,
  expected: Snapshot,
  mode: Mode,
  signal: AbortSignal,
): Promise<Selection> {
  signal.throwIfAborted()
  if (file.size >= fileLimit || largeJournal(expected.data)) {
    const answer = await request({ kind: 'select', file, expected, mode }, signal)
    signal.throwIfAborted()
    if (answer?.kind === 'select')
      return { name: file.name, expected, incoming: answer.data, prepared: answer.prepared }
  }
  return { name: file.name, expected, incoming: await decodeLocal(file, signal) }
}

export async function inspectSelection(
  { name, expected, incoming }: Selection,
  mode: Mode,
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  const input = { name, expected, incoming }
  const answer = await request({ kind: 'inspect', input, mode }, signal)
  signal.throwIfAborted()
  return answer?.kind === 'inspect' ? answer.plan : planFor(input, mode)
}

export async function exportJson(data: Journal, legacy: boolean, signal?: AbortSignal) {
  signal?.throwIfAborted()
  if (largeJournal(data)) {
    const answer = await request({ kind: 'save', data, legacy }, signal)
    signal?.throwIfAborted()
    if (answer?.kind === 'save') return answer.text
  }
  return verifiedJson(data, legacy)
}

// Before restoring or resetting we require the same full read-back as a
// download. Leave the large serialized copy in the worker that checked it.
export async function verifyRestore(data: Journal, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted()
  if (largeJournal(data)) {
    const answer = await request({ kind: 'verify', data }, signal)
    signal?.throwIfAborted()
    if (answer?.kind === 'verified') return
  }
  await verifiedJson(data, false)
  signal?.throwIfAborted()
}
