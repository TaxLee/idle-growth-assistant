import { test, expect } from 'vitest'
import { DAY, HOUR, ZONE } from '../time'
import { windows, offsets, legal } from './calendar'

test('跨午夜窗口可在右边界完成，但迟 1 毫秒或再转无成长均不合法', () => {
  const at = Date.parse('2026-12-01T10:00:00+08:00')
  const spans = windows(at, 2 * DAY, ZONE, { start: '23:15', end: '01:30' })
  expect(spans[0]).toEqual({ start: 13.25 * HOUR, end: 15.5 * HOUR })
  expect(legal([14.5 * HOUR], spans, HOUR)).toBe(true)
  expect(legal([14.5 * HOUR + 1], spans, HOUR)).toBe(false)
  expect(legal([13.25 * HOUR, 14.25 * HOUR], spans, HOUR)).toBe(false)
  expect(legal([13.25 * HOUR, 14.25 * HOUR + 1], spans, HOUR)).toBe(true)
})
test('夏令时跳时空段不补造，回拨重复的钟点两次均可用', () => {
  const zone = 'America/New_York'
  expect(
    windows(Date.parse('2026-03-08T00:00:00-05:00'), 6 * HOUR, zone, {
      start: '02:00',
      end: '02:30',
    }),
  ).toEqual([])
  expect(
    windows(Date.parse('2026-11-01T00:00:00-04:00'), 6 * HOUR, zone, {
      start: '01:10',
      end: '01:20',
    }),
  ).toEqual([
    { start: 70 * 60000, end: 80 * 60000 },
    { start: 130 * 60000, end: 140 * 60000 },
  ])
})
test('自填间隔可立即转一次，保留小数，拒绝空段与负数', () => {
  expect(offsets('0 + 0.5 + 2')).toEqual([0, DAY / 2, 2.5 * DAY])
  expect(offsets('0, 0.5，2')).toEqual([0, DAY / 2, 2.5 * DAY])
  expect(() => offsets('0.5，，1')).toThrow()
  for (const invalid of ['+1', '-1', '0+0', '3+', '3++2', 'Infinity'])
    expect(() => offsets(invalid)).toThrow()
})
