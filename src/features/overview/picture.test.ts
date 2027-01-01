// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest'
import { picture } from './picture'
import { HOUR } from '../../domain/time'
import { briefLevel, period, stamp } from './format'

const context = HTMLCanvasElement.prototype.getContext
afterEach(() => {
  HTMLCanvasElement.prototype.getContext = context
  vi.restoreAllMocks()
})

test('纪念图只绘制成长数据，所有类别单次编码且保持完整值', () => {
  const labels: string[] = []
  const sizing = { width: 0, height: 0 }
  const canvas = HTMLCanvasElement.prototype
  Object.defineProperty(canvas, 'getContext', {
    configurable: true,
    writable: true,
    value: () => {
      const gradient = { addColorStop: vi.fn() }
      const methods = {
        createLinearGradient: () => gradient,
        fillText: (label: string) => labels.push(label),
        measureText: (label: string) => ({ width: label.length * 35 }),
      }
      return new Proxy(methods, { get: (target, key) => Reflect.get(target, key) ?? vi.fn() })
    },
  })
  const encoder = vi.spyOn(canvas, 'toDataURL').mockImplementation(function (
    this: HTMLCanvasElement,
  ) {
    sizing.width = this.width
    sizing.height = this.height
    return 'data:image/png;base64,AAAA'
  })
  const extra = { playerName: '云中客', slot: '隐私档位', note: '私人备注', playerId: '109809' }
  const report = {
    ...extra,
    kind: '挂机战报' as const,
    round: 2,
    level: 12n,
    gain: 2n,
    hourly: 4n,
    elapsed: HOUR / 2,
    powerGain: 728n,
  }
  expect(picture(report)).toBe('data:image/png;base64,AAAA')
  picture({
    ...extra,
    kind: '转生成绩单',
    round: 1,
    elapsed: HOUR * 5,
    peak: 9000n,
    milestone: 1000n,
    milestoneElapsed: HOUR,
    records: 1,
    needsReview: false,
  })
  picture({
    ...extra,
    kind: '长期成长档案',
    days: 3,
    entries: 4,
    starts: 2,
    rounds: 3,
    recordedDays: 2,
    peak: 1000000n,
    million: 4 * HOUR,
    millionRound: 2,
  })
  expect(encoder).toHaveBeenCalledTimes(3)
  expect(sizing).toEqual({ width: 1080, height: 1350 })
  const text = labels.join(' ')
  expect(text).toMatch(/挂机战报.*728.*转生成绩单.*长期成长档案/)
  expect(text).toContain('10 级 → 12 级')
  expect(text).toContain('平均每小时 约 4 级')
  expect(text).toContain('最高里程碑 1,000 级')
  expect(text).toContain('首次记到用时 1 小时')
  expect(text).toContain('刷新里程碑最佳 1 项')
  expect(text).toContain('共 3 轮')
  expect(text).toContain('最快记到百万级 第 2 轮 · 4 小时')
  expect(text).not.toMatch(/云中客|隐私档位|私人备注|109809/)
  expect(() => picture({ ...report, level: 10n ** 99n })).toThrow(/过长/)
  encoder.mockReturnValue('data:,')
  expect(() => picture(report)).toThrow(/无法生成/)
})
test('时长和万级缩写不把未达到的等级显示为已达成', () => {
  expect(briefLevel(999999n)).toBe('999,999 级')
  expect(briefLevel(1080000n)).toBe('108 万级')
  expect(period(83_000)).toBe('1 分 23 秒')
  expect(period(HOUR / 2)).toBe('30 分钟')
  expect(period(HOUR * 11.95)).toBe('12 小时')
})

test('秋季回拨的两个本地同刻包含各自时差', () => {
  const zone = 'America/New_York'
  expect(stamp(Date.parse('2026-11-01T05:30Z'), zone)).toContain('-04:00')
  expect(stamp(Date.parse('2026-11-01T06:30Z'), zone)).toContain('-05:00')
})
