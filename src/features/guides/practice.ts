import type { Observation } from '../../domain/model'
import { grouped, parseLevel } from '../../domain/power'
import { recentGrowth } from '../../domain/reports'
import { HOUR, ZONE } from '../../domain/time'
import { timeline } from '../../domain/timeline'

export const first = 820_000n
export const goal = 1_000_000n

export function exercise(input: string) {
  const observations: Observation[] = [first, parseLevel(input)].map((value, i) => ({
    id: 'practice-' + i,
    source: 'manual',
    sequence: i,
    level: value.toString(),
    time: { timestamp: i * 2 * HOUR, precision: 'minute', timeZone: ZONE },
  }))
  const line = timeline(
    { observations, events: [], deletions: [], settings: { timeZone: ZONE } },
    2 * HOUR,
  )
  const result = recentGrowth(line, goal)
  if (!result) throw new Error('请重新填写练习等级。')
  return result
}

export function levelText(value: bigint) {
  return value !== 0n && value % 10_000n === 0n
    ? grouped(value / 10_000n) + ' 万级'
    : grouped(value) + ' 级'
}
