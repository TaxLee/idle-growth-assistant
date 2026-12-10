import { measurementMismatch } from './calculatorMeasurement'
import { segmentCycles } from './cycles'
import { timelineAt } from './timeline'
import { dateBounds } from './historyTime'
import { attributeNames } from './workbookScenario'
import {
  compareTimed,
  panelFields,
  versionAt,
  type HistoryRecord,
  type Observation,
  type BalanceObservation,
  type BalancePhase,
  type HistoryEvent,
  type Deletion,
} from './history'

export const phaseNames = {
  beforeSettlement: '结算前余额',
  afterSettlement: '结算后余额',
  afterPurchase: '购买后余额',
} as const

export function balancePhases(event: HistoryEvent): BalancePhase[] {
  if (event.type === 'rebirth') return ['beforeSettlement', 'afterSettlement']
  if (event.type === 'upgrade') return ['afterPurchase']
  return []
}

export function balanceVersionAt(row: BalanceObservation, asOf: number) {
  return row.versions.findLast((v) => v.knownAt <= asOf)
}

// Two transactions can commit in the same clock millisecond. A source link can
// legitimately point to the version it read just before the second transaction.
function versionsAtTick<T extends HistoryRecord>(row: T, at: number): T[] {
  const current = versionAt(row, at)
  return [
    ...(current ? [current] : []),
    ...(row.revisions ?? []).flatMap((v) =>
      v.until === at ? [v.row as T] : [],
    ),
  ]
}

export function ledgerReferences(
  events: readonly HistoryEvent[],
  balances: readonly BalanceObservation[],
  deletions: readonly Deletion[],
  observations: readonly Observation[],
) {
  const owners = new Map(events.map((e) => [e.id, e]))
  const archived = new Map(deletions.map((d) => [d.id, d]))
  // Check previous references too. A deleted parent remains resolvable at its old cutoff.
  const allEvents = [
    ...events,
    ...deletions.flatMap((d) => (d.row && 'type' in d.row ? [d.row] : [])),
  ]
  const allParents = new Map(allEvents.map((e) => [e.id, e]))
  const allLevels = new Map(
    [
      ...observations,
      ...deletions.flatMap((d) => (d.row && 'level' in d.row ? [d.row] : [])),
    ].map((o) => [o.id, o]),
  )
  function validatePurchase(event: HistoryEvent, at: number) {
    if (event.type !== 'upgrade') return
    if (event.rebirthId) {
      const parent = allParents.get(event.rebirthId)
      if (
        parent?.type !== 'rebirth' ||
        at > (archived.get(parent.id)?.deletedAt ?? Infinity)
      )
        throw new Error('关联的转生已删除或不存在。请先修改关联购买。')
      const time = event.time
      if (
        time.precision === 'date' ||
        !versionsAtTick(parent, at).some(
          (reset) => compareTimed(reset, { ...event, time }) < 0,
        )
      )
        throw new Error('关联购买须排在转生之后，请核对时刻和同刻顺序。')
    }
    const reference = event.beforeMeasurement
    if (reference) {
      const source = allLevels.get(reference.observationId)
      const time = event.time
      const confirmed =
        source &&
        time.precision !== 'date' &&
        versionsAtTick(source, reference.asOf).some(
          (observed) =>
            observed.calculator &&
            observed.time.timestamp <= time.timestamp &&
            panelFields.every(
              (key, i) =>
                event.before?.[key] ===
                String(BigInt(observed.calculator!.current[i])),
            ),
        )
      if (
        !confirmed ||
        reference.asOf > at ||
        reference.asOf >
          (archived.get(reference.observationId)?.deletedAt ?? Infinity)
      )
        throw new Error('购买前面板与引用的计算器实测版本不符。')
    }
  }
  for (const event of allEvents) {
    if (event.type !== 'upgrade') continue
    for (const v of event.revisions ?? []) {
      if ('type' in v.row)
        validatePurchase(v.row, v.row.editedAt ?? v.row.firstKnownAt ?? v.until)
    }
    validatePurchase(event, event.editedAt ?? event.firstKnownAt ?? Infinity)
    if (owners.has(event.id) && event.rebirthId) {
      const current = owners.get(event.rebirthId)
      if (
        current?.type !== 'rebirth' ||
        event.time.precision === 'date' ||
        compareTimed(current, { ...event, time: event.time }) >= 0
      )
        throw new Error('关联购买须排在有效转生之后。')
    }
  }
  const slots = new Set<string>()
  for (const b of balances) {
    const removed = archived.get(b.eventId)
    const owner = owners.get(b.eventId) ?? removed?.row
    const slot = JSON.stringify([b.eventId, b.phase])
    if (
      !owner ||
      !('type' in owner) ||
      !balancePhases(owner).includes(b.phase) ||
      slots.has(slot)
    )
      throw new Error('余额记录的所属事件或阶段冲突。')
    slots.add(slot)
    for (const v of b.versions) {
      const prior = versionsAtTick(owner, v.knownAt)
      const matchesTime = prior.some(
        (e) =>
          e.time.precision !== 'date' &&
          e.time.timestamp === v.time.timestamp &&
          e.time.timeZone === v.time.timeZone &&
          e.time.precision === v.time.precision,
      )
      if (
        !prior.length ||
        (v.powerRaw !== null && !matchesTime) ||
        (removed?.deletedAt !== undefined && v.knownAt > removed.deletedAt)
      )
        throw new Error('余额获知时刻与所属事件不符。')
    }
    const last = b.versions.at(-1)!
    if (
      last.powerRaw !== null &&
      (removed ||
        owner.time.precision === 'date' ||
        last.time.timestamp !== owner.time.timestamp)
    )
      throw new Error('余额时刻与所属事件不符。请核对余额。')
  }
}

/** Compare only recorded transactions. Unknown spending or income breaks a balance comparison. */
export function ledgerDiscrepancies(
  events: readonly HistoryEvent[],
  balances: readonly BalanceObservation[],
) {
  const readings = new Map<string, Partial<Record<BalancePhase, string>>>()
  for (const b of balances) {
    const raw = b.versions.at(-1)?.powerRaw
    if (raw == null) continue
    const phases = readings.get(b.eventId) ?? {}
    phases[b.phase] = raw
    readings.set(b.eventId, phases)
  }
  const issues = new Map<string, string[]>()
  let previous: bigint | undefined
  let previousPanel: Extract<HistoryEvent, { type: 'upgrade' }>['after']
  const datedPurchases = events.filter(
    (e) => e.type === 'upgrade' && e.time.precision === 'date',
  )
  let lastTime = -Infinity
  const ordered = events
    .flatMap((e) =>
      e.time.precision === 'date' ||
      (e.type !== 'upgrade' && e.type !== 'rebirth')
        ? []
        : [{ ...e, time: e.time }],
    )
    .sort(compareTimed)
  for (const event of ordered) {
    const notes: string[] = []
    const snapshots = readings.get(event.id) ?? {}
    // A date-only purchase can interrupt either chain.
    if (
      datedPurchases.some((e) => {
        if (e.time.precision !== 'date') return false
        const bounds = dateBounds(e.time.date, e.time.timeZone)
        return bounds.start <= event.time.timestamp && bounds.end > lastTime
      })
    ) {
      previous = undefined
      previousPanel = undefined
    }
    if (event.type === 'rebirth') {
      if (snapshots.beforeSettlement !== undefined) {
        const observed = BigInt(snapshots.beforeSettlement)
        if (previous !== undefined && previous !== observed)
          notes.push('结算前余额与上一笔实录推算不符，请核对期间收支。')
        previous = observed
      }
      previous =
        previous !== undefined && event.actualSettledPowerRaw !== undefined
          ? previous + BigInt(event.actualSettledPowerRaw)
          : undefined
      previousPanel = undefined
    } else {
      previous =
        previous !== undefined && event.costPowerRaw !== undefined
          ? previous - BigInt(event.costPowerRaw)
          : undefined
      for (const [i, key] of panelFields.entries()) {
        if (
          previousPanel?.[key] !== undefined &&
          event.before?.[key] !== undefined &&
          previousPanel[key] !== event.before[key]
        )
          notes.push(
            attributeNames[i] + '的购买前面板与上次购买后实录不同，请核对。',
          )
      }
      previousPanel = event.after
    }
    const end = snapshots.afterSettlement ?? snapshots.afterPurchase
    if (end !== undefined) {
      if (previous !== undefined && previous !== BigInt(end))
        notes.push(
          '按已记收支应余 ' +
            previous +
            ' 原始神力，实测余额为 ' +
            end +
            '，请核对。',
        )
      previous = BigInt(end)
    } else if (previous !== undefined && previous < 0n)
      notes.push('已记支出超过可追溯的余额，请核对收支。')
    if (notes.length) issues.set(event.id, notes)
    lastTime = event.time.timestamp
  }
  return issues
}

type LedgerHistory = {
  events: HistoryEvent[]
  observations: Observation[]
  balances: BalanceObservation[]
  deletions: Deletion[]
}

export function balancesAt(
  history: LedgerHistory,
  asOf: number,
  through?: Pick<Observation, 'id' | 'sequence'>,
) {
  const timeline = timelineAt(history, asOf, through)
  const owners = new Map(timeline.known.map((e) => [e.id, e]))
  const phaseOrder = {
    beforeSettlement: 0,
    afterSettlement: 1,
    afterPurchase: 2,
  }
  return history.balances
    .flatMap((b) => {
      const v = balanceVersionAt(b, asOf),
        owner = owners.get(b.eventId)
      if (!owner || !v || v.powerRaw === null || v.time.timestamp > asOf)
        return []
      return [
        {
          id: b.id,
          eventId: b.eventId,
          phase: b.phase,
          source: b.source,
          firstKnownAt: b.versions[0].knownAt,
          knownAt: v.knownAt,
          time: v.time,
          sequence: owner.sequence,
          powerRaw: v.powerRaw,
        },
      ]
    })
    .sort(
      (a, b) =>
        a.time.timestamp - b.time.timestamp ||
        a.sequence - b.sequence ||
        phaseOrder[a.phase] - phaseOrder[b.phase] ||
        compareTimed(a, b),
    )
}

// Only confirmed observations in the current slot can supply the five input values.
export function latestPanelMeasurement(
  observations: Observation[],
  events: HistoryEvent[],
  at: number,
  before?: Pick<HistoryRecord, 'id' | 'sequence'>,
) {
  const cycles = segmentCycles(observations, events).cycles
  for (const cycle of cycles.toReversed()) {
    const match = cycle.observations.findLast(
      (o) =>
        (o.time.timestamp < at ||
          (o.time.timestamp === at &&
            (!before || compareTimed(o, { ...before, time: o.time }) < 0))) &&
        o.calculator &&
        !measurementMismatch(o, cycle.startTime),
    )
    if (match) return match
  }
}
