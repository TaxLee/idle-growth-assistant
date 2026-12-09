interface CsvRow {
  lineNumber: number
  rawText: string
  cells: string[]
  error?: string
}

/** Preserve physical line numbers and raw records even for quoted multi-line notes. */
export function* csvRows(raw: string): Generator<CsvRow> {
  let line = 1
  let startLine = 1
  let start = 0
  let cells: string[] = []
  let cell = ''
  let quoted = false
  let closed = false
  let error: string | undefined
  for (let i = 0; i <= raw.length; i++) {
    const ch = raw[i]
    const newline = ch === '\r' || ch === '\n'
    if (ch === undefined || (newline && !quoted)) {
      if (quoted) error = 'CSV 引号未闭合。'
      yield {
        lineNumber: startLine,
        rawText: raw.slice(start, i),
        cells: [...cells, cell],
        error,
      }
      if (ch === '\r' && raw[i + 1] === '\n') i++
      startLine = ++line
      start = i + 1
      cells = []
      cell = ''
      closed = false
      error = undefined
    } else if (quoted) {
      if (ch === '"') {
        if (raw[i + 1] === '"') {
          cell += '"'
          i++
        } else {
          quoted = false
          closed = true
        }
      } else {
        if (ch === '\n' || (ch === '\r' && raw[i + 1] !== '\n')) line++
        cell += ch
      }
    } else if (ch === ',') {
      cells.push(cell)
      cell = ''
      closed = false
    } else if (ch === '"' && cell === '' && !closed) {
      quoted = true
    } else {
      if (closed || ch === '"') error = 'CSV 引号位置无效。'
      cell += ch
    }
  }
}
