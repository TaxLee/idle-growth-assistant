import { expect, test } from 'vitest'
import regression from '../../fixtures/power_regression.json'
import { powerFromLevel } from './power'

test.each(regression.cases)(
  '$id 的理论神力与独立回归值完全一致',
  ({ level, powerRaw }) => {
    expect(powerFromLevel(BigInt(level))).toBe(BigInt(powerRaw))
  },
)

test('等级为 1 时神力原始值为 1', () => {
  expect(powerFromLevel(1n)).toBe(1n)
})

test('等级超过 Number 安全整数范围时仍精确计算', () => {
  expect(powerFromLevel(9_007_199_254_740_993n)).toBe(
    730_750_818_665_451_702_490_757_660_178_213_618_792_745_926_657n,
  )
})

test.each([0n, -1n])('拒绝非正等级 %s', (level) => {
  expect(() => powerFromLevel(level)).toThrow(RangeError)
})
