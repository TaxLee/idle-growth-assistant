import { problem, readText } from '../../app/files'
import { decodeBackup } from '../../domain/archive'
import type { Job, Reply } from './jobs'
import { planFor } from './restore'
import { verifiedJson } from './transfer'

async function execute(task: Job): Promise<Reply> {
  if (task.kind === 'verify') {
    await verifiedJson(task.data, false)
    return { kind: 'verified' }
  }
  if (task.kind === 'save')
    return { kind: 'save', text: await verifiedJson(task.data, task.legacy) }
  if (task.kind === 'inspect') return { kind: 'inspect', plan: planFor(task.input, task.mode) }
  const data = await decodeBackup(await readText(task.file))
  const { mode, expected } = task
  const plan = planFor({ name: task.file.name, expected, incoming: data }, mode)
  return { kind: 'select', data, prepared: { mode, plan } }
}

self.onmessage = async (event: MessageEvent<Job>) => {
  let result: Reply
  try {
    result = await execute(event.data)
  } catch (error) {
    result = { kind: 'failed', message: problem(error) }
  }
  self.postMessage(result)
}
