import { compareTimed, type HistoryRecord, type Instant } from './history'

export type RecordPosition = 'keep' | 'last' | { beforeId: string }

export function sameTimeRecords(
  records: readonly HistoryRecord[],
  timestamp: number,
  excludeId?: string,
) {
  const group = records.filter(
    (row): row is HistoryRecord & { time: Instant } =>
      row.id !== excludeId &&
      row.time.precision !== 'date' &&
      row.time.timestamp === timestamp,
  )
  return group.sort(compareTimed)
}

/** Only renumber neighbours when all integer slots at the requested position are occupied. */
export function positionRecord(
  row: HistoryRecord,
  records: readonly HistoryRecord[],
  position: RecordPosition,
) {
  if (row.time.precision === 'date' || position === 'keep')
    return { row, reordered: [] as HistoryRecord[] }
  const group = sameTimeRecords(records, row.time.timestamp, row.id)
  const index =
    position === 'last'
      ? group.length
      : group.findIndex((r) => r.id === position.beforeId)
  if (index < 0) throw new Error('同刻记录已改变，请重新选择位置。')
  const previous = group[index - 1]?.sequence
  const next = group[index]?.sequence
  const slot =
    next === undefined
      ? (previous ?? 0) + 2
      : previous === undefined
        ? next - 1
        : previous + 1
  if (
    Number.isSafeInteger(slot) &&
    slot >= 0 &&
    (next === undefined || slot < next)
  )
    return { row: { ...row, sequence: slot }, reordered: [] as HistoryRecord[] }
  const reordered = group.flatMap((peer, i) => {
    const sequence = 2 * (i + (i < index ? 1 : 2))
    return peer.sequence === sequence ? [] : [{ ...peer, sequence }]
  })
  return { row: { ...row, sequence: 2 * (index + 1) }, reordered }
}
