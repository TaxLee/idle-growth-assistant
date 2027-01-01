import type { Fact, Journal, Observation, Source } from '../model'
import { rememberDigest, sameValue as equal } from '../archiveIdentity'
import { compareOrder } from '../timeline'
import { validateFact, validateSource } from '../validate'
import { sameReading, layout } from './order'

export type Import = {
  type: 'import'
  source: Source
  rows: Observation[]
  matches?: Record<string, string | null>
  allowRisk?: boolean
}

interface ImportTarget {
  data: Journal
  rows: ReadonlyMap<string, Fact>
  result: { skipped: number; skippedDeleted?: number; sourceChanged?: boolean }
  candidate(row: Observation, peers: Fact[]): void
  save(row: Fact): void
}

export function stageImport(draft: ImportTarget, { rows, source, matches = {} }: Import) {
  validateSource(source)
  if (!rows.length || source.matches !== undefined)
    throw Error('没有可导入的原始记录，请重新预览。')
  const previous = draft.data.sources.find((s) => s.id === source.id)
  if (
    previous &&
    (previous.rawText !== source.rawText ||
      previous.timeZone !== source.timeZone ||
      previous.format !== source.format)
  )
    throw Error('来源编号与本档原文冲突。')
  const linked = new Map<string, string>()
  const digests = new Map<number, string>()
  const occupied = new Map<string, boolean>()
  const byTime = new Map<number, Fact[]>()
  for (const row of draft.rows.values()) {
    occupied.set(row.id, 'level' in row && !!row.sourceFileId)
    if (row.time.precision !== 'date') {
      const at = row.time.timestamp
      const group = byTime.get(at)
      if (group) group.push(row)
      else byTime.set(at, [row])
    }
  }
  for (const row of draft.data.deletions)
    occupied.set(row.id, row.kind === 'observation' && !!row.sourceFileId)
  for (const [id, imported] of occupied) if (imported) rememberDigest(digests, id)
  for (const file of draft.data.sources) {
    for (const m of file.matches ?? []) {
      linked.set(m.observationId, m.recordId)
      rememberDigest(digests, m.observationId)
    }
  }
  const ids = new Map<string, Observation>()
  const lines = new Set<number>()
  const lineCount = source.rawText.split(/\r\n?|\n/).length
  const claimed = new Set<string>()
  const buckets = new Map<number, Observation[]>()
  let last = -Infinity
  // parseText runs again before the write transaction. Recheck the exact row
  // order, line references and occupied identities against this snapshot.
  for (const row of rows) {
    validateFact(row)
    const {
      id,
      sourceLine: line,
      time: { timestamp: at },
    } = row
    const group = buckets.get(at) ?? []
    const identity = rememberDigest(digests, id)
    if (
      !identity ||
      identity.at !== at ||
      identity.index !== group.length ||
      at < last ||
      ids.has(id) ||
      row.source !== source.format + '_import' ||
      row.sourceFileId !== source.id ||
      row.sequence !== (group.length + 1) * 2 ||
      line === undefined ||
      line > lineCount ||
      lines.has(line) ||
      row.time.timeZone !== source.timeZone ||
      row.firstKnownAt !== undefined ||
      row.revisions ||
      row.editedAt !== undefined
    )
      throw Error('导入行与来源或行序不符，请重新预览。')
    if (occupied.get(id) === false) throw Error('导入编号和本档记录冲突。')
    const existing = linked.get(id)
    if (existing) claimed.add(existing)
    group.push(row)
    buckets.set(at, group)
    ids.set(id, row)
    lines.add(line)
    last = at
  }
  const newlyLinked = new Set<string>()
  for (const [id, target] of Object.entries(matches)) {
    const row = ids.get(id)
    if (row && (target === linked.get(id) || (target === null && occupied.has(id)))) continue
    if (!row || occupied.has(id) || linked.has(id))
      throw Error('原文与对应关系已改变，请重新预览。')
    if (target === null) continue
    const peer = draft.rows.get(target)
    if (!peer || peer.sourceFileId || !sameReading(row, peer) || claimed.has(target))
      throw Error('对应记录不存在、已改变或已被本文件的另一行占用。')
    claimed.add(target)
    linked.set(id, target)
    newlyLinked.add(id)
  }
  const resolved: NonNullable<Source['matches']> = []
  for (const [at, group] of buckets) {
    const peers = byTime.get(at)?.sort(compareOrder) ?? []
    const additions = new Set<string>()
    for (const row of group) {
      const target = linked.get(row.id)
      if (target)
        resolved.push({ observationId: row.id, recordId: target, line: row.sourceLine! })
      if (target || occupied.has(row.id)) {
        draft.result.skipped++
        if (!draft.rows.has(target ?? row.id))
          draft.result.skippedDeleted = (draft.result.skippedDeleted ?? 0) + 1
        continue
      }
      if (!Object.hasOwn(matches, row.id)) {
        const candidates = peers.filter((p) => !p.sourceFileId && sameReading(row, p))
        if (candidates.length)
          draft.candidate(
            row,
            candidates.filter((p) => !claimed.has(p.id)),
          )
      }
      additions.add(row.id)
    }
    if (!additions.size && !group.some((row) => newlyLinked.has(row.id))) continue
    if (!peers.length) {
      for (const row of group) if (additions.has(row.id)) draft.save(row)
      continue
    }
    const existing = peers
    const rank = new Map(existing.map((p, i) => [p.id, i]))
    const arranged: Fact[] = []
    const waiting: Observation[] = []
    let start = 0
    for (const row of group) {
      if (additions.has(row.id)) waiting.push(row)
      else {
        const anchor = rank.get(linked.get(row.id) ?? row.id)
        // An edited-away or deleted match still owns its original line.
        if (anchor === undefined) continue
        if (anchor < start) throw Error('同一时刻的对应记录行序冲突，请核对原文。')
        while (start < anchor) arranged.push(existing[start++])
        for (const item of waiting) arranged.push(item)
        waiting.length = 0
        arranged.push(existing[start++])
      }
    }
    while (start < existing.length) arranged.push(existing[start++])
    for (const item of waiting) arranged.push(item)
    for (const row of layout(arranged, additions)) draft.save(row)
  }
  if (!previous) {
    draft.data.sources.push(resolved.length ? { ...source, matches: resolved } : source)
    draft.result.sourceChanged = true
  } else if (!equal(previous.matches ?? [], resolved)) {
    const updated = new Map(resolved.map((link) => [link.observationId, link]))
    if (previous.matches?.some((link) => !equal(updated.get(link.observationId), link)))
      throw Error('已有的原文对应关系与本次预览冲突。')
    draft.data.sources[draft.data.sources.indexOf(previous)] = {
      ...previous,
      matches: resolved,
    }
    draft.result.sourceChanged = true
  }
}
