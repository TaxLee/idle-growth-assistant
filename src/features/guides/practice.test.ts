import { expect, it } from 'vitest'
import { exercise, levelText } from './practice'

it('两笔练习共用成长战报算法，展示精确增量与剩余等级', () => {
  const result = exercise('９８０，０００')
  expect(result).toMatchObject({
    gain: 160000n,
    hourly: 80000n,
    powerGain: 389824000000000000n,
    remaining: 20000n,
  })
  expect(levelText(160000n)).toBe('16 万级')
  expect(levelText(160001n)).toBe('160,001 级')
  expect(exercise('1000000')).toMatchObject({ remaining: 0n, crossed: 1000000n })
})

it('不跨轮测速，不把下降和未填等级当成普通增长', () => {
  expect(exercise('1').gain).toBeUndefined()
  expect(exercise('819999').kind).toBe('decline')
  expect(exercise('820000').hourly).toBeUndefined()
  expect(() => exercise('')).toThrow()
  expect(() => exercise('0')).toThrow()
  expect(() => exercise('1.3')).toThrow()
})
