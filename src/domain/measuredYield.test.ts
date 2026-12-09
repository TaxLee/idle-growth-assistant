import { expect, it } from 'vitest'
import { measuredYield } from './measuredYield'
import { calculateWorkbookScenario, workbookExample } from './workbookScenario'

it('1 级、门槛两侧和 256 位等级均按整数立方核算', () => {
  for (const level of ['1', '539', '540', '541', '9'.repeat(256)]) {
    const n = BigInt(level)
    expect(
      measuredYield(level, String(n - (n > 1n ? 1n : 0n)), '', ''),
    ).toEqual({ current: n ** 3n, gap: 0n })
  }
})
it('同段实测按原始神力增量估时，向上取整到分钟', () => {
  expect(measuredYield('2', '3', '1', '30')).toEqual({
    current: 8n,
    gap: 19n,
    gain: 7n,
    etaMinutes: 82n,
  })
  expect(measuredYield('2', '3', '2', '8').etaMinutes).toBeUndefined()
  expect(measuredYield('2', '1', '2', '8').etaMinutes).toBe(0n)
  expect(() => measuredYield('2', '', '3', '8')).toThrow('等级下降')
  expect(() => measuredYield('2', '', '1', '0')).toThrow('正整数')
  expect(() => measuredYield('2.1', '', '', '')).toThrow('正整数')
})
it('原始经验单位支持低等级小额收益，并与工作簿倍率一致', () => {
  const input = {
    ...workbookExample,
    level: '1',
    levelOverride: '2',
    experienceUnit: '原始经验' as const,
    experiencePerMinute: '1',
  }
  expect(calculateWorkbookScenario(input).remainingDays).toBeCloseTo(
    ((2 ** 3.8 - 1) * 4) / 3.8 / 3 / 1440,
    13,
  )
  expect(
    calculateWorkbookScenario({ ...input, experiencePerMinute: '1000000000' })
      .remainingDays,
  ).toEqual(
    calculateWorkbookScenario({ ...input, experienceUnit: 'B' }).remainingDays,
  )
})
