import { assert, expect, test } from 'vitest'
import levelHistory from '../../fixtures/level_history_2026.txt?raw'
import regression from '../../fixtures/power_regression.json'
import { powerFromLevel } from './power'

const historyDays = levelHistory.split(/(?=^\d{4}\.\d{2}\.\d{2}\r?$)/m)

function readObservedLevel(observedAt: string): string {
  const [date, time] = observedAt.split(' ')
  const day = historyDays.find(
    (section) => section.split(/\r?\n/, 1)[0] === date,
  )
  const record = day?.match(
    new RegExp(`^${time}[ \\t]+(\\d+)级?[ \\t]*\\r?$`, 'm'),
  )
  const level = record?.[1]
  assert(level, `历史文件缺少 ${observedAt} 的等级`)
  return level
}

test.each(regression.cases)(
  '$id 的理论神力与独立回归值完全一致',
  ({ level, powerRaw, observedAt }) => {
    const inputLevel = observedAt ? readObservedLevel(observedAt) : level
    expect(powerFromLevel(BigInt(inputLevel))).toBe(BigInt(powerRaw))
  },
)

test.each([
  { unit: 'K', level: 100n, powerRaw: 1_000_000n },
  { unit: 'M', level: 1_000n, powerRaw: 1_000_000_000n },
  { unit: 'B', level: 10_000n, powerRaw: 1_000_000_000_000n },
  { unit: 'T', level: 100_000n, powerRaw: 1_000_000_000_000_000n },
  { unit: 'BB', level: 10_000_000n, powerRaw: 1_000_000_000_000_000_000_000n },
])('等级达到 $unit 门槛时的原始神力准确', ({ level, powerRaw }) => {
  expect(powerFromLevel(level)).toBe(powerRaw)
})

test('等级超过 Number 安全整数范围时仍精确计算', () => {
  expect(powerFromLevel(9_007_199_254_740_993n)).toBe(
    730_750_818_665_451_702_490_757_660_178_213_618_792_745_926_657n,
  )
})

test.each([0n, -1n])('拒绝非正等级 %s', (level) => {
  expect(() => powerFromLevel(level)).toThrow(RangeError)
})
