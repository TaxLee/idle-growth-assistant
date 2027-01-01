import { expect, it } from 'vitest'
import {
  elapsed,
  levelText,
  moment,
  rateText,
  differenceText,
  elapsedTarget,
} from './presentation'
import { HOUR } from '../../domain/time'

it('首个时刻的预测用约数，完整实测保留精度', () => {
  expect(levelText('6450133', true)).toBe('约 645 万级')
  expect(levelText('6450133', false)).toBe('6,450,133 级')
  expect(levelText('9007199254740993', false)).toBe('9,007,199,254,740,993 级')
  expect(rateText(78.7628, true)).toBe('约 79 AA/天')
  expect(rateText(78.7628, false)).toBe('78.7628 AA/天')
  expect(rateText(108.4231076, false)).toBe('108.423 AA/天')
})

it('短时间不显示零等待，长时间降低精度，时刻保留档位时区和重复偏移', () => {
  expect(elapsed(0)).toBe('0 小时')
  expect(elapsed(500)).toMatch(/不到 1 分钟/)
  expect(elapsed(7.796 * HOUR)).toBe('约 7.8 小时')
  expect(elapsed(43.6 * 24 * HOUR, true)).toBe('约 44 天')
  expect(moment(Date.parse('2026-11-01T06:30Z'), 'America/New_York')).toBe(
    '2026-11-01 01:30-05:00',
  )
  expect(moment(Date.parse('2026-11-01T06:30:30Z'), 'Asia/Shanghai')).toBe(
    '2026-11-01 14:30:30',
  )
})

it('目标时刻已到需要实测，已确认达标与零时长回查除外', () => {
  expect(elapsedTarget(100, 200, 200)).toBe(true)
  expect(elapsedTarget(100, 199, 200)).toBe(false)
  expect(elapsedTarget(100, 200, 100)).toBe(false)
  expect(elapsedTarget(100, 200, undefined)).toBe(false)
})

it('对账使用有方向的大整数差额，明确读数性质', () => {
  expect(differenceText('实测', '9007199254740993')).toBe(
    '实测比预测高 9,007,199,254,740,993 级',
  )
  expect(differenceText('插值', '-10003')).toBe('插值比预测低 10,003 级')
  expect(differenceText('实测', '0')).toContain('一致')
})

it('达标时刻近看分、远看日，避免把条件估计精确到秒', async () => {
  const { arrival } = await import('./presentation')
  const end = Date.parse('2026-12-10T09:44:03+08:00')
  expect(arrival(end, end - 300_000, 'Asia/Shanghai')).toBe('2026-12-10 09:44 左右')
  expect(arrival(end, end - 6 * HOUR, 'Asia/Shanghai')).toBe('2026-12-10 09 时左右')
  expect(arrival(end, end - 3 * 24 * HOUR, 'Asia/Shanghai')).toBe('2026-12-10 左右')
})
