import { expect, test } from 'vitest'
import regression from '../../fixtures/power_regression.json'
import {
  integerCubeRoot,
  parseGamePower,
  parseLevel,
  powerUnits,
} from './power'
import { formatGamePower } from '../format/scenarioPower'

test('UNIT-01/02 全单位表的精确换算与展示', () => {
  expect(parseGamePower('1 AA')).toBe(parseGamePower('1000 T'))
  expect(parseGamePower('512 AA')).toBe(8_000_000n ** 3n)
  expect(parseGamePower('1 ZZ')).toBe(10n ** 93n)
  expect(parseGamePower('0.000001 K')).toBe(1n)
  expect(formatGamePower(999_999n)).toBe('999,999')
  const names = [
    'K',
    'M',
    'B',
    'T',
    ...Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ', (letter) => letter.repeat(2)),
  ]
  expect([...powerUnits.keys()]).toEqual(['', ...names])
  for (const [i, unit] of names.entries()) {
    const exponent = 6 + 3 * i
    const boundary = 10n ** BigInt(exponent)
    expect(parseGamePower('0.' + '9'.repeat(exponent) + unit)).toBe(
      boundary - 1n,
    )
    expect(parseGamePower('1 ' + unit)).toBe(boundary)
    const above = '1.' + '0'.repeat(exponent - 1) + '1'
    expect(parseGamePower(above + unit)).toBe(boundary + 1n)
    expect(formatGamePower(boundary + 1n, exponent)).toBe(above + ' ' + unit)
    expect(formatGamePower(boundary)).toBe('1.000 ' + unit)
    expect(formatGamePower(boundary - 1n).endsWith(' ' + unit)).toBe(false)
  }
  for (const invalid of ['1 AB', '-1 BB', '1.5', '0.0000001 K', '1e6', '']) {
    expect(() => parseGamePower(invalid)).toThrow(RangeError)
  }
})

test('UNIT-03/04 精确立方根、阈值相邻值与历史展示', () => {
  expect(formatGamePower(180780473172831077125n, 9)).toBe('180.780473173 AA')
  for (const { level, powerRaw } of regression.cases) {
    expect(integerCubeRoot(BigInt(powerRaw))).toBe(BigInt(level))
    expect(integerCubeRoot(BigInt(powerRaw) - 1n)).toBe(BigInt(level) - 1n)
  }
  const huge = 10n ** 105n + 137n
  expect(integerCubeRoot(huge ** 3n - 1n)).toBe(huge - 1n)
  expect(integerCubeRoot(huge ** 3n + 1n)).toBe(huge)
  expect(integerCubeRoot(0n)).toBe(0n)
  expect(() => integerCubeRoot(-1n)).toThrow(RangeError)
})

test('UNIT-05/06 保留大整数并校验格式及输入长度', () => {
  expect(parseLevel(' 9,007,199,254,740,993 级 ')).toBe(9007199254740993n)
  expect(parseLevel('9'.repeat(256))).toBe(BigInt('9'.repeat(256)))
  for (const invalid of [
    '0',
    '-1',
    '1.5',
    '9,99',
    '1e7',
    '??',
    '9'.repeat(257),
  ]) {
    expect(() => parseLevel(invalid)).toThrow(RangeError)
  }
})
