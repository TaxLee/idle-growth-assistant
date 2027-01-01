import type { Instant } from '../domain/model'
import { ZONE } from '../domain/time'
import { offlineStatus, prepareOcr, protect } from '../offline/client'
import { openEngine, waitFor } from './engine'
import { checkSelection, inspectBattle, photoName, type Kind, type TimeSource } from './photo'
import { parse, plan, prepare, type Result } from './regions'

export { acceptImages, checkSelection } from './photo'

type Readings = ReturnType<typeof parse>
export type Recognition = Readings & {
  digest?: string
  time?: Instant
  timeSource?: TimeSource
}

// The owning form discards this single entry on navigation or slot change.
// Never retain pixels, file metadata, user edits, or review confirmations.
export type RecognitionCache = {
  last?: { digest: string; zone: string; readings: Readings }
}
type Progress = (percent: number, status: string) => void
type Options = {
  zone?: string
  selectedAt?: number
  signal?: AbortSignal
  onProgress?: Progress
  cache?: RecognitionCache
}

async function encode(canvas: HTMLCanvasElement): Promise<ArrayBuffer> {
  try {
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (image) => (image ? resolve(image) : reject(new Error('无法读取截图区域，请手填。'))),
        'image/png',
      )
    })
    return await blob.arrayBuffer()
  } finally {
    canvas.width = canvas.height = 0
  }
}

async function decode(kind: Kind, file: File, signal: AbortSignal) {
  if (typeof createImageBitmap !== 'function')
    throw new Error('当前浏览器无法解码截图，请手填。')
  const pending = createImageBitmap(file)
  let source: ImageBitmap
  try {
    source = await waitFor(pending, signal, 30000)
  } catch (error) {
    // Decoding a large image can finish after the player has closed the form.
    void pending.then(
      (bitmap) => bitmap.close(),
      () => {},
    )
    signal.throwIfAborted()
    throw new Error('无法打开截图，请使用原始 PNG 或 JPEG 文件。', { cause: error })
  }
  try {
    return { source, regions: plan(kind, source.width, source.height) }
  } catch (error) {
    source.close()
    throw error
  }
}

async function scan(
  kind: Kind,
  files: readonly File[],
  signal: AbortSignal,
  progress: Progress,
) {
  progress(5, '准备本机识别资源')
  await waitFor(prepareOcr(), signal)
  signal.throwIfAborted()
  progress(10, '启动本机识别')
  const engine = await openEngine(offlineStatus().engine, signal)
  const results: Result[] = []
  const warnings: string[] = []
  try {
    frames: for (const [image, file] of files.entries()) {
      signal.throwIfAborted()
      const name = photoName(file)
      let frame: Awaited<ReturnType<typeof decode>>
      try {
        frame = await decode(kind, file, signal)
      } catch (error) {
        signal.throwIfAborted()
        if (files.length === 1) throw error
        warnings.push(name + ' 未能识别，请重选竖屏截图或手填。')
        continue
      }
      const { source, regions } = frame
      try {
        for (const [index, region] of regions.entries()) {
          signal.throwIfAborted()
          const fraction = (image + index / regions.length) / files.length
          progress(
            Math.round(20 + 78 * fraction),
            '正在识别第 ' + (image + 1) + ' 张的' + region.label,
          )
          try {
            const bytes = await waitFor(encode(prepare(source, region)), signal, 30000)
            const reading = await engine.read(bytes, region)
            signal.throwIfAborted()
            results.push({ image, name, region, ...reading })
          } catch (error) {
            signal.throwIfAborted()
            if (!results.length) throw error
            warnings.push(
              '识别在' + region.label + '处中断，已保留前面读到的内容，请核对并手填缺项。',
            )
            break frames
          }
        }
      } finally {
        source.close()
      }
    }
  } finally {
    engine.close()
  }
  if (!results.length) throw new Error('未能读取这些截图，请重新选择或手填。')
  const readings: Readings = parse(kind, results)
  return {
    readings: { ...readings, warnings: [...warnings, ...readings.warnings] },
    complete: !warnings.length,
  }
}

export async function recognize(
  kind: Kind,
  files: readonly File[],
  options: Options = {},
): Promise<Recognition> {
  const {
    signal = new AbortController().signal,
    zone = ZONE,
    selectedAt = Date.now(),
    cache,
  } = options
  const chosen = [...files]
  signal.throwIfAborted()
  checkSelection(kind, chosen)
  const release = protect('截图识别')
  const progress: Progress = (value, status) => {
    signal.throwIfAborted()
    options.onProgress?.(value, status)
    signal.throwIfAborted()
  }
  try {
    progress(0, '读取截图')
    const stamp =
      kind === 'battle'
        ? await waitFor(inspectBattle(chosen[0], selectedAt, zone), signal)
        : undefined
    signal.throwIfAborted()
    const cached = cache?.last
    const hit = stamp && cached && cached.digest === stamp.digest && cached.zone === zone
    const { readings, complete } = hit
      ? { readings: structuredClone(cached.readings), complete: true }
      : await scan(kind, chosen, signal, progress)
    progress(100, '识别完成，请核对')
    if (!stamp) return readings
    const { time, timeSource, digest, header } = stamp
    if (!hit && cache && complete && readings.level) {
      cache.last = { digest, zone, readings: structuredClone(readings) }
    }
    return { ...readings, time, timeSource, digest, text: header + '\n' + readings.text }
  } finally {
    release()
  }
}
