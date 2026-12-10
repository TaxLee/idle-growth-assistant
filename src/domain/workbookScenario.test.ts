import { describe, expect, it } from 'vitest'
import {
  calculateWorkbookScenario,
  experienceTarget,
  workbookExperienceRate,
  recommendedExperienceRange,
  workbookExample,
  workbookAttributeQuote,
} from './workbookScenario'
import {
  formatScenarioPower,
  formatWorkbookDailyRate,
} from '../format/scenarioPower'

describe('收益计算器属性收益估算', () => {
  it('复现两张工作表的已保存算例', () => {
    const result = calculateWorkbookScenario(workbookExample)
    // 隐藏数值!A2:A7 的保存值以千原始神力为一单位。
    expect(result.costs).toEqual([
      3782237852640000000000n,
      694193601600000000000n,
      694193601600000000000n,
      694193601600000000000n,
      508078002000000000000n,
    ])
    expect(result.totalRaw).toBe(6372896659440000000000n)
    expect(formatScenarioPower(result.powerRaw)).toBe('2.001 BB')
    expect(formatScenarioPower(result.totalRaw)).toBe('6.373 BB')
    expect(result.targetContinuous).toBeCloseTo(18540109.382606, 6)
    expect(result.physicalCurrent).toBe(20250)
    expect(result.physicalTarget).toBeCloseTo(165006973505.193, 2)
    expect(result.minimumLevel).toBe(18540110n)
    expect(result.remainingDays).toBeCloseTo(13.5728029113556, 10)
    expect(result.totalDays).toBeCloseTo(19.2139140224608, 10)
    expect(result.finishAt).toBeCloseTo(
      Date.parse('2026-12-21T14:35:02.172+08:00'),
      -1,
    )
    expect(result.currentPerDay?.toFixed(3)).toBe('354.707')
    expect(result.futurePerDay?.toFixed(3)).toBe('322.112')
    expect(result.averagePerDay?.toFixed(3)).toBe('331.681')
  })

  it('手填 D17 后只改经验预算，恢复联动后复现工作簿', () => {
    const base = calculateWorkbookScenario(workbookExample)
    const custom = calculateWorkbookScenario({
      ...workbookExample,
      experienceOverride: '23140.1',
    })
    // 独立代入隐藏数值 A2 的平方和差。
    const sum = (x: number) => (x * (x + 1) * (2 * x + 1)) / 6
    expect(Number(custom.costs[0]) / 1e18).toBeCloseTo(
      (sum(23140.1 / 2) - sum(16900 / 2)) * 1.2e-8,
      10,
    )
    expect(custom.costs.slice(1)).toEqual(base.costs.slice(1))
    expect(custom.remainingDays).toBeGreaterThan(base.remainingDays)
  })

  it('改写 D4 后时间与日均使用手填等级，C24 与 D22 保留属性预算引用', () => {
    const base = calculateWorkbookScenario(workbookExample)
    const result = calculateWorkbookScenario({
      ...workbookExample,
      levelOverride: '20000000',
    })
    expect(result.goalPowerRaw).toBe(20000000n ** 3n)
    expect(result.totalRaw).toBe(base.totalRaw)
    expect(result.physicalTarget).toBe(base.physicalTarget)
    expect(result.remainingDays).toBeCloseTo(
      ((4 / 3.8) * (20000000 ** 3.8 - 12601184 ** 3.8)) / 3 / 1440 / 57.43e21,
      10,
    )
    expect(result.averagePerDay).toBeCloseTo(8000 / result.totalDays, 10)
  })

  it('三维同值时给出玩家建议范围，保留小数并允许范围外配点', () => {
    expect(recommendedExperienceRange(['17801', '17801', '17801'])).toEqual([
      '22,251.25',
      '26,701.5',
    ])
    expect(recommendedExperienceRange(['17000', '17700', '17800'])).toBeNull()
    const custom = calculateWorkbookScenario({
      ...workbookExample,
      experienceOverride: '22251.25',
    })
    expect(custom.costs[0]).toBe(3095408374378007812500n)
    expect(
      calculateWorkbookScenario({
        ...workbookExample,
        experienceOverride: '30000',
      }).remainingDays,
    ).toBeGreaterThan(custom.remainingDays)
  })

  it('日均值按原表量级显示，低量级收益仍可读', () => {
    expect(formatWorkbookDailyRate(0.00000123)).toBe('1.230 B/天')
    expect(formatWorkbookDailyRate(0.0000000000002)).toBe(
      '200.000 千原始神力/天',
    )
    expect(formatWorkbookDailyRate(1222)).toBe('1.222 BB/天')
  })

  it('经验单位和收益只影响未来推演', () => {
    const base = calculateWorkbookScenario(workbookExample)
    const next = calculateWorkbookScenario({
      ...workbookExample,
      experienceUnit: 'DD',
      experiencePerMinute: '114.86',
    })
    expect(next.remainingDays).toBeCloseTo(base.remainingDays / 2000, 12)
    expect(next.totalRaw).toEqual(base.totalRaw)
    expect(next.currentPerDay).toEqual(base.currentPerDay)
  })

  it('经验目标保留暴击目标乘数的小数位', () => {
    expect(experienceTarget('1')).toBe('1.3')
    const next = calculateWorkbookScenario({
      ...workbookExample,
      current: ['0', '0', '0', '0', '0'],
      targets: ['0', '0', '1', '0'],
    })
    expect(next.costs[0]).toBe(4933500000n)
  })

  it('等级超出安全整数时仍精确计算，达到目标没有负 ETA', () => {
    const level = 9007199254740993n
    const result = calculateWorkbookScenario({
      ...workbookExample,
      level: String(level),
    })
    expect(result.powerRaw).toBe(level ** 3n)
    expect(result.reached).toBe(true)
    expect(result.remainingDays).toBe(0)
    expect(result.futurePerDay).toBeNull()
  })

  it('属性无需提升时保留零预算与合法的最低等级', () => {
    const result = calculateWorkbookScenario({
      ...workbookExample,
      current: ['13', '10', '10', '10', '10'],
      targets: ['10', '10', '10', '10'],
    })
    expect(result.totalRaw).toBe(0n)
    expect(result.minimumLevel).toBe(1n)
    expect(result.remainingDays).toBe(0)
  })

  it('零时长时当前日均无定义', () => {
    const result = calculateWorkbookScenario({
      ...workbookExample,
      rebirthAt: workbookExample.observedAt,
    })
    expect(result.currentPerDay).toBeNull()
    expect(result.totalDays).toBe(result.remainingDays)
  })

  it.each([
    { level: '12.5' },
    { level: '0' },
    { experiencePerMinute: '0' },
    { experiencePerMinute: '' },
    { experiencePerMinute: 'Infinity' },
    { rebirthAt: '2026-12-10T00:00' },
    { observedAt: '2026-02-30T12:00' },
    { targets: ['1', '1', '1', '1'] },
    { current: [] },
    { levelOverride: '0' },
    { levelOverride: '12.5' },
    { experienceOverride: '' },
    { experienceOverride: '18000.123' },
  ])('拒绝无效输入 %o', (changes) => {
    expect(() =>
      calculateWorkbookScenario({ ...workbookExample, ...changes }),
    ).toThrow(RangeError)
  })
})

it('收益为零且目标已达到时可直接给出达标结论', () => {
  const result = calculateWorkbookScenario({
    ...workbookExample,
    experiencePerMinute: '0',
    levelOverride: '1',
  })
  expect(result.reached).toBe(true)
  expect(result.remainingDays).toBe(0)
  expect(result.futurePerDay).toBeNull()
})

it('低等级的小额日均使用原始单位，非零增长保留有效数字', () => {
  expect(formatWorkbookDailyRate(5e-19)).toBe('0.500 原始神力/天')
  expect(formatWorkbookDailyRate(1e-23)).toBe('0.00001 原始神力/天')
})

it('逐项费用与合计同源，涨幅相对原值，支持零基数及超大整数', () => {
  const example = calculateWorkbookScenario(workbookExample)
  expect(workbookAttributeQuote('16200', '17800', 1)).toEqual({
    cost: example.costs[1],
    percent: '9.88',
  })
  expect(workbookAttributeQuote('0', '1', 1).percent).toBeUndefined()
  expect(workbookAttributeQuote('123', '123', 1)).toEqual({
    cost: 0n,
    percent: '0',
  })
  expect(workbookAttributeQuote('100', '125.25', 0).percent).toBe('25.25')
  expect(
    workbookAttributeQuote('90071992547409930', '180143985094819860', 3)
      .percent,
  ).toBe('100')
  expect(() => workbookAttributeQuote('150', '140', 2)).toThrow(/低于原值/)
})

it('初期经验单位按经验倍率换算', () => {
  expect(workbookExperienceRate('1.2', 'K')).toBe(1200)
  expect(workbookExperienceRate('92.62', 'M')).toBe(92620000)
})
