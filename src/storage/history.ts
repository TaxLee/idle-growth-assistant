import { segmentCycles } from '../domain/cycles'
import { withAttributeOcr } from '../domain/calculatorMeasurement'
import {
  compareTimed,
  type BalancePhase,
  type BalanceObservation,
  reviseRecord,
  defaultTimeZone,
  type Observation,
  type HistoryEvent,
  type HistoryRecord,
  type Settings,
} from '../domain/history'
import { previewImport, type ImportPreview } from '../import/records'
import { db, type HistoryDatabase, type LocalState } from './db'
import { detectOverlap, matchedOrigins } from './overlap'
import { positionRecord, type RecordPosition } from '../domain/recordOrder'
import {
  validateEvent,
  validateBalance,
  validateObservation,
  validateSettings,
} from './validation'

import { balancePhases, ledgerReferences } from '../domain/rebirthLedger'
import { currentRebirth, timelineAt } from '../domain/timeline'
import { jsonEqual } from './jsonEqual'
import { entryKeys } from './workspace'

export function initialState(): LocalState {
  return { id: 'state', settings: { timeZone: defaultTimeZone }, revision: 0 }
}

export async function readHistory(database = db) {
  return database.transaction('r', database.tables, async () => {
    const [
      observations,
      events,
      sources,
      metadata,
      deletions,
      balances,
      planTrials,
    ] = await Promise.all([
      database.observations.toArray(),
      database.events.toArray(),
      database.sources.toArray(),
      database.metadata.get('state'),
      database.deletions.toArray(),
      database.balances.toArray(),
      database.planTrials.toArray(),
    ])
    const { revision, settings } = metadata ?? initialState()
    return {
      ...(planTrials.length && { planTrials }),
      observations: observations.sort(compareTimed),
      events,
      sources,
      settings,
      revision,
      ...(metadata?.lastBackupGeneratedAt !== undefined && {
        lastBackupGeneratedAt: metadata.lastBackupGeneratedAt,
      }),
      ...(metadata?.aliases?.length && { aliases: metadata.aliases }),
      deletions,
      balances,
    }
  })
}

export async function advanceRevision(
  database: HistoryDatabase,
  settings?: Settings,
) {
  const state = (await database.metadata.get('state')) ?? initialState()
  await database.metadata.put({
    ...state,
    revision: state.revision + 1,
    settings: settings ?? state.settings,
  })
}

export function planImport(
  parsed: ImportPreview,
  current: Awaited<ReturnType<typeof readHistory>>,
) {
  const source = parsed.source
  const removed = new Map(current.deletions.map((d) => [d.id, d]))
  detectOverlap(
    [
      ...current.observations,
      ...matchedOrigins(current.sources),
      ...current.deletions.filter((d) => d.kind === 'observation'),
    ],
    parsed.observations,
  )
  const existingObservations = new Map(
    current.observations.map((o) => [o.id, o]),
  )
  const existingEvents = new Map(current.events.map((e) => [e.id, e]))
  const existingSources = new Set(current.sources.map((s) => s.id))
  const reserved = new Set(
    [
      ...current.balances,
      ...(current.aliases ?? []),
      ...(current.planTrials ?? []),
    ].map((r) => r.id),
  )
  if (
    [source, ...parsed.observations, ...parsed.events].some((r) =>
      reserved.has(r.id),
    )
  )
    throw new Error('导入编号与现有数据冲突。')
  const storedSource = existingSources.has(source.id)
  if (
    existingObservations.has(source.id) ||
    existingEvents.has(source.id) ||
    removed.has(source.id)
  )
    throw new Error('来源编号与现有数据冲突。')
  for (const observation of parsed.observations) {
    const deletion = removed.get(observation.id)
    const existing = existingObservations.get(observation.id)
    if (
      (deletion &&
        (deletion.kind !== 'observation' || !deletion.sourceFileId)) ||
      existingSources.has(observation.id) ||
      existingEvents.has(observation.id) ||
      (existing && !existing.sourceFileId)
    )
      throw new Error('导入观测编号与现有数据冲突。')
  }
  for (const event of parsed.events) {
    const deletion = removed.get(event.id)
    const existing = existingEvents.get(event.id)
    if (
      (deletion &&
        (deletion.kind !== 'event' || deletion.source !== event.source)) ||
      existingSources.has(event.id) ||
      existingObservations.has(event.id) ||
      (existing && existing.source !== event.source)
    )
      throw new Error('导入事件编号与现有数据冲突。')
  }
  const linked = new Map(
    current.sources.flatMap((s) =>
      (s.matches ?? []).map((m) => [m.observationId, m] as const),
    ),
  )
  const observations = parsed.observations.filter(
    (o) =>
      !existingObservations.has(o.id) &&
      !removed.has(o.id) &&
      !linked.has(o.id),
  )
  const events = parsed.events.filter(
    (e) => !existingEvents.has(e.id) && !removed.has(e.id),
  )
  const deletedObservations = parsed.observations.filter((o) =>
    removed.has(o.id),
  ).length
  const byFact = new Map<string, HistoryRecord[]>()
  for (const row of [...current.observations, ...current.events]) {
    if (
      row.sourceFileId ||
      row.time.precision === 'date' ||
      ('type' in row && row.type !== 'rebirth')
    )
      continue
    const key = row.time.timestamp + ':' + ('level' in row ? row.level : '1')
    const group = byFact.get(key) ?? []
    group.push(row)
    byFact.set(key, group)
  }
  const candidates = observations.flatMap((row) => {
    const peers = byFact.get(row.time.timestamp + ':' + row.level) ?? []
    return peers.length ? [{ row, peers }] : []
  })
  return {
    observations,
    events,
    storedSource,
    deletedObservations,
    candidates,
    linked,
  }
}

// Insert source groups around confirmed matches in the original relative order.
async function insertImportRows(
  fresh: Observation[],
  sourceRows: Observation[],
  matches: Map<string, string>,
  history: Awaited<ReturnType<typeof readHistory>>,
  database: HistoryDatabase,
  asOf: number,
) {
  const peers: HistoryRecord[] = [...history.observations, ...history.events]
  const occupied = new Set(
    peers.flatMap((r) =>
      r.time.precision === 'date' ? [] : [r.time.timestamp],
    ),
  )
  await database.observations.bulkAdd(
    fresh.filter((o) => !occupied.has(o.time.timestamp)),
  )
  const pending = new Set(
    fresh.filter((o) => occupied.has(o.time.timestamp)).map((r) => r.id),
  )
  const positions = new Map(peers.map((r) => [r.id, r]))
  const affected = new Set(
    sourceRows
      .filter((row) => pending.has(row.id) || matches.has(row.id))
      .map((row) => row.time.timestamp),
  )
  const lastAt = new Map<number, string>()
  for (const [index, row] of sourceRows.entries()) {
    if (!affected.has(row.time.timestamp)) continue
    const id = matches.get(row.id) ?? row.id
    let anchor = positions.get(id)
    if (pending.has(row.id)) {
      const next = sourceRows
        .slice(index + 1)
        .find(
          (r) =>
            r.time.timestamp === row.time.timestamp &&
            peers.some(
              (peer) =>
                peer.id === (matches.get(r.id) ?? r.id) &&
                peer.time.precision !== 'date' &&
                peer.time.timestamp === r.time.timestamp,
            ),
        )
      const placed = positionRecord(
        { ...row, firstKnownAt: asOf },
        peers,
        next ? { beforeId: matches.get(next.id) ?? next.id } : 'last',
      )
      for (const r of [
        ...placed.reordered.map((r) =>
          reviseRecord(r, positions.get(r.id)!, asOf),
        ),
        placed.row,
      ]) {
        if ('level' in r) await database.observations.put(r)
        else await database.events.put(r)
        const i = peers.findIndex((p) => p.id === r.id)
        if (i < 0) peers.push(r)
        else peers[i] = r
        positions.set(r.id, r)
      }
      anchor = placed.row
    }
    if (
      !anchor ||
      anchor.time.precision === 'date' ||
      anchor.time.timestamp !== row.time.timestamp
    )
      continue
    const previous = positions.get(lastAt.get(row.time.timestamp) ?? '')
    if (
      previous &&
      previous.time.precision !== 'date' &&
      compareTimed(
        { ...previous, time: previous.time },
        { ...anchor, time: anchor.time },
      ) >= 0
    )
      throw new Error('对应记录的同刻顺序与原文不一致，请核对。')
    lastAt.set(row.time.timestamp, anchor.id)
  }
}

export async function commitImport(
  preview: ImportPreview,
  options: {
    asOf?: number
    validRowsOnly?: boolean
    matches?: Record<string, string | null>
    expectedRevision?: number
  } = {},
  database = db,
) {
  const { source } = preview
  const parsed = await previewImport(source.rawText, {
    format: source.format,
    timeZone: source.timeZone,
    fileName: source.fileName,
    includeKnownRealmChange: preview.events.some(
      (e) => e.id === 'confirmed-history:2026-10-19:realm',
    ),
  })
  if (parsed.source.id !== source.id)
    throw new Error('来源已改变，请重新预览。')
  if (!parsed.observations.length) throw new Error('没有可导入的有效观测。')
  if (
    !options.validRowsOnly &&
    parsed.issues.some((i) => i.severity === 'error')
  )
    throw new Error('存在无效行，请修正后重试，或明确选择仅导入有效行。')
  return database.writeTransaction(database.tables, async () => {
    const current = await readHistory(database)
    const { observations, events, storedSource, candidates, linked } =
      planImport(parsed, current)
    if (candidates.length || Object.keys(options.matches ?? {}).length) {
      if (options.expectedRevision !== current.revision)
        throw new Error('请重新预览并核对同刻记录。')
    }
    const links = []
    const mapped = new Map<string, string>()
    for (const { row, peers } of candidates) {
      const choice = options.matches?.[row.id]
      if (choice === null) continue
      if (
        !choice ||
        !peers.some((r) => r.id === choice) ||
        [...mapped.values()].includes(choice)
      )
        throw new Error('请为每一条同刻候选选择独立记录或唯一的对应记录。')
      mapped.set(row.id, choice)
    }
    for (const row of parsed.observations) {
      const recordId = mapped.get(row.id) ?? linked.get(row.id)?.recordId
      if (recordId)
        links.push({ recordId, observationId: row.id, line: row.sourceLine! })
    }
    if (!storedSource)
      await database.sources.add({
        ...parsed.source,
        ...(links.length > 0 && { matches: links }),
      })
    const firstKnownAt = options.asOf ?? Date.now()
    if (
      !Number.isSafeInteger(firstKnownAt) ||
      firstKnownAt < 0 ||
      firstKnownAt > 8640000000000000
    )
      throw new Error('获知时刻无效。')
    const fresh = observations
      .map((row) => ({ ...row, firstKnownAt }))
      .filter((o) => !mapped.has(o.id))
    if (fresh.length || mapped.size)
      await insertImportRows(
        fresh,
        parsed.observations,
        new Map(links.map((m) => [m.observationId, m.recordId])),
        current,
        database,
        firstKnownAt,
      )
    await database.events.bulkAdd(
      events.map((row) => ({ ...row, firstKnownAt })),
    )
    if (!storedSource || observations.length || events.length)
      await advanceRevision(database)
    return {
      addedObservations: fresh.length,
      addedEvents: events.length,
      addedSources: Number(!storedSource),
    }
  })
}

export async function requireRevision(
  database: HistoryDatabase,
  expectedRevision: number,
) {
  const actual = (await database.metadata.get('state'))?.revision ?? 0
  if (actual !== expectedRevision)
    throw new Error('数据已改变，请刷新后重新确认。')
}

type SaveOptions = {
  balances?: Partial<Record<BalancePhase, string | null>>
  draftId?: string
  mode: 'create' | 'edit'
  expectedRevision: number
  position: RecordPosition
  asOf: number
}

export function saveRecord(
  record: HistoryRecord,
  options: SaveOptions,
  database = db,
) {
  return writeRecord(record, options, database)
}

/** Screenshot IDs contain the file digest and confirmed time/level. A retry cannot create another boundary. */
export function saveScreenshotObservation(
  row: Observation,
  options: Pick<SaveOptions, 'expectedRevision' | 'asOf'>,
  database = db,
) {
  return database.writeTransaction(database.tables, async () => {
    const existing = await database.observations.get(row.id)
    if (existing?.source === 'screenshot')
      return { row: existing, created: false }
    const saved = await saveRecord(
      row,
      { ...options, mode: 'create', position: 'last' },
      database,
    )
    return { row: saved, created: true }
  })
}

export async function saveCurrentSettlement(
  eventId: string,
  raw: string,
  expectedRevision: number,
  asOf: number,
  database = db,
) {
  const history = await readHistory(database)
  const rebirth = currentRebirth(timelineAt(history, asOf))
  if (!rebirth || rebirth.id !== eventId)
    throw new Error('本轮转生已改变，请返回概览核对。')
  if (rebirth.actualSettledPowerRaw !== undefined)
    throw new Error('本次转生已记录实际到账，请返回概览查看。')
  // The edit transaction rechecks the revision before changing the original receipt.
  return saveRecord(
    { ...rebirth, actualSettledPowerRaw: raw },
    { mode: 'edit', position: 'keep', expectedRevision, asOf },
    database,
  )
}

async function writeRecord(
  record: HistoryRecord,
  options: Omit<SaveOptions, 'mode'> & { mode: SaveOptions['mode'] | 'upsert' },
  database: HistoryDatabase,
) {
  const balanceEdits = structuredClone(options.balances ?? {})
  let value = structuredClone(record)
  return database.writeTransaction(database.tables, async () => {
    await requireRevision(database, options.expectedRevision)
    const history = await readHistory(database)
    const rows = [...history.observations, ...history.events]
    const previous = rows.find((r) => r.id === value.id)
    if (
      options.mode !== 'create' &&
      'level' in value &&
      previous &&
      'level' in previous &&
      previous.attributeOcr
    )
      value = withAttributeOcr(value, previous.attributeOcr)
    if ('level' in value) validateObservation(value)
    else validateEvent(value)
    if (
      history.sources.some((s) => s.id === value.id) ||
      history.deletions.some((d) => d.id === value.id)
    )
      throw new Error('记录编号冲突或记录已删除。')
    const creating =
      options.mode === 'create' || (options.mode === 'upsert' && !previous)
    if (
      !Number.isSafeInteger(options.asOf) ||
      options.asOf < 0 ||
      options.asOf > 8640000000000000
    )
      throw new Error('获知时刻无效。')
    if (
      history.balances.some((b) => b.id === value.id) ||
      history.planTrials?.some((t) => t.id === value.id) ||
      history.aliases?.some((a) => a.id === value.id)
    )
      throw new Error('记录编号冲突。')
    if (creating) {
      if (value.revisions || value.editedAt !== undefined)
        throw new Error('新增记录不能带有修订历史。')
      value = { ...value, firstKnownAt: options.asOf }
      if (previous) throw new Error('记录编号已存在。')
      if (
        options.mode === 'create' &&
        value.source !== 'manual' &&
        !(value.source === 'screenshot' && 'level' in value)
      )
        throw new Error('新增记录需要手动录入或经确认的截图来源。')
      if (value.sourceFileId) {
        const origin = history.sources.find((s) => s.id === value.sourceFileId)
        if (
          !origin ||
          value.source !== origin.format + '_import' ||
          value.sourceLine! > origin.rawText.split(/\r\n?|\n/).length
        )
          throw new Error('事件来源或行号无效。')
      }
    } else {
      if (!previous) throw new Error('记录已删除，请刷新。')
      if (
        'level' in previous !== 'level' in value ||
        ('type' in previous && 'type' in value && previous.type !== value.type)
      )
        throw new Error('记录类型不能更改。')
      if (
        ('level' in previous &&
          'level' in value &&
          previous.screenshotText !== value.screenshotText) ||
        previous.source !== value.source ||
        previous.sourceFileId !== value.sourceFileId ||
        previous.sourceLine !== value.sourceLine
      )
        throw new Error('需要保留原始来源与行号。')
      value = reviseRecord(value, previous, options.asOf)
    }
    const { row, reordered } = positionRecord(value, rows, options.position)
    for (const item of [
      ...reordered.map((r) =>
        reviseRecord(
          r,
          rows.find((old) => old.id === r.id)!,
          options.asOf,
        ),
      ),
      row,
    ]) {
      if ('level' in item) await database.observations.put(item)
      else await database.events.put(item)
    }
    if (
      'level' in row &&
      row.confirmedFinalLevel !== undefined &&
      history.events.some(
        (e) => e.type === 'rebirth' && e.time.timestamp === row.time.timestamp,
      )
    ) {
      // A paired legacy event owns the answer and its old receipt. Revise it in this
      // transaction so deleting the redundant 1 or replaying the ledger keeps the answer.
      const at = row.time.timestamp
      const sameTime = await database.observations
        .where('time.timestamp')
        .equals(at)
        .toArray()
      const events = (await database.events.toArray()).filter(
        (e) => e.time.precision !== 'date' && e.time.timestamp === at,
      )
      const pairs = segmentCycles(sameTime, events).rebirthLevels
      const event = events.find(
        (e) => e.type === 'rebirth' && pairs.get(e.id)?.id === row.id,
      )
      if (event?.type === 'rebirth') {
        if (row.confirmedFinalLevel !== event.confirmedFinalLevel)
          await database.events.put(
            reviseRecord(
              { ...event, confirmedFinalLevel: row.confirmedFinalLevel },
              event,
              options.asOf,
            ),
          )
        delete row.confirmedFinalLevel
        await database.observations.put(row)
      }
    }
    if ('type' in row && (row.type === 'rebirth' || row.type === 'upgrade')) {
      await writeBalances(database, row, balanceEdits, options.asOf)
      ledgerReferences(
        await database.events.toArray(),
        await database.balances.toArray(),
        history.deletions,
        history.observations,
      )
    } else if (Object.keys(balanceEdits).length)
      throw new Error('余额需要关联转生或购买。')
    if (
      options.draftId &&
      (await database.workspace.get('entry.id'))?.value === options.draftId
    )
      await database.workspace.bulkDelete([...entryKeys])
    await advanceRevision(database)
    return row
  })
}

// Preserve the M1 service entry point with its caller-supplied same-time sequence.
export async function saveEvent(
  event: HistoryEvent,
  expectedRevision: number,
  database = db,
) {
  await writeRecord(
    event,
    { mode: 'upsert', expectedRevision, position: 'keep', asOf: Date.now() },
    database,
  )
}

async function writeBalances(
  database: HistoryDatabase,
  event: HistoryEvent,
  changes: Partial<Record<BalancePhase, string | null>>,
  asOf: number,
) {
  const phases = balancePhases(event)
  for (const [key, powerRaw] of Object.entries(changes)) {
    const phase = key as BalancePhase
    if (!phases.includes(phase)) throw new Error('余额阶段与所属事件不符。')
    const previous = await database.balances
      .where('[eventId+phase]')
      .equals([event.id, phase])
      .first()
    if (!previous && powerRaw === null) continue
    const last = previous?.versions.at(-1)
    if (event.time.precision === 'date') {
      if (powerRaw === null && last?.powerRaw == null) continue
      if (powerRaw !== null || !last)
        throw new Error('请填写余额实测的准确时刻。')
    }
    const time = event.time.precision === 'date' ? last!.time : event.time
    if (last && last.powerRaw === powerRaw && jsonEqual(last.time, time))
      continue
    const balance: BalanceObservation = {
      id: previous?.id ?? 'balance:' + phase + ':' + event.id,
      eventId: event.id,
      phase,
      source: 'manual',
      versions: [
        ...(previous?.versions ?? []),
        { knownAt: asOf, time, powerRaw },
      ],
    }
    validateBalance(balance)
    if (previous) await database.balances.put(balance)
    else {
      const id = balance.id
      if (
        (await database.events.get(id)) ||
        (await database.observations.get(id)) ||
        (await database.deletions.get(id)) ||
        (await database.sources.get(id)) ||
        (await database.metadata.get('state'))?.aliases?.some(
          (a) => a.id === id,
        )
      )
        throw new Error('余额编号与现有记录冲突。')
      await database.balances.add(balance)
    }
  }
}

export async function deleteRecord(
  id: string,
  expectedRevision: number,
  database = db,
  asOf = Date.now(),
) {
  return database.writeTransaction(database.tables, async () => {
    await requireRevision(database, expectedRevision)
    const row =
      (await database.observations.get(id)) ?? (await database.events.get(id))
    if (!row) throw new Error('记录已删除，请刷新。')
    if (
      !Number.isSafeInteger(asOf) ||
      asOf > 8640000000000000 ||
      asOf < (row.editedAt ?? row.firstKnownAt ?? 0)
    )
      throw new Error('删除时刻无效。')
    if (await database.events.where('rebirthId').equals(id).count())
      throw new Error('请先解除关联购买或删除购买，再删除转生。')
    if ('type' in row)
      await writeBalances(
        database,
        row,
        Object.fromEntries(balancePhases(row).map((p) => [p, null])),
        asOf,
      )
    const kind = 'level' in row ? 'observation' : 'event'
    await database.deletions.add({
      id,
      kind,
      deletedAt: asOf,
      row,
      source: row.source,
      ...(row.sourceFileId && {
        sourceFileId: row.sourceFileId,
        sourceLine: row.sourceLine,
      }),
    })
    if (kind === 'observation') await database.observations.delete(id)
    else await database.events.delete(id)
    await advanceRevision(database)
  })
}

export async function saveSettings(
  settings: Settings,
  expectedRevision: number,
  database = db,
) {
  validateSettings(settings)
  return database.writeTransaction([database.metadata], async () => {
    await requireRevision(database, expectedRevision)
    await advanceRevision(database, settings)
  })
}
