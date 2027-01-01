import { describe, expect, it } from 'vitest'
import source from '../../fixtures/level_history_2026.txt?raw'
import oracle from '../../fixtures/power_regression.json'
import {
  cube,
  formatPower,
  grouped,
  integerCubeRoot,
  minimumLevel,
  parseLevel,
  parsePower,
  powerUnits,
} from './power'

// The source can contain more than one observation at the same minute.
const readings: { time: string; level: string }[] = []
let day = ''
for (const line of source.split(/\r?\n/)) {
  if (/^\d{4}\.\d\d\.\d\d$/.test(line)) day = line
  const match = /^(\d\d:\d\d)\s+(\d+)级?\s*$/.exec(line)
  if (match) readings.push({ time: day + ' ' + match[1], level: match[2] })
}

describe('精确等级和理论神力', () => {
  it.each(oracle.cases)('$id 对照独立计算与记录原文', ({ level, powerRaw, observedAt }) => {
    if (observedAt) expect(readings).toContainEqual({ time: observedAt, level })
    expect(cube(level).toString()).toBe(powerRaw)
    expect(integerCubeRoot(BigInt(powerRaw))).toBe(BigInt(level))
    expect(minimumLevel(BigInt(powerRaw))).toBe(BigInt(level))
  })

  it('截至 12 月 10 日 10:22 的全部实测均可从完整单位值精确还原', () => {
    const history = readings.filter(({ time }) => time <= '2026.12.10 10:22')
    expect(history).toHaveLength(341)
    for (const { level } of history) {
      const raw = cube(level)
      expect(parsePower(formatPower(raw, 93))).toBe(raw)
      expect(integerCubeRoot(raw - 1n)).toBe(BigInt(level) - 1n)
      expect(minimumLevel(raw + 1n)).toBe(BigInt(level) + 1n)
    }
  })

  it('录入可带全角数字、千分位和级字，序列化不损失个位', () => {
    const level = parseLevel(' ９，００７，１９９，２５４，７４０，９９３ 级 ')
    expect(level).toBe(9_007_199_254_740_993n)
    expect(grouped(level.toString())).toBe('9,007,199,254,740,993')
    expect(cube(level).toString()).toBe('730750818665451702490757660178213618792745926657')
    expect(parseLevel('00012')).toBe(12n)
    expect(parseLevel('9'.repeat(256))).toBe(10n ** 256n - 1n)
  })

  it('拒绝零、非十进制整数、错误分组和超过 256 位的表单输入', () => {
    for (const value of [
      '',
      '级',
      '０',
      '0,000',
      '1 2',
      '1,00',
      '12,3456',
      '1e2',
      '1.0',
      '0xff',
      '1²',
      '1\n2',
      '1'.repeat(257),
      0n,
      -1n,
    ]) {
      expect(() => cube(value)).toThrow(RangeError)
    }
  })

  it('超过 21 位的理论神力在分组和完整单位换算中不丢失末位', () => {
    const raw = cube('9'.repeat(256))
    expect(grouped(raw).replaceAll(',', '')).toBe(raw.toString())
    expect(grouped(raw.toString())).toBe(grouped(raw))
    expect(parsePower(formatPower(raw, 93))).toBe(raw)
  })

  it('整立方上下的还原等级与最低达标等级分别取整', () => {
    const targets = [
      1n,
      12n,
      999_999n,
      1_000_000n,
      10_000_000n,
      2n ** 60n + 7n,
      10n ** 256n - 1n,
    ]
    for (const level of targets) {
      const raw = level * level * level
      expect([raw - 1n, raw, raw + 1n].map(integerCubeRoot)).toEqual([level - 1n, level, level])
      expect([raw - 1n, raw, raw + 1n].map(minimumLevel)).toEqual([level, level, level + 1n])
    }
    expect(() => minimumLevel(-1n)).toThrow(RangeError)
    expect(() => integerCubeRoot(-1n)).toThrow(RangeError)
  })
})

describe('单位和展示', () => {
  it('游戏倍率从百万开始，逐档验证至 ZZ，边界下方不提前更换单位', () => {
    expect(powerUnits.join(' ')).toBe(
      'K M B T AA BB CC DD EE FF GG HH II JJ KK LL MM NN OO PP QQ RR SS TT UU VV WW XX YY ZZ',
    )
    let boundary = 1_000_000n
    for (const unit of powerUnits) {
      const places = boundary.toString().length - 1
      expect(parsePower('1', unit)).toBe(boundary)
      expect(parsePower('0.' + '9'.repeat(places) + unit)).toBe(boundary - 1n)
      expect(formatPower(boundary - 1n)).not.toMatch(new RegExp(' ' + unit + '$'))
      expect(formatPower(boundary)).toBe('1.000 ' + unit)
      expect(parsePower(formatPower(boundary + 1n, places))).toBe(boundary + 1n)
      boundary *= 1000n
    }
    expect(parsePower('1 ZZ')).toBe(10n ** 93n)
    expect(formatPower(10n ** 96n)).toBe('1,000.000 ZZ')
  })

  it('单位单列或随数字输入，允许等值写法和多余的末位零', () => {
    expect(parsePower('1.000000000000000001 AA')).toBe(10n ** 18n + 1n)
    expect(parsePower('１，０００．０ Ｔ')).toBe(BigInt(oracle.aaDivisorRaw))
    expect(parsePower('1', 'T')).toBe(BigInt(oracle.tDivisorRaw))
    expect(parsePower('0.0000010', 'K')).toBe(1n)
    expect(parsePower('0')).toBe(0n)
    expect(parsePower('1,000', '')).toBe(1000n)
    expect(parsePower('512 AA')).toBe(cube('8,000,000'))
  })

  it('未知、矛盾或无法整除为原始神力的输入会提示错误', () => {
    for (const value of [
      '',
      'K',
      '1 AB',
      '1 AAA',
      '-1',
      '1e6',
      '0.7',
      '1.2.3',
      '0.0000001 K',
      '12,34 AA',
    ]) {
      expect(() => parsePower(value)).toThrow(RangeError)
    }
    expect(() => parsePower('1', 'AB')).toThrow(/单位/)
    expect(() => parsePower('1 AA', 'T')).toThrow(/单位/)
    expect(() => parsePower('1 AA', '')).toThrow(/单位/)
  })

  it('显示才四舍五入，保留符号、指定小数位和原始小额', () => {
    expect(formatPower('180780473172831077125', 9)).toBe('180.780473173 AA')
    expect(formatPower(999_999n)).toBe('999,999')
    expect(formatPower(1_234_499n)).toBe('1.234 K')
    expect(formatPower(1_234_500n)).toBe('1.235 K')
    expect(formatPower(-1_500_000n, 0)).toBe('-2 K')
    expect(formatPower('-1234')).toBe('-1,234')
    expect(grouped(1234.5)).toBe('1,234.5')
    expect(grouped('9007199254740993000.0050')).toBe('9,007,199,254,740,993,000.0050')
    for (const precision of [-1, NaN, 0.5, Infinity])
      expect(() => formatPower(1n, precision)).toThrow(RangeError)
  })
})
