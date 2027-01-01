import { describe, expect, it } from 'vitest'
import raw from '../../fixtures/level_history_2026.txt?raw'
import independent from '../../fixtures/power_regression.json'
import { blank, type GrowthEvent, type Instant, type Observation } from './model'
import { HOUR, ZONE } from './time'
import { timeline, confirmedRealm } from './timeline'
import { parseText } from './text'
import {
  comparison,
  curveTracks,
  curveRows,
  detailPage,
  readAt,
  relativeChange,
  rateLookup,
  seek,
  sameTime,
  type Track,
} from './curves'

const time = (min: number): Instant => ({
  timestamp: min * 60000,
  precision: 'second',
  timeZone: 'UTC',
})
const change: GrowthEvent = {
  id: 'new',
  source: 'manual',
  sequence: 20,
  type: 'realm_change',
  time: time(400),
  realmName: '新秘境',
}
function history(values: [number, number | string][], events: GrowthEvent[] = []) {
  const data = blank('UTC')
  data.observations = values.map(([min, level], sequence): Observation => ({
    time: time(min),
    level: String(level),
    source: 'manual',
    sequence,
    id: 'r' + sequence,
  }))
  data.events = events
  return data
}
function tracks(values: [number, number | string][], events?: GrowthEvent[]): Track[] {
  return curveTracks(timeline(history(values, events), Number.MAX_SAFE_INTEGER))
}

describe('保留全部原始点', () => {
  it('轮龄从明确的起点开始，日期轴保留中途开始的轮和单独转生', () => {
    const rounds = tracks(
      [
        [0, 9],
        [12, 10],
        [12, 1],
        [20, 2],
        [245, 2],
      ],
      [{ id: 'reset', type: 'rebirth', source: 'manual', sequence: 5, time: time(240) }],
    )
    const dated = curveRows(rounds, false)
    expect(dated.map((r) => r.point.level)).toEqual(['9', '10', '1', '2', '1', '2'])
    expect(curveRows(rounds, true).map((r) => r.x / 60000)).toEqual([0, 8, 0, 5])
    expect(sameTime(dated, time(12).timestamp).matches.map((r) => r.point.level)).toEqual([
      '10',
      '1',
    ])
    expect(readAt(rounds[2], time(240).timestamp).source).toBe('转生起点')
    expect(readAt(rounds[1], time(12).timestamp).source).toBe('实测')
  })

  it('同刻零时长、下降和换秘境断线；同级非零时长可记零速', () => {
    const rounds = tracks(
      [
        [0, 1],
        [60, 5],
        [60, 7],
        [180, 7],
        [210, 6],
        [250, 8],
        [410, 10],
      ],
      [change],
    )
    const rows = curveRows(rounds, false)
    expect(rows.map((r) => r.span?.delta)).toEqual([
      undefined,
      124n,
      undefined,
      0n,
      undefined,
      296n,
      undefined,
    ])
    expect(readAt(rounds[0], HOUR)).toMatchObject({ level: 7n, span: undefined })
    expect(readAt(rounds[0], time(200).timestamp).power).toBeUndefined()
    expect(readAt(rounds[0], time(350).timestamp).power).toBeUndefined()
    expect(readAt(rounds[0], time(410).timestamp)).toMatchObject({ level: 10n, source: '实测' })
  })

  it('曲线超出浮点范围时保留区间精确值，区分玩家身份', () => {
    const high = '8'.repeat(244)
    const huge = curveRows(
      tracks([
        [0, 1],
        [60, high],
      ]),
      false,
    )
    expect(huge[1].span?.delta).toBe(BigInt(high) ** 3n - 1n)
    const h = history([
      [0, 1],
      [60, 3],
    ])
    h.observations[0].playerId = '001'
    h.observations[1].playerId = '1'
    const mixed = curveTracks(timeline(h, HOUR))
    expect(curveRows(mixed, false)[1].span).toBeUndefined()
    expect(readAt(mixed[0], HOUR / 2).power).toBeUndefined()
  })

  it('倒序分页不颠倒同刻来源，整页相同时刻也不跳号', () => {
    const rounds = tracks(
      Array.from({ length: 52 }, (_, i) => [i < 3 ? i : i < 48 ? 3 : i, i + 1]),
    )
    const rows = curveRows(rounds, false)
    const indices = [0, 1, 2].flatMap((page) =>
      detailPage(rows, page).map((r) => r.point.sequence),
    )
    expect(indices).toEqual([
      51,
      50,
      49,
      48,
      ...Array.from({ length: 45 }, (_, i) => i + 3),
      2,
      1,
      0,
    ])
    expect(detailPage(rows, 1)).toHaveLength(20)
  })
})

describe('只在原始理论神力上拟合', () => {
  it('不同转生时刻按轮龄对齐，增速按实际间隔交叉相乘', () => {
    const [a, b] = tracks([
      [13, 1],
      [133, 3],
      [300, 1],
      [420, 5],
      [600, 6],
    ])
    const values = comparison(b, a, 1)
    expect(values.reading).toMatchObject({ source: '段内拟合', power: 63n, level: 3n })
    expect(values.change).toEqual({ level: '+50%', power: '+350%', rate: '+376.92%' })
    expect(comparison(a, b, 1).change.level).toEqual('−33.33%')
    expect(comparison(a, b, 2).reading).toMatchObject({
      level: 3n,
      source: '实测',
      span: { delta: 26n },
    })
    expect(comparison(a, b, 3).reading.power).toBeUndefined()
    expect(comparison(a, b, 0).reading.span).toBeUndefined()
    expect(relativeChange(0n, 0n)).toBe('基准为 0')
    expect(relativeChange(10n ** 200n, 10n ** 200n)).toBe('0%')
    expect(relativeChange(202n, 1n)).toBe('+20,100%')
    expect(relativeChange(19999n, 20000n)).toBe('−0.01%')
    expect(relativeChange(10000001n, 10000000n)).toBe('+<0.01%')
    expect(relativeChange(9999999n, 10000000n)).toBe('−<0.01%')
  })
  it('整点按毫秒向下取整，不先对等级求平均', () => {
    const [t] = tracks([
      [0, 2],
      [130, 4],
    ])
    expect(readAt(t, HOUR)).toMatchObject({ level: 3n, power: 33n, source: '段内拟合' })
    expect(readAt(t, -1).level).toBeUndefined()
    expect(readAt(t, NaN).level).toBeUndefined()
    expect(readAt(t, time(131).timestamp).level).toBeUndefined()
  })
  it('恰好降速三成，仅排除末段拟合与轮龄比较，保留末点定时实测和增速', () => {
    const [t] = tracks([
      [0, 1],
      [49, 2],
      [239, 3],
    ])
    expect(readAt(t, HOUR).source).toBe('末段降速已排除')
    expect(readAt(t, time(239).timestamp).source).toBe('实测')
    expect(comparison(t, t, 239 / 60).reading.source).toBe('末段降速已排除')
    expect(curveRows([t], true).at(-1)?.span?.delta).toBe(19n)
    const [longer] = tracks([
      [0, 1],
      [49, 2],
      [239, 3],
      [240, 4],
    ])
    expect(readAt(longer, HOUR).power).toBe(9n)
  })
  it('有待核对的等级下降时保留实测与增速，暂停该轮包括较早时刻的全部差值', () => {
    const [base, dubious, other] = tracks([
      [0, 1],
      [60, 11],
      [120, 15],
      [180, 20],
      [240, 1],
      [300, 10],
      [360, 8],
      [420, 12],
      [480, 1],
      [540, 9],
      [600, 16],
      [660, 21],
    ])
    expect(dubious.declineId).toBe('r6')
    expect(comparison(dubious, base, 3)).toMatchObject({
      reading: { level: 12n, power: 1728n, span: { delta: 1216n } },
      change: {},
    })
    expect(comparison(dubious, base, 1).change).toEqual({})
    expect(comparison(other, dubious, 3).change).toEqual({})
    expect(comparison(other, base, 3).change.level).toBe('+5%')
  })
})

describe('游标在真实时刻和额外锚点之间定位', () => {
  it('多轮增速重叠时分别命中各自区间，共用端点优先刚结束的区间', () => {
    const rounds = tracks([
      [0, 1],
      [60, 3],
      [600, 20],
      [720, 1],
      [960, 10],
      [1080, 12],
    ])
    const rows = curveRows(rounds, true).filter((r) => r.span)
    const hit = rateLookup(rows, true)
    expect(hit(0).matches.map((r) => r.point.level)).toEqual(['3', '10'])
    expect(hit(HOUR).matches.map((r) => r.point.level)).toEqual(['3', '10'])
    expect(hit(4 * HOUR).matches.map((r) => r.point.level)).toEqual(['20', '10'])
    expect(hit(5 * HOUR, 1)).toEqual({ total: 2, matches: [rows[1]] })
    expect(hit(8 * HOUR).matches.map((r) => r.point.level)).toEqual(['20'])
    expect(hit(11 * HOUR).total).toBe(0)
  })
  it('整点跳过跨轮、环境断点及末段降速的空档，保留末端实测', () => {
    const rows = curveRows(
      tracks([
        [0, 1],
        [60, 120],
        [8760 * 60, 1],
        [8761 * 60, 300],
      ]),
      false,
    )
    expect(seek(rows, HOUR + 1, 1, true)).toBe(8760 * HOUR)
    expect(seek(rows, 8760 * HOUR - 1, -1, true)).toBe(HOUR)
    expect(seek(rows, 10 * HOUR, 0, true)).toBe(HOUR)
    const broken = curveRows(
      tracks(
        [
          [0, 1],
          [480, 2],
        ],
        [change],
      ),
      false,
    )
    expect(seek(broken, 4 * HOUR, 0, true)).toBe(0)
    const slow = curveRows(
      tracks([
        [0, 1],
        [120, 10],
        [240, 11],
      ]),
      false,
    )
    expect(seek(slow, 2 * HOUR + 1, 1, true)).toBe(4 * HOUR)
    expect(seek(slow, 4 * HOUR - 1, -1, true)).toBe(2 * HOUR)
    expect(seek(slow, 2 * HOUR - 1, -1, true)).toBe(HOUR)
  })
  it('保留非整小时的预测锚点、最末实测与拟合整点，等距时选较早', () => {
    const rows = curveRows(
      tracks([
        [0, 2],
        [130, 4],
      ]),
      false,
    )
    const extra = [time(150).timestamp, time(1590).timestamp]
    const at = (minutes: number, direction: -1 | 0 | 1 = 0, hourly = true) =>
      seek(rows, time(minutes).timestamp, direction, hourly, extra) / 60000
    expect([at(30), at(30, 1), at(60, 0, false)]).toEqual([0, 60, 0])
    expect([at(121, 1), at(125, 0), at(147), at(155, 1), at(156, -1)]).toEqual([
      130, 120, 150, 180, 150,
    ])
    expect([at(-1, -1), at(2000, 1)]).toEqual([0, 1590])
  })
  it('万点尾端检索和翻页用二分查找，滑动时无需扫描整条时间线', () => {
    const [track] = tracks(Array.from({ length: 10000 }, (_, i) => [i * 60, i + 1]))
    const rows = curveRows([track], false)
    let reads = 0
    const count = {
      get(target: typeof rows, key: string, receiver: unknown) {
        if (/^\d+$/.test(key)) reads++
        return Reflect.get(target, key, receiver)
      },
    }
    const instrument = new Proxy(rows, count)
    expect(seek(instrument, 9800 * HOUR + 1, 1, false)).toBe(9801 * HOUR)
    expect(reads).toBeLessThan(40)
    reads = 0
    expect(detailPage(instrument, 300)[0].point.level).toBe('4000')
    expect(reads).toBeLessThan(100)
  })
})

it('真实截点：早期与千万级精确值、同轮末段及下降边界', async () => {
  const { rows } = await parseText(raw, 'txt', ZONE)
  const historyData = { ...blank(), observations: rows, events: [confirmedRealm()] }
  const first = curveTracks(timeline(historyData, Date.parse('2026-12-08T10:02+08:00')))
  const points = curveRows(first, true)
  expect(first).toHaveLength(17)
  expect(points).toHaveLength(335)
  expect(points.filter((r) => r.x === 0)).toHaveLength(17)
  expect(points.at(-1)?.point.power).toBe(2149136156304649000000n)
  for (const sample of independent.cases.filter((c) => c.observedAt)) {
    const expectedTime = Date.parse(
      sample.observedAt!.replaceAll('.', '-').replace(' ', 'T') + '+08:00',
    )
    const point = points.find(
      (p) => p.point.at === expectedTime && p.point.level === sample.level,
    )
    expect(point?.point.power.toString(), sample.id).toBe(sample.powerRaw)
  }
  const later = curveTracks(timeline(historyData, Date.parse('2026-12-10T10:22+08:00')))
  expect(later.filter((r) => r.slowdown).map((r) => r.round.number)).toEqual([4, 6, 14, 15])
  const latest = later.at(-1)!
  expect(latest.declineId).toBe(latest.round.points.at(-1)?.id)
  expect(readAt(latest, latest.round.points.at(-1)!.at)).toMatchObject({
    level: 14281142n,
    source: '实测',
  })
})
