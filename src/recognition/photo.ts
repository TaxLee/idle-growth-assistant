import type { Instant } from '../domain/model'
import { displayTime, parseInstant } from '../domain/time'

export type Kind = 'battle' | 'attributes'
export const acceptImages = 'image/png,image/jpeg,.png,.jpg,.jpeg'
const maxBytes = 32 * 1024 * 1024

export function checkSelection(kind: Kind, files: readonly File[]): void {
  if (!files.length) throw new Error('请先选择截图。')
  if (kind === 'battle' && files.length !== 1) throw new Error('战斗截图一次请选择一张。')
  for (const file of files) {
    if (!file.size) throw new Error('所选截图是空文件，请重新选择。')
    if (file.size > maxBytes) throw new Error('单张截图请控制在 32 MB 以内。')
    const recognized = file.type
      ? /^image\/(png|jpe?g)$/i.test(file.type)
      : /\.jpe?g$|\.png$/i.test(file.name)
    if (!recognized) throw new Error('请使用 PNG 或 JPEG 格式的竖屏截图。')
  }
}

// Keep spaces, but a filename may never impersonate a separate evidence line.
export function photoName(file: File): string {
  return file.name.replace(/[\r\n\u2028\u2029]/g, ' ') || '截图'
}

export const sourceLabels = {
  embedded: '图片拍摄或创建时间',
  modified: '文件修改时间',
  imageModified: '图片修改时间',
  selected: '选图时间',
}
export type TimeSource = keyof typeof sourceLabels
type PhotoTime = { time: Instant; timeSource: TimeSource }
const dateTags = [
  ['DateTimeOriginal', 'OffsetTimeOriginal'],
  ['CreateDate', 'OffsetTimeDigitized'],
  ['DateTimeDigitized', 'OffsetTimeDigitized'],
  ['ModifyDate', 'OffsetTime'],
] as const

function metadataField(data: unknown, field: string): unknown {
  if (!data || typeof data !== 'object' || !Object.hasOwn(data, field)) return
  return Reflect.get(data, field)
}

export function photoTime(
  data: unknown,
  modified: number,
  selected: number,
  timeZone: string,
): PhotoTime {
  for (const [field, offsetField] of dateTags) {
    const raw = metadataField(data, field)
    if (typeof raw !== 'string') continue
    const value = raw
      .trim()
      .replace(/^(\d{4}):(\d{2}):(\d{2})/, '$1-$2-$3')
      .replace(/(\d{2}:\d{2}:\d{2})\.\d+/, '$1')
    const offset = metadataField(data, offsetField)
    const embedded = value.match(/Z$|[+-]\d\d:?\d\d$/)?.[0]
    if (offset !== undefined && typeof offset !== 'string') continue
    const suffix = offset?.trim() ?? ''
    if (suffix && !/^(Z|[+-]\d\d:?\d\d)$/.test(suffix)) continue
    if (embedded && suffix && embedded.replace(':', '') !== suffix.replace(':', '')) continue
    try {
      const time = parseInstant(value + (embedded ? '' : suffix), timeZone)
      return { time, timeSource: field === 'ModifyDate' ? 'imageModified' : 'embedded' }
    } catch {
      // Invalid dates and ambiguous wall times are not evidence of a capture time.
    }
  }
  const useModified =
    Number.isFinite(modified) && modified > 0 && modified < Date.UTC(9999, 11, 31)
  const timestamp = Math.floor((useModified ? modified : selected) / 1000) * 1000
  return {
    time: { timestamp, timeZone, precision: 'second' },
    timeSource: useModified ? 'modified' : 'selected',
  }
}

async function readDates(bytes: ArrayBuffer): Promise<unknown> {
  try {
    const { default: exifr } = await import('exifr')
    return await exifr.parse(bytes, { reviveValues: false, pick: dateTags.flat(), gps: false })
  } catch {
    return undefined
  }
}

export async function inspectBattle(file: File, selected: number, zone: string) {
  const bytes = await file.arrayBuffer().catch((cause: unknown) => {
    throw new Error('无法读取截图，请确认图片已保存到本机，重新选择或手填。', { cause })
  })
  if (!globalThis.crypto?.subtle)
    throw new Error('当前页面无法核对截图来源，请从本机启动器或安全连接打开，也可手填。')
  const [metadata, hash] = await Promise.all([
    readDates(bytes),
    crypto.subtle.digest('SHA-256', bytes),
  ])
  const digest = Array.from(new Uint8Array(hash), (x) => x.toString(16).padStart(2, '0')).join(
    '',
  )
  const { time, timeSource } = photoTime(metadata, file.lastModified, selected, zone)
  const header = [
    'SHA-256 ' + digest,
    '截图 ' + photoName(file),
    '时间取自' + sourceLabels[timeSource] + ' ' + displayTime(time) + ' ' + zone,
  ].join('\n')
  return { time, timeSource, header, digest }
}
