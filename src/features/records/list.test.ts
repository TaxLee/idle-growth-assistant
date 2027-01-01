import { expect, test } from 'vitest'
import { blank, type Observation } from '../../domain/model'
import { parseInstant } from '../../domain/time'
import { timeline } from '../../domain/timeline'
import { forExport, historyRows, matching, searchIndex, roundSegments } from './list'

const time = parseInstant('2026-10-19T14:20')
function row(id: string, sequence: number, level: string): Observation {
  return { id, sequence, time, level, source: 'manual' }
}
function sample() {
  const data = blank()
  data.observations = [
    row('mid', 6, '100'),
    row('one', 4, '1'),
    row('high', 2, '3000'),
    {
      ...row('later', 2, '1050000'),
      time: parseInstant('2026-10-20T00:20'),
      note: '挂机',
      observedRealm: '遗忘 IV',
      playerId: '0001',
      playerName: 'Old Cat',
    },
  ]
  data.events = [
    { id: 'solo', sequence: 7, time, source: 'manual', type: 'rebirth' },
    { id: 'paired', sequence: 3, time, source: 'manual', type: 'rebirth' },
    { id: 'realm', sequence: 5, time, source: 'manual', type: 'realm_change' },
    {
      id: 'day',
      sequence: 0,
      time: { date: '2026-10-19', precision: 'date', timeZone: 'Asia/Shanghai' },
      source: 'manual',
      type: 'realm_change',
      realmName: '甲',
    },
  ]
  return data
}
test('同刻正序，跨刻倒序，日期事件不归轮，转生在前后两轮都可核对', () => {
  const data = sample()
  const rows = historyRows(data, timeline(data, Infinity))
  const ids = (filters: Record<string, string>) =>
    matching(rows, filters).map((row) => row.fact.id)
  expect(ids({})).toEqual(['later', 'high', 'paired', 'one', 'realm', 'mid', 'solo', 'day'])
  expect(ids({ kind: 'level' })).toEqual(['later', 'high', 'one', 'mid', 'solo'])
  expect(ids({ cycle: 'cycle:one' })).toEqual(['paired', 'one', 'realm', 'mid', 'solo'])
  expect(ids({ cycle: 'cycle:high' })).toEqual(['high', 'paired'])
  expect(ids({ cycle: 'cycle:solo' })).toEqual(['later', 'solo'])
  expect(ids({ day: '2026-10-19', kind: 'realm' })).toEqual(['realm', 'day'])
  expect(ids({ kind: 'realm' })).toEqual(['later', 'realm', 'day'])
  expect(forExport(matching(rows, { kind: 'realm' })).map((row) => row.id)).toEqual(['later'])
  expect(ids({ kind: 'rebirth' })).toEqual(['paired', 'solo'])
  expect(forExport(matching(rows, { kind: 'rebirth' })).map((row) => row.id)).toEqual([
    'one',
    'solo',
  ])
  expect(forExport(rows).map((row) => row.id)).toEqual(['later', 'high', 'one', 'mid', 'solo'])
})
test('跨日跟随显示时区，检索不丢前导零，深链接独立于筛选', () => {
  const data = sample()
  data.settings.timeZone = 'UTC'
  const rows = historyRows(data, timeline(data, time.timestamp))
  const index = searchIndex(rows)
  expect(
    matching(
      rows,
      { day: '2026-10-19' },
      '１，０５０，０００ 级 OLD cat 0001 遗忘 挂机',
      index,
    ).map((row) => row.fact.id),
  ).toEqual(['later'])
  expect(matching(rows, { day: '2026-10-20' })).toHaveLength(0)
  expect(matching(rows, { kind: 'realm' }, '', index, 'later')).toEqual([rows[0]])
  expect(matching(rows, {}, '', index, 'nonexistent')).toEqual([])
})
test('日均增量按同段精确计算，零间隔、下降不测速', () => {
  const data = blank()
  data.observations = [
    row('a', 1, '1000000'),
    row('b', 2, '2000000'),
    { ...row('c', 1, '3000000'), time: parseInstant('2026-10-20T14:20') },
  ]
  const line = timeline(data, Infinity)
  expect(roundSegments(line.rounds[0], false)).toMatchObject([
    { highest: '3000000', daily: '26.000 AA/天' },
  ])
  expect(roundSegments(line.rounds[0], true)[0].daily).toBeUndefined()
  data.observations.pop()
  expect(roundSegments(timeline(data, Infinity).rounds[0], false)[0].daily).toBeUndefined()
  data.observations.push({ ...row('c', 1, '1300000'), time: parseInstant('2026-10-20T14:20') })
  expect(
    roundSegments(timeline(data, Infinity).rounds[0], false).every((part) => !part.daily),
  ).toBe(true)
})

test('完整历史保持全部可编辑，轮次筛选只显示当天已发生的记录', async () => {
  const [{ default: source }, { parseText }] = await Promise.all([
    import('../../../fixtures/level_history_2026.txt?raw'),
    import('../../domain/text'),
  ])
  const data = blank()
  data.observations = (await parseText(source, 'txt', data.settings.timeZone)).rows
  const slice = timeline(data, parseInstant('2026-12-08T10:02').timestamp)
  const rows = historyRows(data, slice)
  const initial = slice.current?.points[0]
  expect(rows).toHaveLength(341)
  expect(matching(rows, { cycle: 'cycle:' + initial?.id })).toHaveLength(14)
  expect(rows.filter((row) => row.round)).toHaveLength(335)
  expect(
    matching(rows, { day: '2026-08-24' })
      .filter((row) => row.at === parseInstant('2026-08-24T02:33').timestamp)
      .map((row) => row.level?.level),
  ).toEqual(['4517809', '1'])
  const end = timeline(data, parseInstant('2026-12-10T10:22').timestamp)
  const all = historyRows(data, end)
  expect(all[0].fact.id).toBe(end.mistakes[0].to.id)
  expect(matching(all, { kind: 'rebirth' })).toHaveLength(17)
  expect(forExport(all)).toHaveLength(341)
})

test('未来转生不进入已知轮次，但筛选导出仍与同刻 1 级配成一条', () => {
  const data = blank()
  data.observations = [row('one', 4, '1')]
  data.events = [{ id: 'pair', source: 'manual', type: 'rebirth', time, sequence: 2 }]
  const indexed = historyRows(data, timeline(data, time.timestamp - 1))
  expect(indexed.map((item) => item.round)).toEqual([undefined, undefined])
  expect(forExport(indexed).map((item) => item.id)).toEqual(['one'])
  expect(matching(indexed, { kind: 'rebirth' }).map((item) => item.fact.id)).toEqual(['pair'])
})
test('午夜观测排序与仅日期事件分开，不能将日期级事件插入同刻顺序', () => {
  const data = blank()
  const midnight = parseInstant('2026-10-19T00:00')
  data.observations = [
    { ...row('one', 4, '1'), time: midnight },
    { ...row('high', 2, '500'), time: midnight },
  ]
  data.events = [
    {
      id: 'day',
      time: { date: '2026-10-19', precision: 'date', timeZone: 'Asia/Shanghai' },
      type: 'version_change',
      gameVersion: '1',
      sequence: 2,
      source: 'manual',
    },
  ]
  const indexed = historyRows(data, timeline(data, time.timestamp))
  expect(indexed.map((item) => item.fact.id)).toEqual(['high', 'one', 'day'])
  expect(indexed[2].earlier).toBeUndefined()
  expect(indexed[2].later).toBeUndefined()
})
