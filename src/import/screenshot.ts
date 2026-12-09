import { parseInstant } from '../domain/historyTime'

export function screenshotTime(
  tags: Record<string, unknown>,
  modified: number,
  uploaded: number,
  zone: string,
) {
  for (const [key, offsetKey] of [
    ['DateTimeOriginal', 'OffsetTimeOriginal'],
    ['CreateDate', 'OffsetTimeDigitized'],
    ['ModifyDate', 'OffsetTime'],
  ]) {
    const value = tags[key]
    if (typeof value !== 'string') continue
    const wall = value.replace(/^(\d{4}):(\d\d):(\d\d)/, '$1-$2-$3')
    try {
      const instant = parseInstant(wall + (tags[offsetKey] ?? ''), zone)
      return {
        timestamp: instant.timestamp,
        source: key === 'ModifyDate' ? '图片修改时间' : '图片拍摄或创建时间',
      }
    } catch {
      /* Try the next available property. */
    }
  }
  const useModified =
    Number.isFinite(modified) && modified > 0 && modified <= 8640000000000000
  return {
    timestamp: Math.floor((useModified ? modified : uploaded) / 1000) * 1000,
    source: useModified ? '文件修改时间' : '上传时间',
  }
}

/** Only the labelled player-level line is eligible, never account IDs or stage numbers. */
export function screenshotLevel(raw: string) {
  const candidates = new Set<string>()
  for (const line of raw.normalize('NFKC').split(/\r?\n/)) {
    const match =
      /(?:等\s*级|\bLv\.?)\s*[:：]?\s*([1-9]\d*(?: +\d+)*)(?=\s|$)(?!.*\d)/i.exec(
        line.trim(),
      )
    if (match) candidates.add(match[1].replaceAll(' ', ''))
  }
  return candidates.size === 1 ? [...candidates][0] : ''
}

export function screenshotExpRate(raw: string) {
  for (const line of raw.normalize('NFKC').split(/\r?\n/)) {
    const match = /经验[:：]?(\d+(?:\.\d+)?[A-Z]{0,2})\/分钟/.exec(
      line.replaceAll(' ', ''),
    )
    if (match) return match[1]
  }
  return ''
}
