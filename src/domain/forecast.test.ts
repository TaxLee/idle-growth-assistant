import { createHash } from 'node:crypto'
import { beforeAll, describe, expect, test } from 'vitest'
import raw from '../../fixtures/level_history_2026.txt?raw'
import reference from '../../fixtures/power_regression.json'
import { estimate, exampleTimeline, forecast, replayOptions, type Options } from './forecast'
import { blank, type History, type Observation } from './model'
import { parseText } from './text'
import { DAY, HOUR, parseInstant } from './time'
import { confirmedRealm, timeline } from './timeline'

const day = Date.parse('2026-12-11T00:00:00+08:00')
const inShanghai = (local: string) => parseInstant('2026-' + local).timestamp
const manual = (manualRateAaPerDay: number | string): Options => ({
  mode: 'MANUAL_SCENARIO',
  manualRateAaPerDay,
})
const goal = (target: string | number) => ({ kind: 'level' as const, level: String(target) })
const horizon = (hours: number) => ({ kind: 'hours' as const, hours })
function sample(...values: [number, string | number][]) {
  const h = blank()
  h.observations = values.map(([hours, level], sequence): Observation => ({
    level: String(level),
    sequence,
    id: 'row' + sequence,
    source: 'manual',
    time: { timestamp: day + hours * HOUR, precision: 'second', timeZone: 'Asia/Shanghai' },
  }))
  return h
}

describe('历史公开样本的回归值', () => {
  const history: History = blank()
  beforeAll(async () => {
    const { rows } = await parseText(raw, 'txt', 'Asia/Shanghai')
    history.observations = rows
    history.events = [confirmedRealm()]
  })
  const anchor = inShanghai('12-08 10:02')
  test('到达时刻与定时查询以不同速度推算，查看时钟不改变起点', () => {
    const line = timeline(history, anchor + HOUR)
    expect(line.points).toHaveLength(335)
    expect(forecast(line, goal(14000000))).toMatchObject({
      model: 'recent_theil_sen_v1',
      at: anchor + 135903576,
      level: '14000000',
      power: 2744n * 10n ** 18n,
    })
    const next = forecast(line, horizon(24))
    expect(next).toMatchObject({
      model: 'latest_interval_v1',
      at: anchor + DAY,
      level: '13618410',
      continuous: 2525685225036007267789n,
      power: 2525685175306146321000n,
    })
    expect(forecast(line, { kind: 'time', timestamp: anchor + DAY })).toEqual(next)
  })
  test.each([
    ['RECENT', 135903576, '13621343', 2527317789085044260000n],
    ['AUTO_BASELINE', 135903576, '13621343', 2527317789085044260000n],
    ['SEGMENT_AVG', 144070273, '13582720', 2505880371299311200000n],
    ['LATEST_ADJACENT', 135948702, '13621118', 2527192256807064000000n],
    ['UNIMODAL_TAIL', 137108687, '13616494', 2524619347948422928250n],
  ] as const)('自定模式 %s 不混入作者系数和自动增长下限', (mode, ms, level, continuous) => {
    const line = timeline(history, anchor)
    expect(forecast(line, goal(14000000), { mode }).at).toBe(anchor + ms)
    expect(forecast(line, horizon(24), { mode })).toMatchObject({ continuous, level })
  })
  test('小数速度接近时仍按整分数比较下限，短时中位数和单峰尾段保持末位精度', () => {
    const july = timeline(history, inShanghai('07-25 22:35'))
    expect(estimate(july).model).toBe('last_positive_power_v1')
    const short = forecast(timeline(history, inShanghai('08-06 00:14')), horizon(24))
    expect(short).toMatchObject({
      model: 'short_interval_median_v1',
      continuous: 29266393817430190784n,
    })
    const tail = forecast(timeline(history, inShanghai('08-07 14:15')), horizon(24), {
      mode: 'UNIMODAL_TAIL',
    })
    expect(tail.continuous).toBe(44958147236058788284n)
  })
  test('日期精度按整日划界，随后按可见环境估计，手动情景独立', () => {
    for (const time of ['10-19 12:00', '10-19 12:44']) {
      expect(estimate(timeline(history, inShanghai(time))).rate).toBeUndefined()
    }
    const nov = inShanghai('11-03 13:50')
    const line = timeline(history, nov)
    const expected = reference.cases.find((c) => c.id === 'current_nov3')!
    expect(forecast(line, horizon(0)).power).toBe(BigInt(expected.powerRaw))
    expect(forecast(line, goal(6000000)).at).toBe(nov + 26164311)
    expect(forecast(line, goal(6000000), { mode: 'RECENT' }).at).toBe(nov + 26562816)
    expect(forecast(line, goal(6000000), manual(108.4231076)).at).toBe(nov + 28065670)
    const past = timeline(history, inShanghai('11-15 17:05'))
    expect(forecast(past, goal(7835202), { mode: 'AUTO_BASELINE' }).at).toBe(1794761415792)
  })
  test('首段跨档只复用全档已覆盖的低等级范围，未标异能仍可按本名估速', () => {
    const cutoff = inShanghai('12-02 09:27')
    const prior = replayOptions(timeline(history, cutoff - 1)).authorPrior
    expect(prior && prior.realmBands['遗忘 IV']).toMatchObject([
      { minLevel: 1, maxLevel: 1, cycles: 6, rateAaPerDay: 107.12140212210643 },
      { minLevel: 2, maxLevel: 633554, cycles: 6, rateAaPerDay: 107.12140212210643 },
      { minLevel: 4018397, maxLevel: 7999999, cycles: 7, rateAaPerDay: 120.25093730806988 },
      { minLevel: 8000000, maxLevel: 13842470, cycles: 5, rateAaPerDay: 143.09048158505465 },
    ])
  })
  test('逐轮冻结训练集，逐笔截断同刻来源，比较 1,023 项 ETA', () => {
    const prefix: History = { ...history, observations: [] }
    const digest = createHash('sha256')
    let options: Options = {},
      answered = 0
    const end = inShanghai('12-10 10:22')
    const queryPoints = timeline(history, end).points
    expect(queryPoints).toHaveLength(341)
    for (const point of queryPoints) {
      if (point.level === '1') options = replayOptions(timeline(prefix, point.at))
      prefix.observations.push(point.observation!)
      const visible = timeline(prefix, point.at)
      for (let k = 1; k <= 3; k++) {
        const target = (Math.floor(Number(point.level) / 1e6) + k) * 1e6
        const { at } = forecast(visible, goal(target), options)
        if (at !== undefined) answered++
        // SHA-256 of UTC origin, level, goal and arrival columns (M1) from
        // the public eta-1.0 history.csv, one LF-terminated row per target.
        digest.update(
          [
            new Date(point.at).toISOString(),
            point.level,
            target,
            at === undefined ? '' : new Date(at).toISOString(),
          ].join(',') + '\n',
        )
      }
    }
    expect(answered).toBe(1005)
    expect(digest.digest('hex')).toBe(
      '0acc58a16739f7a400d39b6c06b91963252af3187e82a88f9ce0b59e1400b18b',
    )
  })
})

test('临时计算器示例截在截图保存后，使用拍摄时刻和当前秘境，不污染其他调用', () => {
  const line = exampleTimeline()
  expect(line.latest).toMatchObject({ level: '5744758', at: inShanghai('12-10 21:54:10') })
  expect(forecast(line, goal('15356125')).at).toBe(Date.parse('2026-12-19T00:50:58.151+08:00'))
  line.points.pop()
  expect(exampleTimeline().points).toHaveLength(5)
})

test('作者只作初估，覆盖外没有资料不出值，回放空前缀禁用生产参数', () => {
  const single = timeline(sample([0, 1000000]), day)
  expect(forecast(single, horizon(6))).toMatchObject({ level: '1446801', initial: true })
  expect(forecast(single, horizon(6), replayOptions(timeline(blank(), day))).at).toBeUndefined()
  expect(estimate(timeline(sample([0, 20000000]), day)).rate).toBeUndefined()
  const outside = timeline(sample([0, 100], [1, 110]), day + HOUR)
  const eta = forecast(outside, goal(210))
  expect(eta.at).toBe(day + HOUR + 43123868)
  expect(forecast(outside, { kind: 'time', timestamp: eta.at! })).toMatchObject({
    level: '174',
    model: 'latest_interval_v1',
    initial: false,
  })
})

test('ABC 的正逆查询共享校准和下限，同刻用末值，同级改起点', () => {
  const line = timeline(
    sample([0, 1600000], [2, 1670000], [2, 1700000], [4, 1700000]),
    day + 4 * HOUR,
  )
  const future = forecast(line, horizon(2))
  expect(future).toMatchObject({
    level: '1789444',
    continuous: 5730000000000000000n,
    power: 5729996221088440384n,
    eta: { abc: { name: 'A', updates: 1 } },
    at: day + 6 * HOUR,
  })
  const arrive = forecast(line, goal(1789444))
  expect(arrive.at).toBe(day + 4 * HOUR + 7199967)
  expect(forecast(line, { kind: 'time', timestamp: arrive.at! - 1 }).level).toBe('1789443')
  const same = timeline(sample([0, 100], [1, 100]), day + HOUR)
  expect(forecast(same, horizon(2)).at).toBeUndefined()
})

test('切断未核实下降、换境、转生、混合身份。此前已达可按原记录判断', () => {
  const data = sample([0, 20200000], [1, 20300000], [3, 20100000])
  expect(estimate(timeline(data, day + 3 * HOUR)).rate).toBeUndefined()
  data.observations.pop()
  const change = {
    id: 'change',
    source: 'manual' as const,
    sequence: 1,
    time: { ...data.observations[0].time, timestamp: day + 2 * HOUR },
  }
  data.events = [{ ...change, type: 'realm_change', realmName: '新秘境' }]
  const line = timeline(data, day + 2 * HOUR)
  expect(forecast(line, horizon(1), manual(1)).at).toBeUndefined()
  expect(forecast(line, goal(20300000))).toMatchObject({ reached: true, at: day + HOUR })
  data.events = [{ ...change, type: 'rebirth' }]
  expect(forecast(timeline(data, day + 2 * HOUR), goal(20300000)).reached).not.toBe(true)
  data.observations[0].playerId = '01'
  data.observations[1].playerId = '1'
  expect(forecast(timeline(data, day + HOUR), horizon(1), manual(1)).reason).toContain('玩家')
})

test('同环境已结束轮优先包围起点的区间，强化后不再可比', () => {
  const data = sample([0, 1000000], [6, 2000000], [12, 3000000], [13, 1], [14, 1500000])
  const prior = {
    time: { ...data.observations[0].time, timestamp: day - HOUR },
    source: 'manual' as const,
  }
  data.events = [
    { ...prior, id: 'realm', sequence: 0, type: 'realm_change', realmName: '甲' },
    { ...prior, id: 'talent', sequence: 1, type: 'talent_change', talentTier: '乙' },
  ]
  const get = () => estimate(timeline(data, day + 14 * HOUR), { mode: 'HISTORICAL' })
  expect(get()).toMatchObject({ rate: 28, ids: ['row0', 'row1'] })
  data.events.push({
    ...prior,
    id: 'upgrade',
    type: 'upgrade',
    upgradeName: '强化',
    sequence: 2,
    time: data.observations[3].time,
  })
  expect(get().rate).toBeUndefined()
})

test('近期窗口按全部有效点对取中位数，排除同刻和恰好十分钟', () => {
  const line = timeline(
    sample([0, 1000000], [0, 1000000], [1 / 6, 1000001], [6, 2000000], [12, 3000000]),
    day + 12 * HOUR,
  )
  expect(estimate(line, { mode: 'RECENT' })).toMatchObject({
    pairCount: 7,
    excludedPairCount: 3,
  })
  expect(estimate(line, { mode: 'RECENT', minPairMinutes: 0 })).toMatchObject({
    pairCount: 9,
    excludedPairCount: 1,
  })
  expect(estimate(line, { mode: 'RECENT', windowHours: 7 }).rate).toBeUndefined()
  expect(estimate(line, { mode: 'AUTO_BASELINE', windowHours: 7 }).rate).toBe(52)
})

test('超过 72 小时才算陈旧，零耗时使用精确原值，非法参数不外推', () => {
  const large = '9007199254740993'
  const data = sample([0, large])
  const onTime = timeline(data, day + 3 * DAY)
  const old = timeline(data, day + 3 * DAY + 1)
  expect(forecast(onTime, horizon(0))).toMatchObject({
    level: large,
    power: BigInt(large) ** 3n,
    stale: false,
  })
  expect(forecast(old, goal(large))).toMatchObject({ at: day, stale: true, reached: true })
  expect(forecast(old, horizon(1), manual(1)).at).toBeUndefined()
  for (const bad of [NaN, -1, 0, Infinity, '0', '-1', '', '1e2', '0x20', '1 AA', 'Infinity']) {
    expect(forecast(onTime, goal(1), manual(bad)).at).toBeUndefined()
  }
})

test('手动情景保留十进制速率和整数门槛，时长向上取首个整毫秒', () => {
  const line = timeline(sample([0, 1000000]), day)
  expect(
    forecast(line, { kind: 'power', powerRaw: '1000000000000000001' }, manual(24)),
  ).toMatchObject({
    at: day + 11,
    level: '1000001',
    power: 1000003000003000001n,
  })
  expect(forecast(line, horizon(1), manual(24))).toMatchObject({
    level: '1259921',
    power: 1999999762390486961n,
    continuous: 2000000000000000000n,
  })
  const tiny = timeline(sample([0, 1]), day)
  expect(forecast(tiny, horizon(24), manual(26e-18)).level).toBe('3')
  expect(forecast(tiny, horizon(23.99), manual(26e-18)).level).toBe('2')
  expect(forecast(tiny, horizon(-1)).at).toBeUndefined()
  expect(forecast(tiny, horizon(1e100)).at).toBeUndefined()
})

test.each([
  ['1.000006000012000006', -1n, '1000001', DAY + 1],
  ['1.000006000012000007', 0n, '1000002', DAY],
  ['1.000006000012000008', 1n, '1000002', DAY],
] as const)('转生后按 %s AA/天估算，正反查询均保留边界原值', (rate, delta, level, ms) => {
  const data = blank()
  data.events.push({
    type: 'rebirth',
    id: 'r1',
    source: 'manual',
    sequence: 1,
    time: parseInstant('2026-12-11 00:00'),
  })
  const line = timeline(data, day)
  const options = manual(rate)
  const target = 1000006000012000008n
  expect(forecast(line, horizon(24), options)).toMatchObject({
    at: day + DAY,
    model: 'manual_scenario_v1',
    level,
    power: BigInt(level) ** 3n,
    continuous: target + delta,
  })
  expect(forecast(line, goal(1000002), options).at).toBe(day + ms)
  expect(forecast(line, { kind: 'power', powerRaw: String(target) }, options).at).toBe(day + ms)
  const before = forecast(line, { kind: 'time', timestamp: day + ms - 1 }, options)
  expect(before.level).toBe('1000001')
})

test('单峰尾段按持续减速积分，过平台目标给出上限及原因', () => {
  const line = timeline(
    sample([0, 1], [1, 4000000], [2, 6000000], [4, 7000000], [8, 8000000]),
    day + 8 * HOUR,
  )
  const opts = { mode: 'UNIMODAL_TAIL' as const }
  const at = forecast(line, goal(8100000), opts).at!
  expect(forecast(line, { kind: 'time', timestamp: at }, opts).level).toBe('8100000')
  expect(forecast(line, { kind: 'time', timestamp: at - 1 }, opts).level).toBe('8099999')
  const unreachable = forecast(line, goal(20000000), opts)
  expect(unreachable.at).toBeUndefined()
  expect(unreachable.reason).toContain('最高')
})

test('同刻第二笔覆盖第一次持平读数时，按最新可见结果选择增长模型', () => {
  const data = sample(
    [0, 335269],
    [38 / 60, 433741],
    [0.75, 433742],
    [7.25, 433742],
    [7.25, 433743],
  )
  const line = timeline(data, day + 8 * HOUR)
  const result = estimate(line)
  expect(result.model).toBe('recent_theil_sen_v1')
  expect(result.rate).toBe(0.07268859579520887)
  expect(result.fixedModel).toBe('last_positive_power_v1')
  const early = timeline(
    sample([0, 5812], [6.5, 7683], [397 / 60, 7683], [397 / 60, 7684]),
    day + 7 * HOUR,
  )
  expect(estimate(early)).toMatchObject({ model: 'author_adaptive_v1', authorWeight: 1 })
})

test('历史速率从最近可比的一轮选取，跨度不足时只回退这轮的段均', () => {
  const data = sample(
    [0, 1],
    [6, 3000000],
    [12, 5000000],
    [18, 8000000],
    [20, 1],
    [22, 2000000],
    [30, 5000000],
    [33, 1],
    [34, 1000000],
  )
  const prior = {
    time: { ...data.observations[0].time, timestamp: day - HOUR },
    source: 'manual' as const,
  }
  data.events = [
    { ...prior, id: 'realm', sequence: 0, type: 'realm_change', realmName: '甲' },
    { ...prior, id: 'talent', sequence: 1, type: 'talent_change', talentTier: '乙' },
  ]
  expect(estimate(timeline(data, day + 34 * HOUR), { mode: 'HISTORICAL' })).toMatchObject({
    rate: 300,
    ids: ['row4', 'row6'],
  })
})

test('同刻持平后补录增长，ABC 覆盖外接续该次有效间隔的下限', () => {
  const data = sample([0, 2700000], [0, 2992667], [0, 2992667], [0, 2994094])
  const times = [0, 15363294, 51532660, 51532660]
  data.observations.forEach((p, i) => (p.time.timestamp = day + times[i]))
  const fit = estimate(timeline(data, day + times[3]))
  expect(fit.eta?.abc).toBeDefined()
  expect(fit.eta?.pieces.at(-1)?.rate).toBe(0.09163089586927861)
})

test('指定方式在证据不足时保留相应窗口和操作提示', () => {
  const line = timeline(sample([0, 10], [0.5, 12]), day + HOUR)
  expect(estimate(line, { mode: 'RECENT', windowHours: 1, minSpanHours: 2 }).reason).toMatch(
    /最近 1 小时.*三个观测时刻.*2 小时/,
  )
  expect(estimate(line, { mode: 'SEGMENT_AVG' }).reason).toMatch(/两次.*6 小时/)
  expect(estimate(line, { mode: 'HISTORICAL' }).reason).toContain('同环境历史记录不足')
})

test('冻结旧自动策略时，定时测速不足不借用 ETA 斜率，平段可以保持原等级', () => {
  const frozen = { authorPrior: false, useAbc: false, enforceGrowthFloor: false } as const
  const brief = timeline(sample([0, 20000000], [6, 20100000], [6.1, 20100001]), day + 7 * HOUR)
  expect(estimate(brief, frozen).model).toBe('recent_theil_sen_v1')
  expect(forecast(brief, horizon(6), frozen).level).toBeUndefined()
  const equal = timeline(sample([0, 100], [6, 101], [7, 101]), day + 7 * HOUR)
  expect(estimate(equal, frozen).model).toBe('recent_theil_sen_v1')
  expect(forecast(equal, horizon(6), frozen)).toMatchObject({
    model: 'latest_interval_v1',
    rate: 0,
    level: '101',
    continuous: 101n ** 3n,
  })
  const same = timeline(sample([0, 100], [1, 100]), day + HOUR)
  expect(forecast(same, horizon(6)).at).toBeUndefined()
  expect(forecast(same, horizon(6), frozen).level).toBe('100')
  expect(forecast(same, goal(101), frozen).at).toBeUndefined()
})

test('不同查询分别返回各自的证据及取样数，拒绝不大于 1 的等级外推阈值', () => {
  const line = timeline(sample([0, 100], [6, 110], [12, 115], [18, 116]), day + 18 * HOUR)
  expect(estimate(line, { highRiskLevelFactor: 1 }).invalid).toBe(true)
  expect(forecast(line, goal(120))).toMatchObject({
    pairCount: 6,
    ids: ['row0', 'row1', 'row2', 'row3'],
  })
  expect(forecast(line, horizon(6))).toMatchObject({ pairCount: 1, ids: ['row2', 'row3'] })
})

test('首次注明秘境可延续趋势，个人校准和正增长下限只取已知同环境', () => {
  const history = sample([0, 2000000], [4, 2100000], [8, 2500000], [12, 2600000])
  history.observations[2].observedRealm = '平原'
  const first = timeline(history, day + 8 * HOUR)
  expect(estimate(first)).toMatchObject({
    model: 'author_adaptive_v1',
    rate: 16.314101848018773,
    ids: [],
  })
  for (const mode of ['RECENT', 'SEGMENT_AVG', 'AUTO_BASELINE'] as const) {
    expect(estimate(first, { mode }).rate).toBe(22.875)
  }
  const next = timeline(history, day + 12 * HOUR)
  expect(estimate(next)).toMatchObject({
    model: 'personal_abc_v1',
    ids: ['row2', 'row3'],
    rate: 11.706,
  })
})

test('下降切段后不用作者先验，新的增长与平段仍可进入本段稳健估计', () => {
  const history = sample([0, 500], [2, 100], [8, 130], [14, 140], [20, 140])
  const line = timeline(history, day + 20 * HOUR)
  expect(estimate(line)).toMatchObject({
    model: 'recent_theil_sen_v1',
    rate: 2.2566666666666667e-12,
  })
  expect(forecast(line, horizon(1)).model).toBe('last_positive_power_v1')
})

test('历史先验跳过待核实轮，明确的新事件即便名称相同也要重新取样', () => {
  const prior = {
    time: { timestamp: day - HOUR, timeZone: 'Asia/Shanghai', precision: 'second' as const },
    source: 'manual' as const,
  }
  const data = sample(
    [0, 1],
    [6, 100],
    [12, 200],
    [18, 300],
    [24, 1],
    [30, 110],
    [36, 100],
    [42, 111],
    [48, 1],
  )
  data.events = [
    { ...prior, id: 'realm', sequence: 0, type: 'realm_change', realmName: '甲' },
    { ...prior, id: 'talent', sequence: 1, type: 'talent_change', talentTier: '乙' },
  ]
  const result = (h: number) => estimate(timeline(data, day + h * HOUR), { mode: 'HISTORICAL' })
  expect(result(36).rate).toBeUndefined()
  expect(result(48).ids).toEqual(['row0', 'row1'])
  data.events.push({
    ...prior,
    id: 'changed',
    sequence: 0,
    type: 'realm_change',
    realmName: '甲',
    time: { ...prior.time, timestamp: day + 23 * HOUR },
  })
  expect(result(24).rate).toBeUndefined()
})

test('仅全档一个可见时刻才显示初步估算，同刻不重复计数，转生保留历史时刻', () => {
  const data = sample([0, 100], [0, 110], [6, 1])
  expect(estimate(timeline(data, day)).initial).toBe(true)
  expect(estimate(timeline(data, day + 6 * HOUR)).initial).toBe(false)
  expect(estimate(timeline(data, day), manual(24)).initial).toBe(false)
})

test.each([18, 140])('历史轮存在 %i 位等级，保留原值并跳过无法可靠测速的区间', (digits) => {
  const history = sample([0, 1], [6, '9'.repeat(digits)], [12, 1])
  const prior = {
    time: { timestamp: day - HOUR, timeZone: 'Asia/Shanghai', precision: 'second' as const },
    source: 'manual' as const,
  }
  history.events = [
    { ...prior, id: 'realm', sequence: 0, type: 'realm_change', realmName: '甲' },
    { ...prior, id: 'talent', sequence: 1, type: 'talent_change', talentTier: 'IV' },
  ]
  const line = timeline(history, day + 12 * HOUR)
  expect(line.points[1].power).toBe((10n ** BigInt(digits) - 1n) ** 3n)
  expect(estimate(line, { mode: 'HISTORICAL' }).rate).toBeUndefined()
  expect(estimate(line)).toMatchObject({ model: 'author_adaptive_v1', authorWeight: 1 })
  const partial = sample([0, 1], [6, 2000000], [12, '9'.repeat(digits)], [18, 1], [24, 2500000])
  partial.events = history.events
  expect(estimate(timeline(partial, day + 18 * HOUR), { mode: 'HISTORICAL' }).rate).toBe(32)
  expect(
    estimate(timeline(partial, day + 24 * HOUR), { mode: 'HISTORICAL' }).rate,
  ).toBeUndefined()
})

test('仅缺少可用增长记录的查询需要补记，超限、已达标和无效时间不提示新增实测', () => {
  const line = timeline(sample([0, 1000000]), day)
  const options = { mode: 'SEGMENT_AVG' } as const
  expect(estimate(line, options).needsObservation).toBe(true)
  expect(forecast(line, goal(2000000), options).needsObservation).toBe(true)
  expect(forecast(line, horizon(24), options).needsObservation).toBe(true)
  expect(forecast(line, goal(1000000), options).needsObservation).not.toBe(true)
  expect(forecast(line, horizon(0), options).needsObservation).not.toBe(true)
  expect(forecast(line, horizon(-1), options).needsObservation).not.toBe(true)
  expect(forecast(line, goal('9007199254740995'), options).needsObservation).not.toBe(true)
  expect(forecast(line, horizon(1), manual(-1)).needsObservation).not.toBe(true)
  const crowded = sample(
    ...Array.from({ length: 1001 }, (_, i): [number, number] => [0, i + 1]),
  )
  expect(
    forecast(timeline(crowded, day), horizon(24), { mode: 'RECENT' }).needsObservation,
  ).not.toBe(true)
})

describe('自定义情景的最短间隔约束', () => {
  test('剔除末尾五分钟后，速度下限和相邻速度均只看有效区间，仍从末笔等级起算', () => {
    const data = sample([0, 1e6], [6, 1.1e6], [12, 1.2e6], [12 + 5 / 60, 1.3e6])
    const line = timeline(data, day + 13 * HOUR)
    expect(forecast(line, horizon(24)).level).toBe('5158508')
    for (const minPairMinutes of [5, 10, 60]) {
      const options = { minPairMinutes }
      const next = forecast(line, horizon(24), options)
      expect(next.ids).toEqual(['row1', 'row2'])
      expect(next.rate).toBeCloseTo(1.588, 9)
      expect(next.level).toBe('1558434')
      expect(next.originLevel).toBe('1300000')
      const eta = forecast(line, goal(1400000), options)
      expect(eta.ids).toEqual(next.ids)
      expect(eta.model).toBe('author_adaptive_v1')
      expect(eta.at).toBe(line.latest!.at + 26341696)
      expect(forecast(line, goal(1400000), { ...options, authorPrior: false }).at).toBe(
        line.latest!.at + 29761210,
      )
    }
    expect(forecast(line, horizon(24), { minPairMinutes: 4 }).level).toBe('5158508')
  })

  test('恰等于阈值的单段不可用于 ABC、相邻中位数、尾段、全段平均和自动保底', () => {
    const line = timeline(sample([0, 1.6e6], [6, 1.7e6]), day + 6 * HOUR)
    expect(estimate(line).fixed?.abc).toBeDefined()
    for (const mode of [
      'AUTO',
      'LATEST_ADJACENT',
      'UNIMODAL_TAIL',
      'SEGMENT_AVG',
      'AUTO_BASELINE',
    ] as const) {
      const options = { mode, minPairMinutes: 360, authorPrior: false as const }
      expect(forecast(line, horizon(24), options).at).toBeUndefined()
      expect(forecast(line, goal(2e6), options).at).toBeUndefined()
      expect(
        forecast(line, horizon(24), { ...options, minPairMinutes: 359 }).level,
      ).toBeDefined()
    }
  })

  test('同境历史包围段与退回的起止均速都执行最短间隔', () => {
    const data = sample([0, 1], [6, 2e6], [7, 1], [8, 1e6])
    const event = {
      time: { ...data.observations[0].time, timestamp: day - HOUR },
      source: 'manual' as const,
    }
    data.events = [
      { ...event, id: 'realm', sequence: 0, type: 'realm_change', realmName: '甲' },
      { ...event, id: 'talent', sequence: 1, type: 'talent_change', talentTier: '乙' },
    ]
    const line = timeline(data, day + 8 * HOUR)
    expect(estimate(line, { mode: 'HISTORICAL', minPairMinutes: 360 }).rate).toBeUndefined()
    expect(estimate(line, { mode: 'HISTORICAL', minPairMinutes: 359 }).rate).toBeDefined()
  })
})
