import type { Instant, Observation, Source } from './model'
import { parseLevel } from './power'
import { formatHistoryTime, HOUR, parseDay, parseInstant, validZone, ZONE } from './time'

interface Location {
  line: number
  raw: string
}
type Issue = Location & { reason: string }
export interface TextPreview {
  source: Source
  rows: Observation[]
  issues: Issue[]
  duplicates: number
  duplicateLines: number[]
}

type Candidate = Location & { when: string; level: string; note?: string }
type Reading = { sourceLine: number; time: Instant; level: string; note?: string }

function checkZone(zone: string) {
  if (!validZone(zone)) throw new Error('历史时区无效，请检查时区名称。')
}

// Replay each older parser as a unit. "true" denotes the original ASCII-only
// parser, including for existing callers of parseSourceReadings(source, true).
export const previousTxtRules = ['beforeShortDates', true] as const
type PreviousRules = (typeof previousTxtRules)[number]
export type TxtDateRules = false | PreviousRules

function resemblesDate(text: string, legacy: TxtDateRules) {
  if (legacy === true) return /^\d{4}[./-]/.test(text)
  const prior = /^[\d０-９]{4}\s*(?:[./。．／－-]|年\s*[\d０-９]{1,2}\s*月)/.test(text)
  if (prior || legacy) return prior
  // Treat a heading without a year or separators as a boundary. Only the
  // original spelling goes to parseDay, so no ambiguous date is inferred.
  const heading = text.normalize('NFKC')
  return (
    /^(?:\d{1,2}|[一二三四五六七八九十]{1,2})\s*月/.test(heading) ||
    /^\d{1,2}(?:\s*[./。·-]\s*\d|\s+\d{1,2}(?:日|$))/.test(heading) ||
    /^\d{4}(?:\s*[年·]|\s+\d{1,2}\s+\d{1,2}|\d{2,4})/.test(heading)
  )
}

function* txtRecords(
  text: string,
  zone: string,
  legacy: TxtDateRules,
  issues: Issue[],
): Generator<Candidate> {
  let date: string | undefined
  let first = true
  for (const [index, raw] of text.split(/\r\n?|\n/).entries()) {
    const line = index + 1
    const value = raw.trim()
    if (!value) continue
    const title = first && /^[\p{Script=Han}·《》\s]*记录[\p{Script=Han}\s]*$/u.test(value)
    first = false
    if (title) continue

    if (resemblesDate(value, legacy)) {
      try {
        date = parseDay(value.replaceAll('.', '-'), zone).date
      } catch {
        date = undefined
        issues.push({ line, raw, reason: '日期无效，请先补上 YYYY.MM.DD 格式的日期行。' })
      }
      continue
    }
    if (!date) {
      issues.push({ line, raw, reason: '缺少有效日期行。' })
      continue
    }
    const separator = value.search(/\s/)
    if (separator < 0) {
      issues.push({ line, raw, reason: '请用空格隔开时间和等级。' })
      continue
    }
    yield {
      line,
      raw,
      when: date + 'T' + value.slice(0, separator),
      level: value.slice(separator + 1),
    }
  }
}

type CsvRecord = Location & { cells: string[]; reason?: string }

// Keep source offsets instead of splitting on newlines. A quoted cell can
// contain any combination of CR, LF, CRLF and doubled quotes.
function* scanCsv(text: string): Generator<CsvRecord> {
  let line = 1
  let startLine = 1
  let start = 0
  let field = 0
  let cells: string[] = []
  let reason: string | undefined
  let quoted = false
  for (let i = 0; i <= text.length; i++) {
    const c = text[i]
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        i++
      } else if (quoted) {
        quoted = false
        if (i + 1 < text.length && !/[,\r\n]/.test(text[i + 1]))
          reason = 'CSV 引号后应当是分隔符或换行。'
      } else if (field === i) {
        quoted = true
      } else {
        reason = 'CSV 引号位置无效。'
      }
      continue
    }
    const newline = c === '\r' || c === '\n'
    if (newline) line++
    if (i === text.length && quoted) reason = 'CSV 引号未闭合。'
    if (i === text.length || (!quoted && (c === ',' || newline))) {
      const cell = text.slice(field, i)
      cells.push(cell.startsWith('"') ? cell.slice(1, -1).replaceAll('""', '"') : cell)
      if (c === ',') {
        field = i + 1
        continue
      }
      const raw = text.slice(start, i)
      if (raw.trim()) yield { line: startLine, raw, cells, reason }
      cells = []
      reason = undefined
      startLine = line
    }
    if (newline) {
      if (c === '\r' && text[i + 1] === '\n') i++
      if (!quoted) field = start = i + 1
    }
  }
}

function csvColumns(cells: string[]) {
  const names = cells.map((s) => s.trim())
  const expected = names.includes('date') ? ['date', 'time', 'level'] : ['observedAt', 'level']
  if (names.includes('note')) expected.push('note')
  const header = names.map((s) => (s === 'timestamp' ? 'observedAt' : s))
  if (header.length !== expected.length || !expected.every((name) => header.includes(name)))
    return
  return {
    count: header.length,
    date: header.indexOf('date'),
    time: header.indexOf('time'),
    at: header.indexOf('observedAt'),
    level: header.indexOf('level'),
    note: header.indexOf('note'),
  }
}

function* csvRecords(text: string, issues: Issue[]): Generator<Candidate> {
  let columns: ReturnType<typeof csvColumns>
  for (const { line, raw, cells, reason } of scanCsv(text)) {
    if (!columns) {
      columns = csvColumns(cells)
      if (!columns || reason) {
        issues.push({
          line,
          raw,
          reason: 'CSV 表头无效，请使用 date,time,level,note 或 observedAt,level,note。',
        })
        return
      }
      continue
    }
    if (reason || cells.length !== columns.count) {
      issues.push({ line, raw, reason: reason ?? 'CSV 字段数量与表头不一致。' })
      continue
    }
    const when =
      columns.at >= 0
        ? cells[columns.at].trim()
        : cells[columns.date].trim() + 'T' + cells[columns.time].trim()
    yield { line, raw, when, level: cells[columns.level], note: cells[columns.note] }
  }
}

function read(candidate: Candidate, zone: string): Reading {
  const { line, when, level, note } = candidate
  // Preserve the file grammar used for legacy row IDs. Accepting additional
  // manual-input forms here could change an entire same-time group's digest.
  if (!/^\d{4}[.-]\d{2}[.-]\d{2}[T ]\d{2}:\d{2}(:\d{2})?(Z|[+-]\d{2}:\d{2})?$/.test(when))
    throw new Error('时间无效，请填写日期、时分与可选的秒。')
  const time = parseInstant(when.replaceAll('.', '-'), zone)
  if (/[０-９，]/.test(level)) throw new Error('等级请使用半角数字和英文千分位逗号。')
  return {
    sourceLine: line,
    time,
    level: parseLevel(level).toString(),
    ...(note ? { note } : {}),
  }
}

async function digest(values: unknown[]): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(values))
  if (!globalThis.crypto?.subtle)
    throw new Error('当前环境无法核对来源，请从安全地址打开助手。')
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function observations(groups: Map<number, Reading[]>, source: Source) {
  const rows: Observation[] = []
  const ordered = [...groups].sort(([a], [b]) => a - b)
  // Bound the number of simultaneous Web Crypto requests, even on long archives.
  const batch = 128
  for (let i = 0; i < ordered.length; i += batch) {
    const entries = ordered.slice(i, i + batch)
    const jobs = entries.map(([, group]) =>
      digest(group.map((r) => [r.time.precision, r.time.timeZone, r.level, r.note ?? ''])),
    )
    const hashes = await Promise.all(jobs)
    entries.forEach(([at, group], j) => {
      group.forEach((row, position) => {
        rows.push({
          ...row,
          id: ['import', at, hashes[j], position].join(':'),
          sequence: 2 * (position + 1),
          source: source.format === 'csv' ? 'csv_import' : 'txt_import',
          sourceFileId: source.id,
        })
      })
    })
  }
  return rows
}

function collectReadings(
  { rawText, format, timeZone }: Pick<Source, 'rawText' | 'format' | 'timeZone'>,
  legacy: TxtDateRules,
) {
  checkZone(timeZone)
  if (legacy && format !== 'txt') throw new Error('旧日期规则仅适用于 TXT 来源。')
  const text = rawText.replace(/^\uFEFF/, '')
  const issues: Issue[] = []
  const groups = new Map<number, Reading[]>()
  const duplicateLines: number[] = []
  const candidates =
    format === 'txt' ? txtRecords(text, timeZone, legacy, issues) : csvRecords(text, issues)
  for (const candidate of candidates) {
    let row: Reading
    try {
      row = read(candidate, timeZone)
    } catch (error) {
      issues.push({
        line: candidate.line,
        raw: candidate.raw,
        reason: error instanceof Error ? error.message : '无法读取等级记录。',
      })
      continue
    }
    const group = groups.get(row.time.timestamp)
    if (!group) {
      groups.set(row.time.timestamp, [row])
      continue
    }
    const previous = group[group.length - 1]
    if (
      previous.level === row.level &&
      previous.note === row.note &&
      previous.time.precision === row.time.precision
    ) {
      duplicateLines.push(row.sourceLine)
    } else {
      group.push(row)
    }
  }
  return { groups, issues, duplicateLines }
}

type SourceReading = Pick<Observation, 'time' | 'level' | 'note'>

/** Physical lines for synchronous checks. File and group digests require parseText. */
export function parseSourceReadings(
  source: Source,
  legacy: TxtDateRules = false,
): ReadonlyMap<number, SourceReading> {
  const { groups } = collectReadings(source, legacy)
  const byLine = new Map<number, SourceReading>()
  for (const group of groups.values()) {
    for (const { sourceLine, ...reading } of group) byLine.set(sourceLine, reading)
  }
  return byLine
}

async function parse(
  rawText: string,
  format: Source['format'],
  timeZone: string,
  fileName: string | undefined,
  legacy: TxtDateRules,
): Promise<TextPreview> {
  const { groups, issues, duplicateLines } = collectReadings(
    { rawText, format, timeZone },
    legacy,
  )
  const id = await digest([format, timeZone, rawText])
  const source: Source = { id, format, timeZone, rawText, ...(fileName ? { fileName } : {}) }
  return {
    source,
    rows: await observations(groups, source),
    issues,
    duplicates: duplicateLines.length,
    duplicateLines,
  }
}

/** The file can be incomplete even when the combined history is continuous. */
export function sourceSummary({ rows, duplicateLines }: TextPreview) {
  let resets = 0,
    overlaps = 0
  const hints = duplicateLines.map(
    (line) => '第 ' + line + ' 行 · 读数重复，已保留同刻首条和原文。',
  )
  for (const [index, row] of rows.entries()) {
    if (row.level === '1') resets++
    const prior = rows[index - 1]
    if (!prior) {
      if (row.level !== '1')
        hints.push('第 ' + row.sourceLine + ' 行 · 本文件首笔没有转生时间，无法确定本轮起点。')
      continue
    }
    const elapsed = row.time.timestamp - prior.time.timestamp
    if (elapsed === 0) {
      if (rows[index - 2]?.time.timestamp !== row.time.timestamp) overlaps++
      hints.push(
        '第 ' + row.sourceLine + ' 行 · 与第 ' + prior.sourceLine + ' 行同时，按原文顺序保留。',
      )
    } else if (elapsed > 72 * HOUR) {
      hints.push(
        '第 ' +
          row.sourceLine +
          ' 行 · 与第 ' +
          prior.sourceLine +
          ' 行相隔超过 72 小时，中间情况未知。',
      )
    }
  }
  return { resets, overlaps, hints }
}

export function parseText(
  rawText: string,
  format: Source['format'],
  timeZone = ZONE,
  fileName?: string,
): Promise<TextPreview> {
  return parse(rawText, format, timeZone, fileName, false)
}

/** Backup verification only. Never offer the former date assignments for a fresh import. */
export function replayLegacyTxtSource(
  source: Source,
  legacy: PreviousRules = true,
): Promise<TextPreview> {
  return parse(source.rawText, source.format, source.timeZone, source.fileName, legacy)
}

function csvNote(note = '', alwaysQuote = false) {
  const value = /^[=+\-@\t\r]/.test(note) ? "'" + note : note
  return alwaysQuote || /[",\r\n]/.test(value) ? '"' + value.replaceAll('"', '""') + '"' : value
}

export function toCsv(rows: readonly Observation[], zone = ZONE): string {
  checkZone(zone)
  const lines = ['date,time,level,note']
  for (const row of rows) {
    const [date, time] = formatHistoryTime(row.time, zone).split('T')
    lines.push([date, time, row.level, csvNote(row.note)].join(','))
  }
  return lines.join('\r\n') + '\r\n'
}

export function toTxt(
  rows: readonly Observation[],
  zone = ZONE,
  layout: 'template' | 'filtered' = 'template',
): string {
  checkZone(zone)
  const lines: string[] = []
  let previous: string | undefined
  for (const row of rows) {
    const [date, time] = formatHistoryTime(row.time, zone).split('T')
    if (date !== previous) {
      if (previous && layout === 'template') lines.push('')
      lines.push(date.replaceAll('-', '.'))
      previous = date
    }
    lines.push(time + ' ' + row.level)
  }
  if (lines.length && layout === 'template') lines.push('')
  return lines.join('\n')
}

export function toUtcCsv(rows: readonly Observation[]): string {
  const lines = ['observedAt,level,note']
  for (const row of rows) {
    lines.push(
      [formatHistoryTime(row.time, 'UTC') + 'Z', row.level, csvNote(row.note, true)].join(','),
    )
  }
  return lines.join('\r\n')
}
