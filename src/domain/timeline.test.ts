import { describe, expect, it } from 'vitest'
import source from '../../fixtures/level_history_2026.txt?raw'
import exact from '../../fixtures/power_regression.json'
import {
  blank,
  type Fact,
  type GrowthEvent,
  type History,
  type Instant,
  type Observation,
} from './model'
import { parseText } from './text'
import {
  confirmedRealm,
  historyAt,
  rebirthPairs,
  shortGrowth,
  timeline,
  timelineSnapshot,
  visibleTimeline,
} from './timeline'

const hour = 3_600_000
const instant = (timestamp: number): Instant => ({
  timestamp,
  precision: 'second',
  timeZone: 'UTC',
})
const row = (id: string, level: number | string, at = 0, sequence = 1): Observation => ({
  id,
  level: String(level),
  time: instant(at),
  sequence,
  source: 'manual',
})
const reset = (id: string, at = 0, sequence = 1): GrowthEvent => ({
  id,
  time: instant(at),
  sequence,
  source: 'manual',
  type: 'rebirth',
})
const realm = (id: string, realmName: string, at = 0, sequence = 1): GrowthEvent => ({
  id,
  time: instant(at),
  sequence,
  source: 'manual',
  type: 'realm_change',
  realmName,
})
function history(...facts: Fact[]): History {
  const data = blank()
  for (const f of facts) {
    if ('level' in f) data.observations.push(f)
    else data.events.push(f)
  }
  return data
}

describe('实测与同刻顺序', () => {
  it('单笔不算速度，中途开始没有轮龄，补记和修订后重算原始神力差', () => {
    const a = row('a', 10)
    const b = row('b', 12, hour / 2)
    const h = history(b, a)
    expect(timeline(h, -1).current).toBeUndefined()
    const first = timeline(h, 0)
    expect(first.latest).toMatchObject({ id: 'a', power: 1000n, round: 1 })
    expect(first.current?.start).toBeUndefined()
    expect(first.intervals).toHaveLength(0)
    expect(timeline(h, hour).intervals[0]).toMatchObject({
      elapsed: hour / 2,
      delta: 728n,
      perHour: 1456,
    })
    const corrected = {
      ...b,
      level: '11',
      firstKnownAt: hour,
      editedAt: 2 * hour,
      revisions: [{ until: 2 * hour, row: b }],
    }
    expect(timeline(history(a, corrected), hour / 2).intervals[0]).toMatchObject({
      delta: 331n,
      perHour: 662,
    })
    expect(h.observations).toEqual([b, a])
  })

  it('同刻按来源顺序再按编号排序，保留同值和下降，从下降后重新测速', () => {
    const view = timeline(
      history(
        row('z', 11, hour),
        row('a', 10, hour),
        row('first', 9, 0),
        row('later', 8, 2 * hour),
        row('same', 8, 3 * hour),
        row('down', 7, hour, 2),
      ),
      4 * hour,
    )
    expect(view.points.map((p) => p.id)).toEqual(['first', 'a', 'z', 'down', 'later', 'same'])
    expect(view.intervals.map((i) => i.perHour)).toEqual([271, undefined, undefined, 169, 0])
    expect(view.intervals[1].issue).toBe('zero')
    expect(view.mistakes.map((i) => [i.from.id, i.to.id])).toEqual([['z', 'down']])
    expect(view.current?.declined).toBe(true)
    expect(view.rounds).toHaveLength(1)
    expect(view.points[3].segment).not.toBe(view.points[2].segment)
  })

  it('不同玩家编号不能形成速率，未来玩家不污染当前快照', () => {
    const h = history({ ...row('a', 2), playerId: '001' }, row('x', 3, hour), {
      ...row('b', 4, 2 * hour),
      playerId: '1',
    })
    expect(timeline(h, hour).mixedPlayers).toBe(false)
    const mixed = timeline(h, 2 * hour)
    expect(mixed.mixedPlayers).toBe(true)
    expect(mixed.intervals.every((i) => i.perHour === undefined)).toBe(true)
  })

  it('短间隔和末段恰慢三成仅标注，后续有效实测移除末段标注', () => {
    // ΔP 19, 37. Using 7 and 10 as the time factors gives exactly 70%.
    const a = row('a', 2),
      b = row('b', 3, 19 * 7 * 1000),
      c = row('c', 4, (19 * 7 + 37 * 10) * 1000)
    const h = history(a, b, c, row('d', 6, hour))
    const first = timeline(h, c.time.timestamp)
    expect(first.intervals.map((i) => i.issue)).toEqual(['short', 'slowdown'])
    expect(first.intervals.every(shortGrowth)).toBe(true)
    expect(shortGrowth({ delta: 1n, elapsed: 0 })).toBe(false)
    expect(shortGrowth({ delta: 0n, elapsed: 60000 })).toBe(false)
    expect(shortGrowth({ delta: 1n, elapsed: 600000 })).toBe(false)
    expect(first.intervals[1].perHour).toBe(360)
    expect(timeline(h, hour).intervals[1].issue).toBe('short')
    expect(timeline(history(a, row('at', 3, 600000)), hour).intervals[0].issue).toBeUndefined()
  })

  it('超过浮点范围保留完整整数差，不产生无穷速率', () => {
    const level = '9'.repeat(256)
    const result = timeline(history(row('a', 1), row('b', level, hour)), hour)
    expect(result.intervals[0].delta).toBe(BigInt(level) ** 3n - 1n)
    expect(result.intervals[0].perHour).toBeUndefined()
  })
})

describe('转生边界', () => {
  it.each([
    [
      '1R1R',
      [
        ['0', '1'],
        ['2', '3'],
      ],
    ],
    [
      'R1R1',
      [
        ['1', '0'],
        ['3', '2'],
      ],
    ],
    ['R1R', [['1', '0']]],
    ['1R1', [['2', '1']]],
    [
      '1R1R1',
      [
        ['2', '1'],
        ['4', '3'],
      ],
    ],
    [
      'R11R',
      [
        ['1', '0'],
        ['2', '3'],
      ],
    ],
    [
      '1RHR1',
      [
        ['0', '1'],
        ['4', '3'],
      ],
    ],
    ['1ER', []],
    ['RHE1', []],
    ['11', []],
  ] as const)('最大配对且优先转生后的 1 级 %s', (order, pairs) => {
    const h = history(
      ...Array.from(order, (kind, i) => {
        const id = String(i)
        if (kind === 'R') return reset(id, 0, i)
        if (kind === 'E') return realm(id, '甲', 0, i)
        return row(id, kind === 'H' ? 858 : 1, 0, i)
      }).reverse(),
    )
    expect([...rebirthPairs(h)]).toEqual(pairs)
    const view = timeline(h, 0)
    expect(view.rounds).toHaveLength(order.replace(/[EH]/g, '').length - pairs.length)
    expect(
      view.points.filter((p) => p.observation && p.event).map((p) => [p.id, p.event?.id]),
    ).toEqual(pairs)
    expect(
      view.points
        .filter((p) => p.synthetic)
        .every((p) => p.id === p.event?.id && p.power === 1n),
    ).toBe(true)
    expect(view.intervals.every((i) => i.perHour === undefined)).toBe(true)
  })

  it('上一轮终点取重置时刻，核对值与理论等级分离，末次合成起点不推算下一次结算', () => {
    const resetWithAnswer = {
      ...reset('reset', hour, 1),
      confirmedFinalLevel: '120',
      actualSettledPowerRaw: '0',
    }
    const h = history(
      row('old', 100),
      resetWithAnswer,
      row('one', 1, hour, 2),
      reset('other', hour * 2),
    )
    const view = timeline(h, hour * 2)
    expect(view.rounds[0]).toMatchObject({
      end: hour,
      confirmed: true,
      finalLevel: '120',
      rebirth: resetWithAnswer,
    })
    expect(view.rounds[1].finalLevel).toBeUndefined()
    expect(view.current).toMatchObject({ start: hour * 2, number: 3 })
    expect(view.latest).toMatchObject({ id: 'other', synthetic: true })
    expect(view.intervals).toEqual([])
    expect(view.mistakes).toEqual([])
  })

  it('同刻高等级为实测，否则只把上轮末笔当作估算，跳过不补写答案', () => {
    const h = history(row('high', 10, 0, 1), row('one', 1, 0, 2), row('next', 20, hour), {
      ...row('again', 1, 2 * hour),
      confirmedFinalLevel: null,
    })
    const view = timeline(h, 3 * hour)
    expect(view.rounds[0]).toMatchObject({ end: 0, confirmed: true, finalLevel: '10' })
    expect(view.rounds[1]).toMatchObject({
      start: 0,
      end: 2 * hour,
      confirmed: false,
      finalLevel: '20',
    })
    expect(h.observations.at(-1)?.confirmedFinalLevel).toBeNull()
  })
})

describe('环境按证据发生顺序生效', () => {
  const day = Date.parse('2026-10-19T00:00:00Z')
  const date = (date = '2026-10-19', timeZone = 'UTC') => ({
    date,
    precision: 'date' as const,
    timeZone,
  })
  const daily = (id: string, realmName?: string, time = date()): GrowthEvent => ({
    id,
    time,
    sequence: 0,
    type: 'realm_change',
    source: 'manual',
    realmName,
  })

  it('第三笔首次注明秘境，概览保留三笔趋势，已知环境中的测速只能从第三笔开始', () => {
    const h = history(
      row('start', 2_000_000),
      row('second', 2_100_000, 4 * hour),
      { ...row('named', 2_500_000, 8 * hour), observedRealm: '平原' },
      row('fourth', 2_550_000, 12 * hour),
    )
    const first = timeline(h, 8 * hour)
    expect(first.points.map((p) => p.segment)).toEqual([1, 1, 1])
    expect(first.points.map((p) => p.evidenceSegment)).toEqual([1, 1, 2])
    expect(first.points.map((p) => p.contextId)).toEqual([undefined, undefined, 'named'])
    expect(first.points.map((p) => p.realm)).toEqual([undefined, undefined, '平原'])
    expect(first.intervals.map((i) => i.perHour)).toEqual([
      315250000000000000, 1591000000000000000,
    ])
    const next = timeline(h, 12 * hour)
    expect(
      next.points
        .filter((p) => p.evidenceSegment === next.latest?.evidenceSegment)
        .map((p) => p.id),
    ).toEqual(['named', 'fourth'])
    const explicit = timeline(
      history(...h.observations, realm('explicit', '平原', 8 * hour, 0)),
      8 * hour,
    )
    expect(explicit.points.map((p) => p.segment)).toEqual([1, 1, 2])
    expect(explicit.points.map((p) => p.evidenceSegment)).toEqual([1, 1, 2])
  })

  it('跨轮保留环境来源，显式同名切换更新来源，重复标注不更新', () => {
    const talent: GrowthEvent = {
      id: 'talent',
      type: 'talent_change',
      talentTier: 'IV',
      source: 'manual',
      time: instant(-hour),
      sequence: 0,
    }
    const h = history(
      talent,
      realm('realm', '平原', -hour),
      row('a', 1_000_000),
      row('b', 2_000_000, 6 * hour),
      row('c', 3_000_000, 12 * hour),
      { ...row('next', 1, 18 * hour), observedRealm: '平原' },
      row('after', 2, 19 * hour),
    )
    const baseline = timeline(h, 19 * hour)
    expect(baseline.points.map((p) => p.contextId)).toEqual(Array(5).fill('realm'))
    h.events.push(realm('repeated', '平原', 17.5 * hour))
    const changed = timeline(h, 19 * hour)
    expect(changed.points.map((p) => p.contextId)).toEqual([
      'realm',
      'realm',
      'realm',
      'repeated',
      'repeated',
    ])
    expect(changed.points.map((p) => p.id)).toEqual(baseline.points.map((p) => p.id))
    expect(changed.latest?.environment).toBe(baseline.latest?.environment)
    expect(timeline(h, 12 * hour).latest?.contextId).toBe('realm')
    h.observations.push({ ...row('new', 3, 20 * hour), observedRealm: '山谷' })
    expect(timeline(h, 20 * hour).latest?.contextId).toBe('new')
  })

  it('首次标注不推定切换或回填，同名沿用，显式同名切换、异能、版本和强化均断段', () => {
    const facts: Fact[] = [
      row('a', 10),
      { ...row('b', 11, hour), observedRealm: '未知次元' },
      { ...row('c', 12, hour * 2), observedRealm: '湮灭次元' },
      { ...row('d', 13, hour * 3), observedRealm: '乙' },
      realm('explicit', '乙', hour * 3, 2),
      row('e', 14, hour * 4),
      {
        type: 'talent_change',
        talentTier: 'IV',
        expBonusDisplay: '255%',
        time: instant(hour * 5),
        id: 't',
        sequence: 0,
        source: 'manual',
      },
      row('f', 15, hour * 5),
      {
        type: 'version_change',
        gameVersion: '1.2',
        time: instant(hour * 6),
        id: 'v',
        sequence: 0,
        source: 'manual',
      },
      row('g', 16, hour * 6),
      {
        type: 'upgrade',
        upgradeName: '经验',
        time: instant(hour * 7),
        id: 'u',
        sequence: 0,
        source: 'manual',
      },
      row('h', 17, hour * 7),
      row('i', 18, hour * 8),
    ]
    const h = history(...facts.reverse())
    const view = timeline(h, hour * 8)
    expect(view.points.map((p) => p.segment)).toEqual([1, 1, 1, 2, 3, 4, 5, 6, 6])
    expect(view.points.map((p) => p.evidenceSegment)).toEqual([1, 2, 2, 3, 4, 5, 6, 7, 7])
    expect(view.points.slice(0, 4).map((p) => p.realm)).toEqual([
      undefined,
      '湮灭次元',
      '湮灭次元',
      '乙',
    ])
    expect(view.latest).toMatchObject({
      realm: '乙',
      version: '1.2',
      talent: 'IV',
      talentDisplay: '255%',
      upgradeId: 'u',
      uncertain: false,
    })
    expect(view.intervals.map((i) => i.perHour !== undefined)).toEqual([
      true,
      true,
      false,
      false,
      false,
      false,
      false,
      true,
    ])
    expect(view.points[3].environment).toBe(view.points[4].environment)
    expect(view.points[6].environment).not.toBe(view.points[7].environment)
    expect(timeline(h, hour * 3).environmentChanged).toBe(true)
    expect(view.environmentChanged).toBe(false)
  })

  it('日期起点和其后的换境有两种可能先后，次日精确切换才消除冲突', () => {
    for (const at of [day, day + 16 * hour]) {
      const h = history(
        daily('d', '甲'),
        realm('e', '乙', at),
        row('a', 10, day - 1000),
        row('b', 11, day),
        row('c', 12, day + hour),
        row('d1', 13, day + 24 * hour),
        row('d2', 14, day + 25 * hour),
        realm('f', '丙', day + 26 * hour, 0),
        row('d3', 15, day + 26 * hour),
        row('d4', 16, day + 27 * hour),
      )
      const view = timeline(h, day + 27 * hour)
      expect(view.points.map((p) => p.uncertain)).toEqual([
        false,
        true,
        true,
        true,
        true,
        false,
        false,
      ])
      expect(view.points.slice(1, 5).every((p) => p.realm === undefined)).toBe(true)
      expect(view.intervals.map((i) => i.perHour !== undefined)).toEqual([
        false,
        false,
        false,
        false,
        false,
        true,
      ])
      expect(view.latest?.realm).toBe('丙')
    }
    const atEnd = timeline(
      history(
        daily('d', '甲'),
        realm('e', '乙', day + 24 * hour, 0),
        row('a', 10, day + 24 * hour),
      ),
      day + 24 * hour,
    )
    expect(atEnd.latest).toMatchObject({ realm: '乙', uncertain: false })
  })

  it('当地日期范围按源时区重叠，同一状态收敛，状态冲突或未命名时保持待核实', () => {
    const asia = date('2026-10-19', 'Asia/Shanghai')
    for (const [first, second, uncertain] of [
      ['甲', '甲', false],
      ['未知次元', '湮灭次元', false],
      ['甲', '乙', true],
      [undefined, undefined, true],
    ] as const) {
      const h = history(
        daily('d', first, asia),
        daily('e', second),
        row('a', 10, day - 8 * hour),
        row('b', 11, day + 16 * hour),
        row('c', 12, day + 24 * hour),
        row('d2', 13, day + 25 * hour),
      )
      const view = timeline(h, day + 26 * hour)
      expect(view.points.map((p) => p.uncertain)).toEqual([true, true, uncertain, uncertain])
      expect(view.intervals.at(-1)?.perHour === undefined).toBe(uncertain)
    }
  })

  it('跨过无观测的整天也要断段，日期级异能不覆盖已有秘境', () => {
    const h = history(
      realm('realm', '甲', day - hour, 0),
      row('a', 10, day - hour),
      {
        type: 'talent_change',
        time: date(),
        id: 'talent',
        sequence: 1,
        source: 'manual',
        talentTier: 'IV',
      },
      row('b', 11, day + 24 * hour),
    )
    expect(timeline(h, day - hour).environmentChanged).toBe(false)
    expect(timeline(h, day).environmentChanged).toBe(true)
    const view = timeline(h, day + 24 * hour)
    expect(view.latest).toMatchObject({ talent: 'IV', realm: '甲', uncertain: false })
    expect(view.intervals[0].perHour).toBeUndefined()
    expect(view.intervals[0].issue).toBe('environment')
  })

  it('当地历法跳过整日时保留不确定性，直到明确更新', () => {
    const at = Date.parse('2011-12-30T10:00:00Z')
    const h = history(
      daily('d', '甲', date('2011-12-30', 'Pacific/Apia')),
      row('a', 10, at - hour),
      row('b', 11, at),
      row('c', 12, at + hour),
      realm('e', '乙', at + 2 * hour, 0),
      row('d1', 13, at + 2 * hour),
    )
    const view = timeline(h, at + 2 * hour)
    expect(view.points.map((p) => p.uncertain)).toEqual([false, true, true, false])
    expect(view.latest?.realm).toBe('乙')
  })
})

describe('历史可见版本', () => {
  it('未来提示仅计已获知的等级和转生，按实际时间排序、同刻相邻配对，事件不能跨过', () => {
    const h = history(
      row('now', 2),
      row('far', 20, 9 * hour),
      { ...row('unknown', 3, hour), firstKnownAt: 6 * hour },
      reset('paired', 2 * hour, 1),
      row('one', 1, 2 * hour, 2),
      reset('solo', 3 * hour, 1),
      realm('separator', '平原', 3 * hour, 2),
      row('again', 1, 3 * hour, 3),
    )
    const at = (hours: number) => visibleTimeline(h, hours * hour)
    expect(at(0).futureObservations).toEqual({ count: 4, firstId: 'one' })
    expect(at(2).futureObservations).toEqual({ count: 3, firstId: 'solo' })
    expect(at(3).futureObservations).toEqual({ count: 1, firstId: 'far' })
    expect(at(9).futureObservations).toBeUndefined()
    expect(at(0).latest?.id).toBe('now')
  })

  it('同一快照只在时钟前进且没有越过生效点时复用，保留末笔和实测速度', () => {
    const initial = row('reading', 12, hour)
    const moved = {
      ...row('reading', 11, 3 * hour),
      editedAt: 2 * hour,
      revisions: [{ until: 2 * hour, row: initial }],
    }
    const h = history(row('start', 10), moved, {
      ...row('known', 13, 3.5 * hour),
      firstKnownAt: 4 * hour,
    })
    const at1 = timelineSnapshot(h, hour)
    expect(at1.nextChangeAt).toBe(2 * hour)
    const later = timelineSnapshot({ ...h }, 1.5 * hour, at1)
    expect(later.line.asOf).toBe(1.5 * hour)
    expect(later.line.points).toBe(at1.line.points)
    expect(later.line.latest?.at).toBe(hour)
    expect(later.line.intervals[0].perHour).toBe(728)
    expect(at1.line.asOf).toBe(hour)
    const at2 = timelineSnapshot(h, 2 * hour, later)
    expect(at2.line.latest?.level).toBe('10')
    expect(at2.line.futureObservations).toEqual({ count: 1, firstId: 'reading' })
    expect(at2.nextChangeAt).toBe(3 * hour)
    const at3 = timelineSnapshot(h, 3 * hour, at2)
    expect(at3.line.latest?.level).toBe('11')
    expect(at3.nextChangeAt).toBe(4 * hour)
    const at4 = timelineSnapshot(h, 4 * hour, at3)
    expect(at4.line.latest?.level).toBe('13')
    expect(at4.nextChangeAt).toBe(Infinity)
    expect(timelineSnapshot(h, hour, at4).line).toEqual(at1.line)
    const other = { ...h, observations: [row('other', 77)] }
    expect(timelineSnapshot(other, 4 * hour, at4).line.latest?.id).toBe('other')
    expect(() => timelineSnapshot(h, Number.NaN, at4)).toThrow(/截点/)
  })

  it('日期事件取其源时区的整日边界，删除、回拨和缺失旧版本不会沿用错误状态', () => {
    const day = Date.parse('2026-03-08T00:00-05:00')
    const end = Date.parse('2026-03-09T00:00-04:00')
    const h = history(
      row('start', 10, day - hour),
      {
        id: 'd',
        sequence: 1,
        source: 'manual',
        type: 'realm_change',
        realmName: '秘境',
        time: { precision: 'date', date: '2026-03-08', timeZone: 'America/New_York' },
      },
      { ...row('late', 15, end), editedAt: end + 10 },
    )
    const old = row('gone', 12, day)
    h.deletions.push({
      id: old.id,
      source: old.source,
      kind: 'observation',
      row: old,
      deletedAt: end + 5,
    })
    const before = timelineSnapshot(h, day - 1)
    expect(before.nextChangeAt).toBe(day)
    const during = timelineSnapshot(h, day, before)
    expect(during.line.currentUncertain).toBe(true)
    expect(during.nextChangeAt).toBe(end)
    const closed = timelineSnapshot(h, end, during)
    expect(closed.line.currentRealm).toBe('秘境')
    expect(closed.line.latest?.id).toBe('gone')
    expect(closed.nextChangeAt).toBe(end + 5)
    const deleted = timelineSnapshot(h, end + 5, closed)
    expect(deleted.line.latest?.id).toBe('start')
    expect(deleted.nextChangeAt).toBe(end + 10)
    expect(timelineSnapshot(h, end + 10, deleted).line.latest?.id).toBe('late')
    expect(timelineSnapshot(h, day, deleted).line).toEqual(during.line)
  })

  it('查看时刻只用当时已知的实测、修订和事件，删除前仍可见原记录', () => {
    const original = { ...row('measured', 10, 24 * hour), firstKnownAt: 24 * hour }
    const edited = {
      ...original,
      level: '333',
      editedAt: 40 * hour,
      revisions: [{ until: 40 * hour, row: original }],
    }
    const h = history(
      row('start', 1),
      edited,
      { ...row('late', 14, 25 * hour), playerId: '2', firstKnownAt: 45 * hour },
      { ...realm('change', '另一境', hour), firstKnownAt: 45 * hour },
    )
    const view = (hours: number) => visibleTimeline(h, hours * hour)
    const before = view(30)
    expect(before.points.map((p) => p.level)).toEqual(['1', '10'])
    expect(before.latest?.observation).toEqual(original)
    expect(before.currentRealm).toBeUndefined()
    expect(view(40).latest?.level).toBe('333')
    expect(view(45)).toMatchObject({ currentRealm: '另一境', latest: { level: '14' } })
    h.observations.splice(1, 1)
    h.deletions.push({
      id: edited.id,
      source: edited.source,
      kind: 'observation',
      row: edited,
      deletedAt: 43 * hour,
    })
    expect(view(30).latest?.level).toBe('10')
    expect(view(42).latest?.level).toBe('333')
    expect(view(43).latest?.level).toBe('1')
  })

  it('末笔之后的异能只改变当前环境，不改写实测，日期未结束时保留待核实', () => {
    const h = history(row('point', 4), {
      id: 'talent',
      source: 'manual',
      sequence: 2,
      type: 'talent_change',
      talentTier: 'IV',
      expBonusDisplay: '255%',
      time: instant(hour),
    })
    const view = timeline(h, hour)
    expect(view).toMatchObject({
      environmentChanged: true,
      currentTalent: 'IV',
      currentTalentDisplay: '255%',
    })
    expect(view.latest?.talent).toBeUndefined()
    h.events.push({
      id: 'other',
      source: 'manual',
      sequence: 3,
      type: 'talent_change',
      time: { date: '1970-01-02', timeZone: 'UTC', precision: 'date' },
      talentTier: 'V',
    })
    const pending = timeline(h, 25 * hour)
    expect(pending.currentUncertain).toBe(true)
    expect(pending.currentTalent).toBeUndefined()
    expect(pending.currentTalentDisplay).toBeUndefined()
    expect(timeline(h, 48 * hour).currentTalent).toBe('V')
  })

  it('非法截点不能绕过首次获知和删改时间过滤', () => {
    const h = history({ ...row('future', 100), firstKnownAt: hour })
    expect(() => historyAt(h, Number.NaN)).toThrow(/截点/)
    expect(() => timeline(h, Number.NaN)).toThrow(/截点/)
  })

  it('编辑生效时左闭右开，回放中不暴露未来版本，删除前仍可还原旧值和来源顺序', () => {
    const original = { ...row('edited', 10, 0), firstKnownAt: 1 }
    const middle = { ...original, level: '12', sequence: 3, editedAt: 3 }
    const last = {
      ...middle,
      level: '11',
      editedAt: 5,
      revisions: [
        { until: 3, row: original },
        { until: 5, row: middle },
      ],
    }
    const h = history({ ...row('future', 99, 10 * hour), firstKnownAt: 1 })
    h.deletions.push({
      id: last.id,
      source: last.source,
      kind: 'observation',
      deletedAt: 7,
      row: last,
    })
    const find = (at: number) => historyAt(h, at).observations.find((r) => r.id === last.id)
    expect(find(0)).toBeUndefined()
    expect(find(1)).toEqual(original)
    expect(find(2)).toEqual(original)
    expect(find(3)).toEqual({ ...middle, revisions: [last.revisions[0]] })
    expect(find(5)).toEqual(last)
    expect(find(7)).toBeUndefined()
    expect(historyAt(h, 6).deletions).toEqual([])
    expect(historyAt(h, 7).deletions).toEqual(h.deletions)
    expect(timeline(historyAt(h, 2), hour).points.map((p) => p.level)).toEqual(['10'])
    expect(historyAt(historyAt(h, 4), 1).observations).toEqual(historyAt(h, 1).observations)
  })

  it('回放先还原事件时间，再裁剪观测时钟，缺旧版的修订不提前使用', () => {
    const earlier = realm('r', '甲', 0, 0)
    const h = history(
      row('old', 100),
      { ...row('missing', 101, 1000), editedAt: hour },
      {
        ...realm('r', '乙', 10 * hour),
        editedAt: hour,
        revisions: [{ until: hour, row: earlier }],
      },
    )
    const before = timeline(historyAt(h, hour - 1), hour)
    expect(before.points).toHaveLength(1)
    expect(before.latest?.realm).toBe('甲')
    expect(timeline(historyAt(h, hour), hour).latest?.realm).toBeUndefined()
    expect(h.events[0].time).toEqual(instant(10 * hour))
  })
})

it('341 条真实历史按北京时刻截断，独立精确值、同刻重置、日期精度与末次下降均可回查', async () => {
  const at = (text: string) =>
    Date.parse(text.replaceAll('.', '-').replace(' ', 'T') + ':00+08:00')
  const { rows, issues } = await parseText(source, 'txt', 'Asia/Shanghai')
  expect(issues).toEqual([])
  const h = history(...rows)
  const end = at('2026.12.10 10:22')
  expect(timeline(h, end).latest?.realm).toBeUndefined()
  const change = confirmedRealm()
  expect(change).toMatchObject({
    id: 'confirmed-history:2026-10-19:realm',
    source: 'confirmed_history',
    time: { date: '2026-10-19', timeZone: 'Asia/Shanghai', precision: 'date' },
  })
  h.events.push(change)
  const line = timeline(h, end)
  expect(line.points).toHaveLength(341)
  expect(line.rounds).toHaveLength(17)
  expect(line.points.every((p) => p.segment === p.evidenceSegment)).toBe(true)
  expect(line.intervals).toHaveLength(324)
  expect(line.mistakes.map((i) => [i.from.level, i.to.level])).toEqual([
    ['14289405', '14281142'],
  ])
  expect(line.points.filter((p) => p.uncertain).map((p) => p.level)).toEqual(['8939000', '1'])
  expect(line.latest?.realm).toBe('遗忘 IV')
  for (const sample of exact.cases) {
    if (!sample.observedAt) continue
    const time = at(sample.observedAt)
    const point = line.points.find((p) => p.at === time)
    expect(point?.level).toBe(sample.level)
    expect(point?.power).toBe(BigInt(sample.powerRaw))
  }
  for (const [moment, high] of [
    ['2026.08.24 02:33', '4517809'],
    ['2026.09.14 11:54', '6436261'],
  ]) {
    const pair = line.points.filter((p) => p.at === at(moment))
    expect(pair.map((p) => p.level)).toEqual([high, '1'])
    expect(pair[0].round + 1).toBe(pair[1].round)
    expect(line.rounds[pair[0].round - 1]).toMatchObject({ finalLevel: high, confirmed: true })
  }
  const early = timeline(h, at('2026.07.16 15:18'))
  expect(early.points.map((p) => p.level)).toEqual(['1', '523400'])
  const november = timeline(h, at('2026.11.03 13:50'))
  expect(november.points).toHaveLength(250)
  expect(november.current?.points).toHaveLength(6)
  expect(november.current?.start).toBe(at('2026.11.01 21:49'))
  const december = timeline(h, at('2026.12.08 10:02'))
  expect(december.points).toHaveLength(335)
  expect(december.current?.points).toHaveLength(14)
  expect(december.latest).toMatchObject({ level: '12904900', power: 2149136156304649000000n })
  expect(december.mistakes).toHaveLength(0)
})

it('查看时刻的秘境可由独立事件给出，不回填此前实测，日期内保留不确定性', () => {
  const changed = realm('changed', '乙', hour)
  const only = timeline(history(changed), hour)
  expect(only.currentRealm).toBe('乙')
  expect(only.latest).toBeUndefined()
  const view = timeline(history({ ...row('a', 2), observedRealm: '甲' }, changed), hour)
  expect(view.currentRealm).toBe('乙')
  expect(view.currentUncertain).toBe(false)
  expect(view.latest?.realm).toBe('甲')
  const h = history(changed, confirmedRealm())
  const during = timeline(h, Date.parse('2026-10-19T00:00+08:00'))
  expect(during.currentUncertain).toBe(true)
  expect(during.currentRealm).toBeUndefined()
  expect(timeline(h, Date.parse('2026-10-20T00:00+08:00')).currentRealm).toBe('遗忘 IV')
})

it('整数小时的增速不引入小数尾差，大于浮点上限的原始增量仍可折算出有限时速', () => {
  const basic = timeline(history(row('a', 4), row('b', 5, hour)), hour)
  expect(basic.intervals[0].perHour).toBe(61)
  const high = timeline(
    history(row('a', 1), row('b', '1' + '0'.repeat(103), hour * 10)),
    hour * 10,
  )
  expect(high.intervals[0].perHour).toBe(1e308)
})

it('两段都无法绘制浮点速度时仍按原始整数标注降速，保留旧轮和新轮的区别', () => {
  const large = '0'.repeat(255)
  const line = timeline(
    history(
      row('a', 1),
      row('b', '8' + large, hour),
      row('c', '9' + large, 2 * hour),
      row('next', 1, hour * 3),
      row('new', 4, hour * 4),
    ),
    hour * 4,
  )
  expect(line.intervals.map((i) => i.issue)).toEqual([undefined, 'slowdown', undefined])
  expect(line.intervals.map((i) => i.perHour)).toEqual([undefined, undefined, 63])
})
