import { describe, expect, it } from 'vitest'
import type { Day } from './model'
import {
  DAY,
  HOUR,
  ZONE,
  displayTime,
  formatHistoryTime,
  formatLocal,
  nextDay,
  offsetChoices,
  parseDay,
  parseInstant,
  parseLocal,
  startOfDay,
  validZone,
} from './time'

const ny = 'America/New_York'
const day = (date: string, timeZone = ZONE): Day => ({ date, timeZone, precision: 'date' })

describe('来源时区及精度', () => {
  it('上海历史截点保留分钟精度，可在不同地区显示', () => {
    const end = parseInstant('2026-11-03 13:50')
    expect(end).toEqual({
      timeZone: 'Asia/Shanghai',
      timestamp: Date.UTC(2026, 10, 3, 5, 50),
      precision: 'minute',
    })
    const start = parseInstant('2026-11-01T21:49')
    expect(end.timestamp - start.timestamp).toBe(40 * HOUR + 60_000)
    expect(displayTime(end)).toBe('2026-11-03 13:50')
    expect(formatLocal(end.timestamp)).toBe('2026-11-03T13:50:00')
    expect(formatLocal(end.timestamp, ny, 'minute')).toBe('2026-11-03T00:50')
    expect(formatHistoryTime(end, 'America/Los_Angeles')).toBe('2026-11-02T21:50')
  })

  it('保留整秒和零秒，午夜显示为 00，跨年按当地日历', () => {
    const zero = parseInstant('2027-01-01T00:00:00', 'Asia/Kathmandu')
    expect(zero.timestamp).toBe(Date.UTC(2026, 11, 31, 18, 15))
    expect(displayTime(zero)).toBe('2027-01-01 00:00:00')
    expect(formatLocal(zero.timestamp - 1, zero.timeZone)).toBe('2026-12-31T23:59:59')
    expect(parseInstant('2024-02-29 23:59:59', 'UTC').timestamp).toBe(
      Date.UTC(2024, 2, 1) - 1000,
    )
    expect(formatLocal(0, 'UTC')).toBe('1970-01-01T00:00:00')
    expect(displayTime(parseInstant('0099-01-01T00:00', 'UTC'))).toBe('0099-01-01 00:00')
  })

  it('CSV 中的显式偏移独立于显示时区，人工填写还要核对所选时区', () => {
    const utc = parseInstant('2026-12-31T16:00:09Z')
    expect(displayTime(utc)).toBe('2027-01-01 00:00:09')
    expect(parseInstant('2026-12-31T12:30:09-03:30')).toEqual(utc)
    expect(parseLocal('2027-01-01T00:00:09+08:00')).toEqual(utc)
    expect(() => parseLocal('2027-01-01T00:00:09-08:00')).toThrow(/时区/)
  })

  it.each(['', 'Japan/Unknown', '+08:00', ' Asia/Shanghai ', 'local'])(
    '无效时区 %j 不回落到设备设置',
    (zone) => {
      expect(validZone(zone)).toBe(false)
      expect(() => parseInstant('2026-12-31T09:00Z', zone)).toThrow(/时区/)
      expect(() => formatLocal(0, zone)).toThrow(/时区/)
    },
  )

  it('支持 UTC 及带符号的 IANA 地名', () => {
    expect(validZone('UTC')).toBe(true)
    expect(validZone('Etc/GMT+8')).toBe(true)
    expect(formatLocal(0, 'Etc/GMT+8')).toBe('1969-12-31T16:00:00')
  })

  it.each([
    '2026-10-19',
    '2026-02-29 09:00',
    '0000-01-01T00:00',
    '2026-04-31T12:00Z',
    '2026-10-19T24:00',
    '2026-10-19T10:60',
    '2026-10-19T09:00:60',
    '2026-10-19T09:00:00.123Z',
    '2026-10-19T09:00-24:00',
    '2026-10-19T09:00+06:60',
    '2026-10-19T09:00Z 注释',
  ])('不接受无法精确还原的时间 %s', (input) => {
    expect(() => parseInstant(input)).toThrow(/时间|日期|偏移/)
  })

  it('ISO 的零毫秒可无损读取，跨时区超出四位年份时拒绝入档', () => {
    expect(parseInstant('2026-12-08T02:02:00.000Z')).toEqual(
      parseInstant('2026-12-08T10:02:00+0800'),
    )
    expect(() => parseInstant('0001-01-01T00:00+14:00', 'UTC')).toThrow(/年份/)
    expect(() => parseInstant('9999-12-31T23:59-11:00', 'UTC')).toThrow(/年份/)
  })

  it('早期含秒的历史时区偏移不会产生未按整分对齐的分钟记录', () => {
    const old = parseInstant('1800-01-01T00:00:00')
    expect(old.timestamp % 1000 === 0).toBe(true)
    expect(displayTime(old)).toBe('1800-01-01 00:00:00')
    expect(() => parseInstant('1800-01-01T00:00')).toThrow(/秒/)
  })

  it('拒绝超出可显示范围的时刻', () => {
    for (const at of [NaN, Infinity, Number.MAX_SAFE_INTEGER]) {
      expect(() => formatLocal(at)).toThrow(/时间/)
    }
  })
})

describe('缺失时刻与重叠时刻', () => {
  it('跳时前后只差一秒，跳过的时分没有可选偏移', () => {
    const before = parseInstant('2026-03-08T01:59:59', ny)
    expect(formatLocal(before.timestamp + 1000, ny)).toBe('2026-03-08T03:00:00')
    expect(offsetChoices('2026-03-08T02:45', ny)).toEqual([])
    expect(() => parseInstant('2026-03-08T02:45', ny)).toThrow(/不存在/)
    expect(() => parseLocal('2026-03-08T02:45-05:00', ny)).toThrow(/时区|不存在/)
  })

  it('回拨两次 01:15 都能再次导入，普通时刻不加后缀', () => {
    const wall = '2026-11-01T01:15'
    expect(offsetChoices(wall, ny)).toEqual(['-04:00', '-05:00'])
    expect(() => parseInstant(wall, ny)).toThrow(/重复/)
    const first = parseLocal(wall + '-04:00', ny)
    const second = parseLocal(wall + '-05:00', ny)
    expect(second.timestamp - first.timestamp).toBe(HOUR)
    for (const row of [first, second]) {
      expect(formatLocal(row.timestamp, ny, row.precision)).toBe(wall)
      expect(parseInstant(formatHistoryTime(row), ny)).toEqual(row)
      expect(parseInstant(displayTime(row), ny)).toEqual(row)
    }
    expect(formatHistoryTime(parseInstant('2026-11-01T02:00', ny))).toBe('2026-11-01T02:00')
  })

  it('可识别半小时重叠和缺口', () => {
    const zone = 'Australia/Lord_Howe'
    expect(offsetChoices('2026-04-05T01:45:01', zone)).toEqual(['+11:00', '+10:30'])
    expect(offsetChoices('2026-04-05T01:29:59', zone)).toEqual(['+11:00'])
    expect(offsetChoices('2026-10-04T02:15', zone)).toEqual([])
    expect(offsetChoices('2026-10-04T02:30', zone)).toEqual(['+11:00'])
  })
})

describe('日期精度的范围', () => {
  it('遗忘 IV 只显示日期，范围仅作比较，原始事件不补时刻', () => {
    const event = Object.freeze(day('2026-10-19'))
    expect(displayTime(event)).toBe('2026-10-19')
    expect(startOfDay(event)).toBe(Date.UTC(2026, 9, 18, 16))
    expect(nextDay(event)).toBe(Date.UTC(2026, 9, 19, 16))
    expect(event).not.toHaveProperty('timestamp')
    expect(nextDay(day('2024-02-29')) - startOfDay(day('2024-02-29'))).toBe(DAY)
  })

  it.each([
    ['2026-03-08', ny, 23],
    ['2026-11-01', ny, 25],
    ['2026-04-05', 'Australia/Lord_Howe', 24.5],
    ['2026-10-04', 'Australia/Lord_Howe', 23.5],
  ] as const)('按 %s %s 的真实长度计算次日', (date, zone, hours) => {
    expect(nextDay(day(date, zone)) - startOfDay(day(date, zone))).toBe(hours * HOUR)
  })

  it('午夜缺失取当天第一个时刻，午夜回拨取第一次', () => {
    const spring = day('2018-11-04', 'America/Sao_Paulo')
    expect(startOfDay(spring)).toBe(Date.UTC(2018, 10, 4, 3))
    expect(nextDay(day('2018-11-03', spring.timeZone))).toBe(startOfDay(spring))
    expect(startOfDay(day('2026-11-01', 'America/Havana'))).toBe(Date.UTC(2026, 10, 1, 4))
  })

  it('跨午夜回拨后又进入前日，两个日期都要保留全部可能时刻', () => {
    const zone = 'America/St_Johns'
    const before = day('2008-11-01', zone)
    const after = day('2008-11-02', zone)
    const repeat = Date.UTC(2008, 10, 2, 2, 31)
    expect(formatLocal(repeat, zone)).toBe('2008-11-01T23:01:00')
    expect(startOfDay(after)).toBe(repeat - 60_000)
    expect(nextDay(before)).toBe(repeat + 59 * 60_000)
    expect(formatLocal(nextDay(before), zone)).toBe('2008-11-02T00:00:00')
  })

  it('整日缺失或无效日历日期拒绝用邻日替代，缺日前一日仍能截止', () => {
    const apia = 'Pacific/Apia'
    expect(nextDay(day('2011-12-29', apia))).toBe(startOfDay(day('2011-12-31', apia)))
    const skipped = day('2011-12-30', apia)
    expect(startOfDay(skipped)).toBe(Date.UTC(2011, 11, 30, 10))
    expect(nextDay(skipped)).toBe(startOfDay(skipped))
    expect(() => parseDay(skipped.date, apia)).toThrow(/日期/)
    expect(parseDay('2011-12-31', apia)).toEqual(day('2011-12-31', apia))
    for (const event of [day('2026-02-29'), day('2026-02-1')]) {
      expect(() => parseDay(event.date)).toThrow(/日期/)
      expect(() => startOfDay(event)).toThrow(/日期/)
      expect(() => nextDay(event)).toThrow(/日期/)
    }
  })
})
