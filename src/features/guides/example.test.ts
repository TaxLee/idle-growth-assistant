import { expect, it } from 'vitest'
import { authorTimeline } from './example'

it('只使用指定北京时间之前的教学实测，保留原文顺序和日期事件', async () => {
  const line = await authorTimeline()
  expect(line.asOf).toBe(Date.UTC(2026, 11, 8, 2, 2))
  expect(line.points).toHaveLength(335)
  expect(line.rounds).toHaveLength(17)
  expect(line.latest).toMatchObject({
    level: '12904900',
    power: 2149136156304649000000n,
    at: line.asOf,
    realm: '遗忘 IV',
  })
  expect(line.current?.start).toBe(Date.UTC(2026, 11, 2, 1, 27))
  expect(line.current?.points).toHaveLength(14)
  expect(
    line.points.filter((p) => p.sequence === 4).map((p) => p.observation?.sourceLine),
  ).toEqual([531, 402])
  expect(line.mistakes).toEqual([])
})

it('重新打开教程不会沿用上个窗口的可变状态', async () => {
  const line = await authorTimeline()
  line.points.length = 0
  const again = await authorTimeline()
  expect(again.points).toHaveLength(335)
  expect(again.current).not.toBe(line.current)
})
