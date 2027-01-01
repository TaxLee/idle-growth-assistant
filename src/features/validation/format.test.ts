import { expect, it } from 'vitest'
import { clock, minutes, percent } from './format'
it('缺值、零误差和毫秒级提前或延后不会混同', () => {
  expect([null, 0, 1, -1, 60000, -60000].map((ms) => minutes(ms, true))).toEqual([
    '—',
    '0.00',
    '晚 <0.01',
    '早 <0.01',
    '晚 1.00',
    '早 1.00',
  ])
  expect([null, 0, 0.875, 1].map(percent)).toEqual(['—', '0.0%', '87.5%', '100.0%'])
})
it('用本档时区显示记录，包括夏令时折叠，极远预测不会让报告崩溃', () => {
  expect(clock(Date.parse('2026-11-01T09:00:00Z'), 'America/Los_Angeles')).toBe(
    '2026-11-01 01:00:00-08:00',
  )
  expect(clock(8.64e15, 'Asia/Shanghai')).toMatch(/超出/)
})
