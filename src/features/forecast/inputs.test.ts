import { describe, expect, it } from 'vitest'
import { readInputs, selectedKind } from './inputs'

const zone = 'Asia/Shanghai'

describe('预测页面输入', () => {
  it('目标来自计算器或手填，普通查询与自定义参数隔离', () => {
    const drafts = {
      mode: 'MANUAL_SCENARIO',
      manualRate: '4',
      kind: 'time',
      hours: '2.5',
      minPairMinutes: '',
    }
    expect(readInputs('main', drafts, '9,007,199,254,740,993级', zone)).toEqual({
      query: { kind: 'level', level: '9007199254740993' },
      options: {},
    })
    expect(readInputs('query', drafts, '0', zone)).toEqual({
      query: { kind: 'hours', hours: 2.5 },
      options: {},
    })
    expect(readInputs('custom', drafts, '0', zone).options.manualRateAaPerDay).toBe(4)
    expect(() => readInputs('custom', { ...drafts, mode: 'AUTO' }, '0', zone)).toThrow(/分钟/)
    expect(() => readInputs('main', {}, '0', zone)).toThrow(/正整数/)
    expect(readInputs('main', {}, '', zone).query).toBeUndefined()
  })

  it('指定时间与神力默认查 24 小时。自定义情景沿用选中的查询类型', () => {
    expect(readInputs('query', {}, '', zone).query).toEqual({ kind: 'hours', hours: 24 })
    expect(selectedKind('query', 'level')).toBe('level')
    expect(selectedKind('custom', 'time')).toBe('time')
    expect(selectedKind('custom', 'power')).toBe('power')
    expect(selectedKind('custom', undefined)).toBe('level')
    expect(readInputs('query', { kind: 'time', hours: '0' }, '', zone).query).toEqual({
      kind: 'hours',
      hours: 0,
    })
    for (const hours of ['', '-1', '1x', 'Infinity', '0x20']) {
      expect(() => readInputs('query', { hours }, '', zone)).toThrow(/小时/)
    }
  })

  it('单位和原始神力分别精确换算，禁止双写单位和分数原值', () => {
    const request = (power: string, unit: string) =>
      readInputs('query', { kind: 'power', power, unit }, '', zone).query
    expect(request('1.000000000000000001', 'AA')).toEqual({
      kind: 'power',
      powerRaw: '1000000000000000001',
    })
    expect(request('1000000000000000001', '')).toEqual(request('1.000000000000000001', 'AA'))
    expect(() => request('1 AA', '')).toThrow()
    expect(() => request('0.0000001', 'K')).toThrow()
  })

  it('按档位时区解释日期，夏令时重复或不存在时拒绝猜测', () => {
    const at = '2026-11-01T01:30'
    const query = (zone: string, offset?: string, input = at) =>
      readInputs(
        'query',
        { kind: 'time', timeInput: 'at', at: input, offset: offset ?? '' },
        '',
        zone,
      ).query
    expect(query(zone)).toEqual({ kind: 'time', timestamp: Date.parse('2026-10-31T17:30Z') })
    expect(() => query('America/New_York')).toThrow(/重复/)
    expect(query('America/New_York', '-05:00')).toEqual({
      kind: 'time',
      timestamp: Date.parse('2026-11-01T06:30Z'),
    })
    expect(() => query('America/New_York', '', '2026-03-08T02:30')).toThrow(/不存在/)
  })

  it('自填速度、窗口和提醒阈值必须有效，旧归档的风险设置不阻断输入', () => {
    const draft = {
      mode: 'MANUAL_SCENARIO',
      manualRate: '108.4231076',
      staleHours: '1',
      windowHours: '18',
      minSpanHours: '6',
      highRiskHours: '无效',
    }
    expect(readInputs('custom', draft, '6000000', zone)).toMatchObject({
      query: { kind: 'level', level: '6000000' },
      options: {
        mode: 'MANUAL_SCENARIO',
        manualRateAaPerDay: 108.4231076,
        staleHours: 1,
        windowHours: 18,
      },
    })
    for (const invalid of [
      { manualRate: '0' },
      { manualRate: 'Infinity' },
      { staleHours: '-1' },
      { mode: 'AUTO', minSpanHours: '' },
      { mode: 'UNKNOWN' },
    ]) {
      expect(() => readInputs('custom', { ...draft, ...invalid }, '6', zone)).toThrow()
    }
  })
})

it('旧档科学记数法保留十进制手填速度的全部有效位，拒绝溢出和不完整指数', () => {
  const options = (manualRate: string) =>
    readInputs(
      'custom',
      { mode: 'MANUAL_SCENARIO', manualRate, windowHours: '4.8e1' },
      '1',
      zone,
    ).options
  expect(options('7e0').manualRateAaPerDay).toBe(7)
  expect(options('.07E+2').manualRateAaPerDay).toBe(7)
  expect(options('1.000006000012000007e0').manualRateAaPerDay).toBe('1.000006000012000007')
  expect(options('1234.5671234567891234e-6').manualRateAaPerDay).toBe(
    '0.0012345671234567891234',
  )
  expect(options('1.000006000012000007e+20').manualRateAaPerDay).toBe('100000600001200000700')
  for (const invalid of ['1e-', '-1e2', 'e9', '0e1', '1e99999999999', '1e-99999999999']) {
    expect(() => options(invalid)).toThrow(/速率/)
  }
})
