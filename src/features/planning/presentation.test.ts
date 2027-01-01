import { expect, test } from 'vitest'
import { blank } from '../../domain/model'
import { DAY, HOUR, ZONE } from '../../domain/time'
import { scheduleCutoff } from './presentation'

test('只在有新事实可见时重算，保留改期、删除和日期级变动的两个边界', () => {
  const data = blank(),
    base = Date.parse('2026-12-12T00:00:00+08:00')
  const time = (n: number) => ({
    timestamp: base + n * HOUR,
    precision: 'second' as const,
    timeZone: ZONE,
  })
  const original = {
    id: 'x',
    level: '1',
    source: 'manual' as const,
    sequence: 1,
    time: time(2),
    firstKnownAt: base + 3 * HOUR,
  }
  data.observations = [
    {
      ...original,
      time: time(5),
      editedAt: time(4).timestamp,
      revisions: [{ until: time(4).timestamp, row: original }],
    },
  ]
  data.events = [
    {
      id: 'date',
      source: 'manual',
      sequence: 1,
      type: 'realm_change',
      time: { date: '2026-12-12', precision: 'date', timeZone: ZONE },
    },
  ]
  data.deletions = [
    {
      id: 'p',
      source: 'manual',
      kind: 'observation',
      deletedAt: time(7).timestamp,
      row: { ...original, time: time(6), id: 'p' },
    },
  ]
  data.balances = [
    {
      eventId: 'e',
      id: 'b',
      phase: 'afterPurchase',
      source: 'manual',
      versions: [{ time: time(8), knownAt: time(9).timestamp, powerRaw: '0' }],
    },
  ]
  expect(scheduleCutoff(data, base + HOUR)).toBe(base)
  for (let h = 2; h <= 9; h++)
    expect(scheduleCutoff(data, time(h).timestamp + 1)).toBe(time(h).timestamp)
  expect(scheduleCutoff(data, base + DAY)).toBe(base + DAY)
})
