import {
  compareTimed,
  defaultTimeZone,
  knownRealmChange,
} from '../domain/history'
import type { HistoryEvent, Observation, SourceFile } from '../domain/history'
import {
  normalizeDate,
  parseInstant,
  validateTimeZone,
} from '../domain/historyTime'
import { parseLevel } from '../domain/power'
import { segmentCycles } from '../domain/cycles'
import { csvRows } from './csv'

export interface ImportOptions {
  format: 'txt' | 'csv'
  timeZone?: string
  fileName?: string
  includeKnownRealmChange?: boolean
}

export interface ImportIssue {
  severity: 'error' | 'warning'
  code:
    | 'invalid_row'
    | 'duplicate'
    | 'same_time'
    | 'long_gap'
    | 'unknown_start'
    | 'decline'
    | 'uncertain_environment'
  lineNumber: number
  rawText: string
  reason: string
}

export interface ImportPreview {
  source: SourceFile
  observations: Observation[]
  events: HistoryEvent[]
  issues: ImportIssue[]
  cycles: ReturnType<typeof segmentCycles>
}

async function digestOf(value: unknown) {
  const bytes = new TextEncoder().encode(JSON.stringify(value))
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(digest, (n) => n.toString(16).padStart(2, '0')).join('')
}

export function sourceId(
  rawText: string,
  format: SourceFile['format'],
  timeZone: string,
) {
  return digestOf([format, timeZone, rawText])
}

/** The complete ordered group identifies a minute even when a newer edition shifts every source line. */
async function identifyObservations(observations: Observation[]) {
  const groups = new Map<number, Observation[]>()
  for (const observation of observations) {
    const timestamp = observation.time.timestamp
    const group = groups.get(timestamp)
    if (group) group.push(observation)
    else groups.set(timestamp, [observation])
  }
  await Promise.all(
    Array.from(groups, async ([timestamp, group]) => {
      const fingerprint = await digestOf(
        group.map((o) => [
          o.time.precision,
          o.time.timeZone,
          o.level,
          o.note ?? '',
        ]),
      )
      group.forEach((o, index) => {
        o.id = 'import:' + timestamp + ':' + fingerprint + ':' + index
        // Source-relative order survives prepended days; odd slots can hold explicit events.
        o.sequence = 2 * (index + 1)
      })
    }),
  )
}

interface InputRow {
  lineNumber: number
  rawText: string
  observedAt?: string
  level?: string
  note?: string
  error?: string
}

function* txtInput(text: string): Generator<InputRow> {
  let date: string | undefined
  let started = false
  for (const [index, rawText] of text.split(/\r\n?|\n/).entries()) {
    const trimmed = rawText.trim()
    if (!trimmed) continue
    const row = { lineNumber: index + 1, rawText }
    if (
      !started &&
      /^[\p{Script=Han}·《》\s]*记录[\p{Script=Han}\s]*$/u.test(trimmed)
    ) {
      started = true
      continue
    }
    started = true
    if (/^\d{4}[.\-/]/.test(trimmed)) {
      date = undefined
      try {
        date = normalizeDate(trimmed)
      } catch {
        yield { ...row, error: '日期无效。此后的观测需要新的有效日期行。' }
      }
      continue
    }
    const match = /^(\S+)\s+(.+)$/.exec(trimmed)
    if (!date || !match) {
      yield { ...row, error: date ? '请输入时分和等级。' : '缺少有效日期行。' }
      continue
    }
    yield { ...row, observedAt: date + ' ' + match[1], level: match[2] }
  }
}

function* csvInput(text: string): Generator<InputRow> {
  let header: string[] | undefined
  for (const row of csvRows(text)) {
    if (!row.rawText.trim()) continue
    if (!header) {
      header = row.cells.map((c) => c.trim())
      const timeColumns = header.filter(
        (c) => c === 'observedAt' || c === 'timestamp',
      )
      const splitDate = header.includes('date') && header.includes('time')
      const validDate =
        (timeColumns.length === 1 &&
          !header.includes('date') &&
          !header.includes('time')) ||
        (timeColumns.length === 0 && splitDate)
      const allowed = [
        'observedAt',
        'timestamp',
        'date',
        'time',
        'level',
        'note',
      ]
      if (
        row.error ||
        !validDate ||
        !header.includes('level') ||
        new Set(header).size !== header.length ||
        !header.every((c) => allowed.includes(c))
      ) {
        yield {
          ...row,
          error:
            'CSV 表头无效。请使用 observedAt,level,note 或 date,time,level,note。',
        }
        return
      }
      continue
    }
    if (row.error || row.cells.length !== header.length) {
      yield { ...row, error: row.error ?? 'CSV 字段数量与表头不一致。' }
      continue
    }
    const fields = Object.fromEntries(
      header.map((key, i) => [key, row.cells[i]]),
    )
    yield {
      ...row,
      observedAt: (
        fields.observedAt ??
        fields.timestamp ??
        fields.date.trim() + ' ' + fields.time.trim()
      ).trim(),
      level: fields.level,
      note: fields.note,
    }
  }
}

export async function previewImport(
  rawText: string,
  options: ImportOptions,
): Promise<ImportPreview> {
  const timeZone = options.timeZone ?? defaultTimeZone
  validateTimeZone(timeZone)
  const { format } = options
  const id = await sourceId(rawText, format, timeZone)
  const source: SourceFile = {
    id,
    rawText,
    format,
    timeZone,
    ...(options.fileName && { fileName: options.fileName }),
  }
  const text = rawText.replace(/^\uFEFF/, '')
  const observations: Observation[] = []
  const issues: ImportIssue[] = []
  const rows = new Map<number, string>()
  const previousAtTime = new Map<number, string>()
  for (const row of format === 'csv' ? csvInput(text) : txtInput(text)) {
    const { lineNumber, rawText } = row
    try {
      if (row.error) throw new Error(row.error)
      const time = parseInstant(row.observedAt!, timeZone)
      const level = parseLevel(row.level!).toString()
      const key = JSON.stringify([
        time.timestamp,
        time.precision,
        level,
        row.note || '',
      ])
      if (previousAtTime.get(time.timestamp) === key) {
        issues.push({
          severity: 'warning',
          code: 'duplicate',
          lineNumber,
          rawText,
          reason: '同一来源在该时刻连续出现完全相同的观测，已保留首条和原文。',
        })
        continue
      }
      previousAtTime.set(time.timestamp, key)
      rows.set(lineNumber, rawText)
      observations.push({
        id: id + ':' + lineNumber,
        level,
        time,
        sequence: lineNumber,
        source: format === 'csv' ? 'csv_import' : 'txt_import',
        sourceFileId: id,
        sourceLine: lineNumber,
        ...(row.note && { note: row.note }),
      })
    } catch (e) {
      issues.push({
        severity: 'error',
        code: 'invalid_row',
        lineNumber,
        rawText,
        reason: e instanceof Error ? e.message : '无法解析记录。',
      })
    }
  }
  await identifyObservations(observations)
  observations.sort(compareTimed)
  const events = options.includeKnownRealmChange ? [knownRealmChange()] : []
  const cycles = segmentCycles(observations, events)
  function warn(obs: Observation, code: ImportIssue['code'], reason: string) {
    issues.push({
      severity: 'warning',
      code,
      reason,
      lineNumber: obs.sourceLine!,
      rawText: rows.get(obs.sourceLine!)!,
    })
  }
  if (observations.length && observations[0].level !== '1')
    warn(
      observations[0],
      'unknown_start',
      '第一条等级记录没有转生时间，本轮时长从这条记录算起。',
    )
  for (let i = 1; i < observations.length; i++) {
    const before = observations[i - 1],
      after = observations[i]
    const dt = after.time.timestamp - before.time.timestamp
    if (dt === 0)
      warn(after, 'same_time', '同一时刻有多条记录，已按原文顺序排列。')
    if (dt > 72 * 3600000)
      warn(after, 'long_gap', '两次观测相隔超过 72 小时，中间情况未知。')
    if (BigInt(after.level) < BigInt(before.level) && after.level !== '1')
      warn(after, 'decline', '等级下降，需核实记录或补充转生事件。')
  }
  for (const segment of cycles.segments) {
    if (segment.uncertain)
      for (const obs of segment.observations)
        warn(
          obs,
          'uncertain_environment',
          '这一天换过秘境或其他条件，具体时间待确认。',
        )
  }
  return { source, observations, events, issues, cycles }
}
