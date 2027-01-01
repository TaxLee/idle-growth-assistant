import { decodeBackup, encodeBackup } from '../../domain/archive'
import { sameValue } from '../../domain/archiveIdentity'
import type { Journal, Snapshot } from '../../domain/model'

export function sameSnapshot(a: Snapshot, b: Snapshot): boolean {
  return (
    a.slot === b.slot &&
    a.generation === b.generation &&
    a.revision === b.revision &&
    a.data.settings.timeZone === b.data.settings.timeZone &&
    sameValue(a.data.drafts, b.data.drafts)
  )
}

export async function verifiedJson(data: Journal, legacy: boolean): Promise<string> {
  const content = encodeBackup(data, legacy)
  const checked = await decodeBackup(content)
  if (!legacy && !sameValue(data, checked)) {
    throw Error('备份回读结果与本档不一致，请保留原档并另存诊断文件。')
  }
  return content
}

// The wrapper deliberately has no schemaVersion. Even if the underlying
// journal could be serialized as-is, this export has not passed recovery.
export function diagnostics(data: unknown): string {
  return JSON.stringify(
    { purpose: '未校验的原始数据，仅供排查', data },
    (_, value: unknown) => {
      if (typeof value === 'bigint' || (typeof value === 'number' && !Number.isFinite(value))) {
        return { type: typeof value, value: String(value) }
      }
      if (value === undefined) return { type: 'undefined' }
      if (ArrayBuffer.isView(value)) {
        const bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
        return { type: value.constructor.name, bytes: [...bytes] }
      }
      if (value instanceof ArrayBuffer)
        return { type: 'ArrayBuffer', bytes: [...new Uint8Array(value)] }
      return value
    },
  )
}
