import { expect, test } from 'vitest'
import historyText from '../../fixtures/level_history_2026.txt?raw'
import { previewImport } from '../import/records'
import { historyAt } from '../domain/timeline'
import type { Observation, HistoryEvent } from '../domain/history'
import { compareLastRounds } from './roundComparison'

const hour = 3600000
function obs(
  id: string,
  hours: number,
  level: string,
  sequence = 0,
): Observation {
  return {
    id,
    level,
    sequence,
    source: 'manual',
    time: { precision: 'second', timestamp: hours * hour, timeZone: 'UTC' },
  }
}
const first = obs('a', 0, '1'),
  next = obs('b', 12, '1')
const samples = [
  first,
  obs('left', 2, '2'),
  obs('right', 4, '4'),
  next,
  obs('latest', 15, '5'),
]
function compare(
  rows: Observation[],
  events: HistoryEvent[] = [],
  asOf = 30 * hour,
) {
  return compareLastRounds(historyAt(rows, events, asOf))
}
test('只用本轮末次观测对齐上一轮龄，两侧以理论神力插值再取整', () => {
  const result = compare(samples)
  expect(result).toMatchObject({
    age: 3 * hour,
    current: { level: '5' },
    previous: { source: '插值', level: 3n },
    difference: 2n,
  })
  expect(result?.evidence.map((p) => p.row.id)).toEqual(['left', 'right'])
  expect(compare(samples, [], 14 * hour)).toMatchObject({
    age: 0,
    difference: 0n,
  })
})
test('同刻按源顺序取末条，超大整数可精确比较高低及持平', () => {
  const level = '900719925474099311'
  const rows = [first, obs('c', 3, '5'), obs('d', 3, level, 1), next]
  expect(compare([...rows, obs('e', 15, '900719925474099310')])).toMatchObject({
    previous: { source: '实测', level: BigInt(level) },
    difference: -1n,
  })
  expect(compare([...rows, obs('e', 15, level)])?.difference).toBe(0n)
})
test('缺起点、不在上轮覆盖范围、跨环境或下降时保留来源而不报差值', () => {
  expect(compare([obs('partial', 0, '7'), next])).toMatchObject({
    reason: '上轮转生时刻未记录。',
  })
  expect(
    compare([first, next, obs('late', 18, '8')])?.difference,
  ).toBeUndefined()
  expect(
    compare([
      first,
      obs('higher', 2, '7'),
      obs('decline', 4, '4'),
      ...samples.slice(3),
    ])?.difference,
  ).toBeUndefined()
  const change: HistoryEvent = {
    ...obs('upgrade', 3, '2'),
    type: 'upgrade',
    upgradeName: '攻击',
  }
  const blocked = compare(samples, [change])
  expect(blocked?.difference).toBeUndefined()
  expect(blocked?.evidence.map((p) => p.row.id)).toEqual(['left', 'right'])
  expect(
    compare([
      first,
      obs('old', 2, '2'),
      next,
      obs('another', 20, '1'),
      obs('fresh', 22, '2'),
    ])?.difference,
  ).toBeUndefined()
})
test('单独转生生成的等级标明转生起点，配对的等级记录保留实测来源', () => {
  const rebirth: HistoryEvent = { ...next, id: 'reset', type: 'rebirth' }
  expect(compare([first], [rebirth])?.currentSource).toBe('转生起点')
  expect(
    compare([first, next], [{ ...rebirth, sequence: 1 }])?.currentSource,
  ).toBe('实测')
})
test('真实历史在 12 月 9 日末次记录与紧邻上轮相同轮龄比较', async () => {
  const parsed = await previewImport(historyText, {
    format: 'txt',
    includeKnownRealmChange: true,
  })
  const result = compare(
    parsed.observations,
    parsed.events,
    Date.parse('2026-12-09T15:45:00+08:00'),
  )
  expect(result).toMatchObject({
    age: (7 * 24 * 60 + 6 * 60 + 18) * 60000,
    current: { level: '13797260' },
    previous: { source: '插值', level: 12741209n },
    difference: 1056051n,
  })
})

test('日期级换境和实测面板变化阻断插值，同轮龄的原始读数仍可展示', () => {
  const realm: HistoryEvent = {
    id: 'day',
    source: 'manual',
    sequence: 0,
    time: { precision: 'date', date: '1970-01-01', timeZone: 'UTC' },
    type: 'realm_change',
    realmName: '遗忘 IV',
  }
  expect(compare(samples, [realm])?.difference).toBeUndefined()
  const changed = samples.map((row, i) =>
    i === 1 || i === 2 ? { ...row, observedPanel: { attack: String(i) } } : row,
  )
  expect(compare(changed)?.reason).toContain('属性面板不同')
  const exact = compare([...changed, obs('next-exact', 16, '9')], [realm])
  expect(exact).toMatchObject({
    difference: 5n,
    previous: { level: 4n, source: '实测' },
  })
})
