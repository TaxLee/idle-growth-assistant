import { jsonEqual as same } from './jsonEqual'
import type { HistoryRecord, Observation } from '../domain/history'
import { parseInstant, wallTime } from '../domain/historyTime'
import { detectOverlap, matchedOrigins } from './overlap'
import { previewImport } from '../import/records'
import { db, type HistoryDatabase } from './db'
import { advanceRevision, readHistory } from './history'
import { workspaceGroup, type WorkspaceRow } from './workspace'
import { migrateBackup, type BackupV5 } from './validation'

export type RestoreMode = 'empty' | 'merge'

export async function exportBackup(database = db) {
  const backup = await database.transaction('r', database.tables, async () => {
    const {
      observations,
      events,
      sources,
      settings,
      deletions,
      revision,
      aliases,
    } = await readHistory(database)
    const workspace = await database.workspace.toArray()
    return {
      schemaVersion: 5,
      ...(aliases && { aliases }),
      ...(workspace.some(
        (w) => w.id === 'entry.existing' || w.id === 'entry.reset',
      ) && { historyRevision: revision }),
      observations,
      events,
      sources,
      settings,
      deletions,
      workspace,
    } satisfies BackupV5
  })
  return JSON.stringify(backup, null, 2)
}

async function decodeBackup(json: string) {
  let raw: unknown
  try {
    raw = JSON.parse(json)
  } catch {
    throw new Error('文件不是有效的 JSON。')
  }
  const backup = migrateBackup(raw)
  const originalIds = new Map<string, string>()
  const targets = new Map(
    [...backup.observations, ...backup.events, ...backup.deletions].map((r) => [
      r.id,
      r,
    ]),
  )
  const decisions = new Map<string, string>()
  for (const source of backup.sources) {
    const parsed = await previewImport(source.rawText, source)
    if (parsed.source.id !== source.id)
      throw new Error('来源摘要校验失败，请核对原始备份。')
    const rawRows = new Map(parsed.observations.map((o) => [o.id, o]))
    for (const match of source.matches ?? []) {
      const raw = rawRows.get(match.observationId)
      const target = targets.get(match.recordId)
      if (
        !raw ||
        raw.sourceLine !== match.line ||
        !target ||
        targets.has(match.observationId) ||
        ('type' in target &&
          (target.type !== 'rebirth' || raw.level !== '1')) ||
        (decisions.has(raw.id) && decisions.get(raw.id) !== target.id)
      )
        throw new Error('导入对应记录或原文行号无法核对。')
      decisions.set(raw.id, target.id)
    }
    for (const obs of parsed.observations)
      originalIds.set(source.id + ':' + obs.sourceLine, obs.id)
  }
  const removedObservations = backup.deletions.filter(
    (d) => d.kind === 'observation',
  )
  for (const obs of [...backup.observations, ...removedObservations]) {
    if (
      obs.sourceFileId &&
      originalIds.get(obs.sourceFileId + ':' + obs.sourceLine) !== obs.id
    )
      throw new Error('导入观测与原始行编号不一致。')
  }
  detectOverlap(
    [...removedObservations, ...matchedOrigins(backup.sources)],
    backup.observations,
  )
  return backup
}

function restorePlan(
  backup: BackupV5,
  savedFields: WorkspaceRow[],
  current: Awaited<ReturnType<typeof readHistory>>,
  mode: RestoreMode,
) {
  if (mode !== 'empty' && mode !== 'merge')
    throw new Error('请选择在空白设备上恢复或合并。')
  const conflicts: string[] = []
  const populated =
    current.sources.length ||
    current.observations.length ||
    current.events.length ||
    current.deletions.length ||
    current.revision > 0
  if (
    (populated || savedFields.some((r) => r.id !== 'settings.mode')) &&
    mode === 'empty'
  )
    conflicts.push(
      '本机已有记录或设置。要保留它们并导入备份，请选择「合并到现有历史」。',
    )
  if (populated && backup.settings.timeZone !== current.settings.timeZone)
    conflicts.push('备份使用的时区与本机不同，请核对后再恢复。')
  try {
    detectOverlap(
      [
        ...current.observations,
        ...matchedOrigins([...current.sources, ...backup.sources]),
        ...current.deletions.filter((d) => d.kind === 'observation'),
        ...backup.deletions.filter((d) => d.kind === 'observation'),
      ],
      backup.observations,
    )
  } catch (error) {
    conflicts.push((error as Error).message)
  }
  // Resolve previously confirmed device IDs before comparing rows or tombstones.
  const canonical = new Map(
    (current.aliases ?? []).map((a) => [a.id, a.recordId]),
  )
  const localIds = new Set(
    [
      ...current.observations,
      ...current.events,
      ...current.deletions,
      ...current.sources,
    ].map((r) => r.id),
  )
  const aliases = new Map<string, string>()
  const remoteAliases = new Map<string, string[]>()
  for (const { id, recordId } of backup.aliases ?? [])
    remoteAliases.set(recordId, [...(remoteAliases.get(recordId) ?? []), id])
  for (const row of [
    ...backup.observations,
    ...backup.events,
    ...backup.deletions,
  ]) {
    const names = [row.id, ...(remoteAliases.get(row.id) ?? [])]
    const matches = new Set(
      names.flatMap((id) =>
        localIds.has(id) ? [id] : canonical.has(id) ? [canonical.get(id)!] : [],
      ),
    )
    if (matches.size > 1)
      conflicts.push('实测对应编号指向多条本机记录：' + names.join('、'))
    const target = [...matches][0] ?? row.id
    for (const id of names) if (id !== target) aliases.set(id, target)
  }
  function canonicalRow<T extends HistoryRecord>(row: T): T {
    const id = aliases.get(row.id)
    if (!id) return row
    return {
      ...row,
      id,
      ...(row.revisions && {
        revisions: row.revisions.map((v) => ({ ...v, row: { ...v.row, id } })),
      }),
    }
  }
  backup = {
    ...backup,
    observations: backup.observations.map(canonicalRow),
    events: backup.events.map(canonicalRow),
    deletions: backup.deletions.map((d) => ({
      ...d,
      id: aliases.get(d.id) ?? d.id,
    })),
  }
  const mappedIds = [
    ...backup.observations,
    ...backup.events,
    ...backup.deletions,
  ].map((r) => r.id)
  if (new Set(mappedIds).size !== mappedIds.length)
    conflicts.push('备份中有多条独立记录指向同一本机编号，请核对来源与顺序。')
  let conflictingRecords = 0
  function incoming<T extends { id: string }>(
    rows: T[],
    saved: T[],
    equal: (a: T, b: T) => boolean,
  ) {
    const inTable = new Map(saved.map((r) => [r.id, r]))
    return rows.filter((row) => {
      if (!localIds.has(row.id)) return true
      const match = inTable.get(row.id)
      if (!match || !equal(row, match)) conflictingRecords++
      return false
    })
  }
  function sameObservation(a: Observation, b: Observation) {
    if (!a.sourceFileId || !b.sourceFileId || a.sourceFileId === b.sourceFileId)
      return same(a, b)
    // Different editions can shift line numbers. Keep the first original association
    // and compare all editable values, including the stable same-time sequence.
    function comparable(o: Observation) {
      return {
        ...o,
        sourceFileId: undefined,
        source: undefined,
        sourceLine: undefined,
      }
    }
    return same(comparable(a), comparable(b))
  }
  // Independently recorded calculator rows may have different device-local IDs.
  // Reuse only isolated, identical facts. A co-timed group needs its original order.
  const localRows = [...current.observations, ...current.events]
  const remoteRows = [...backup.observations, ...backup.events]
  const calcStarts = (rows: Observation[]) =>
    new Set(
      rows.flatMap((o) =>
        o.calculator
          ? [parseInstant(o.calculator.rebirthAt, 'Etc/GMT-8').timestamp]
          : [],
      ),
    )
  const localStarts = calcStarts(current.observations)
  const remoteStarts = calcStarts(backup.observations)
  function isMeasurement(row: HistoryRecord, starts: Set<number>) {
    return 'level' in row
      ? !!row.calculator
      : row.type === 'rebirth' && starts.has(row.time.timestamp)
  }
  function reuse(row: HistoryRecord) {
    if (
      localIds.has(row.id) ||
      row.time.precision === 'date' ||
      !isMeasurement(row, remoteStarts)
    )
      return false
    const timestamp = row.time.timestamp
    const peers = localRows.filter(
      (r) => r.time.precision !== 'date' && r.time.timestamp === timestamp,
    )
    if (!peers.length) return false
    const peer = peers[0]
    if (
      peers.length === 1 &&
      remoteRows.filter(
        (r) => r.time.precision !== 'date' && r.time.timestamp === timestamp,
      ).length === 1 &&
      isMeasurement(peer, localStarts) &&
      ('level' in row ||
        (row.type === 'rebirth' &&
          row.source === 'manual' &&
          row.note === '收益计算器确认的转生时间' &&
          row.actualSettledPowerRaw === undefined &&
          row.confirmedFinalLevel === undefined &&
          !row.editedAt)) &&
      same({ ...row, id: undefined }, { ...peer, id: undefined })
    ) {
      aliases.set(row.id, peer.id)
      return true
    }
    conflicts.push(
      '同刻实测需核对：备份 ' +
        describe(row) +
        '；本机 ' +
        peers.map(describe).join('、'),
    )
    return false
  }
  function describe(row: HistoryRecord) {
    const time =
      row.time.precision === 'date'
        ? row.time.date
        : wallTime(row.time.timestamp, row.time.timeZone)
    const value =
      'level' in row
        ? row.level + ' 级'
        : row.type === 'rebirth'
          ? '转生'
          : row.type
    const input = 'level' in row && row.calculator
    return [
      time,
      row.time.timeZone,
      value,
      '顺序 ' + row.sequence,
      ...(input
        ? [
            '转生 ' + input.rebirthAt,
            '经验 ' + input.experiencePerMinute + ' ' + input.experienceUnit,
            '五项原值 ' + input.current.join('/'),
          ]
        : []),
      row.note,
      row.id,
    ]
      .filter(Boolean)
      .join(' · ')
  }
  const observations = incoming(
    backup.observations.filter((row) => !reuse(row)),
    current.observations,
    sameObservation,
  )
  const events = incoming(
    backup.events.filter((row) => !reuse(row)),
    current.events,
    same,
  )
  // Positions shared in the backup already have a reproducible relative order.
  // Independently occupied slots do not: a UUID tie-break could move a rebirth.
  const remoteIds = new Set(
    remoteRows.map((row) => aliases.get(row.id) ?? row.id),
  )
  const slotOf = (row: HistoryRecord) =>
    row.time.precision === 'date'
      ? undefined
      : row.time.timestamp + ':' + row.sequence
  const localSlots = new Map<string, HistoryRecord>()
  for (const row of localRows) {
    const slot = slotOf(row)
    if (slot && !remoteIds.has(row.id)) localSlots.set(slot, row)
  }
  for (const row of [...observations, ...events]) {
    const slot = slotOf(row)
    const peer = slot && localSlots.get(slot)
    if (peer)
      conflicts.push(
        '同刻顺序冲突：备份 ' +
          describe(row) +
          '；本机 ' +
          describe(peer) +
          '。请核对时刻和顺序后再合并。',
      )
  }
  // A newly discovered equivalent primary can also have older aliases of its own.
  for (const [id, target] of aliases)
    aliases.set(id, aliases.get(target) ?? target)
  const learned = [...aliases].filter(
    ([id, target]) => canonical.get(id) !== target,
  )
  const sources = incoming(
    backup.sources.map((s) =>
      s.matches
        ? {
            ...s,
            matches: s.matches.map((m) => ({
              ...m,
              recordId: aliases.get(m.recordId) ?? m.recordId,
            })),
          }
        : s,
    ),
    current.sources,
    (a, b) =>
      same({ ...a, fileName: undefined }, { ...b, fileName: undefined }),
  )
  const deletions = incoming(
    backup.deletions,
    current.deletions,
    (a, b) =>
      a.kind === b.kind &&
      (a.sourceFileId && b.sourceFileId ? true : same(a, b)),
  )
  const facts = new Map<string, string>()
  const activeImports = new Set(
    [
      ...current.observations,
      ...current.deletions,
      ...observations,
      ...deletions,
    ]
      .filter((r) => r.sourceFileId)
      .map((r) => r.id),
  )
  for (const source of [...current.sources, ...sources]) {
    for (const match of source.matches ?? []) {
      if (
        activeImports.has(match.observationId) ||
        (facts.has(match.observationId) &&
          facts.get(match.observationId) !== match.recordId)
      ) {
        conflicts.push(
          '第 ' +
            match.line +
            ' 行的原文在两台设备上对应不同记录，请核对来源。',
        )
      }
      facts.set(match.observationId, match.recordId)
    }
  }
  if (conflictingRecords)
    conflicts.push(
      `有 ${conflictingRecords} 条记录与本机版本冲突。要查看备份中的版本，可以在空白设备上恢复。`,
    )
  // Merge adds missing page fields and keeps local choices. A saved scenario or
  // entry draft is a unit: never assemble one from two devices' partial inputs.
  const localGroups = new Set(savedFields.map((row) => workspaceGroup(row.id)))
  const workspace =
    mode === 'empty'
      ? backup.workspace
      : backup.workspace.filter(
          (row) => !localGroups.has(workspaceGroup(row.id)),
        )
  for (const field of workspace) {
    if (
      field.id === 'entry.existing' ||
      field.id === 'entry.reset' ||
      field.id === 'entry.position'
    )
      field.value = aliases.get(field.value) ?? field.value
  }
  return {
    observations,
    events,
    sources,
    deletions,
    workspace,
    conflicts,
    learned,
  }
}

export async function previewRestore(
  json: string,
  mode: RestoreMode,
  database = db,
) {
  const backup = await decodeBackup(json)
  const plan = await database.transaction('r', database.tables, async () =>
    restorePlan(
      backup,
      await database.workspace.toArray(),
      await readHistory(database),
      mode,
    ),
  )
  return {
    observations: plan.observations.length,
    events: plan.events.length,
    sources: plan.sources.length,
    deletions: plan.deletions.length,
    workspace: plan.workspace.length,
    conflicts: plan.conflicts,
  }
}

export async function restoreBackup(
  json: string,
  mode: RestoreMode,
  database: HistoryDatabase = db,
) {
  const backup = await decodeBackup(json)
  return database.transaction('rw', database.tables, async () => {
    const current = await readHistory(database)
    const plan = restorePlan(
      backup,
      await database.workspace.toArray(),
      current,
      mode,
    )
    if (plan.conflicts.length) throw new Error(plan.conflicts.join('\n'))
    const changesHistory = !!(
      plan.learned.length ||
      plan.deletions.length ||
      plan.sources.length ||
      plan.observations.length ||
      plan.events.length ||
      backup.settings.timeZone !== current.settings.timeZone
    )
    const draftVersion = plan.workspace.find((w) => w.id === 'entry.revision')
    const target = plan.workspace.find(
      (w) => w.id === 'entry.existing' || w.id === 'entry.reset',
    )
    if (draftVersion && target) {
      const verified =
        mode === 'empty' &&
        backup.historyRevision === Number(draftVersion.value) &&
        [...plan.observations, ...plan.events].some(
          (r) => r.id === target.value,
        )
      // Version zero is permanently stale in a populated restored database.
      draftVersion.value = verified
        ? String(current.revision + Number(changesHistory))
        : '0'
    }
    await database.workspace.bulkPut(plan.workspace)
    await database.deletions.bulkAdd(plan.deletions)
    await database.sources.bulkAdd(plan.sources)
    await database.observations.bulkAdd(plan.observations)
    await database.events.bulkAdd(plan.events)
    if (changesHistory) {
      await advanceRevision(database, backup.settings)
      if (plan.learned.length)
        await database.metadata.update('state', {
          aliases: [
            ...(current.aliases ?? []),
            ...plan.learned.map(([id, recordId]) => ({ id, recordId })),
          ],
        })
    }
    return {
      observations: plan.observations.length,
      events: plan.events.length,
      sources: plan.sources.length,
    }
  })
}
