import { validationFile } from '../../domain/validation/summary'
import type { ValidationReport } from '../../domain/validation/types'

type Format = 'csv' | 'json'

function* rows<T>(items: T[], count: number) {
  for (let i = 0; i < items.length; i += count) {
    const batch = JSON.stringify(items.slice(i, i + count))
    yield (i ? ',' : '') + batch.slice(1, -1)
  }
}

// The report is already filtered and stripped of source data. Split every
// unbounded collection, including the cumulative learning history per origin.
function* json(report: ValidationReport) {
  const { origins, summary, ...header } = report
  yield JSON.stringify(header).slice(0, -1) + ',"origins":['
  for (const [i, { learning, ...origin }] of origins.entries()) {
    yield (i ? ',' : '') + JSON.stringify(origin).slice(0, -1) + ',"learning":['
    yield* rows(learning, 256)
    yield ']}'
  }
  const { byRound, ...totals } = summary
  yield '],"summary":' + JSON.stringify(totals).slice(0, -1) + ',"byRound":['
  yield* rows(byRound, 8)
  yield ']}}'
}

function* csv(report: ValidationReport) {
  // Reuse the canonical quoting and formula protection. Keep the BOM and
  // column names only once, including for an empty report.
  const origins = report.origins
  for (let i = 0; i === 0 || i < origins.length; i += 8) {
    const batch = validationFile({ ...report, origins: origins.slice(i, i + 8) }, 'csv')
    yield i === 0 ? batch : batch.slice(batch.indexOf('\r\n') + 2)
  }
}

export async function reportBlob(
  report: ValidationReport,
  format: Format,
  signal: AbortSignal,
) {
  const type = format === 'csv' ? 'text/csv;charset=utf-8' : 'application/json;charset=utf-8'
  const parts: Blob[] = []
  const source = format === 'csv' ? csv(report) : json(report)
  let done = false
  while (!done) {
    // Yield a browser task, not just a microtask, so cancellation and input
    // can run. Bound each turn by both elapsed time and characters encoded.
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    signal.throwIfAborted()
    const deadline = performance.now() + 8
    let length = 0
    const batch: string[] = []
    do {
      const item = source.next()
      if (item.done) {
        done = true
        break
      }
      batch.push(item.value)
      length += item.value.length
    } while (length < 512 * 1024 && performance.now() < deadline)
    if (batch.length) parts.push(new Blob(batch))
  }
  return new Blob(parts, { type })
}
