import { describe, expect, test } from 'vitest'
import type { HistoryEvent, Observation } from '../domain/history'
import {
  estimateRate,
  predict,
  projectForecast,
  type ForecastHistory,
} from './predict'

const hour = 3_600_000
const at = (h: number) => h * hour
const time = (h: number) => ({
  timestamp: at(h),
  timeZone: 'UTC',
  precision: 'second' as const,
})
function obs(id: string, h: number, level: string, sequence = 2): Observation {
  return { id, time: time(h), level, sequence, source: 'manual' }
}
const points = [
  obs('a', 0, '1000000'),
  obs('b', 6, '2000000'),
  obs('c', 12, '3000000'),
]
const enough = { observations: points, events: [] }

test('超过安全整数的最后实测仍可精确核对已达目标，向前外推保留数值范围错误', () => {
  const level = '9007199254740993'
  const raw = 9007199254740993n ** 3n
  const h = { observations: [obs('large', 12, level)], events: [] }
  for (const goal of [
    { kind: 'level', level },
    { kind: 'power', powerRaw: String(raw - 1n) },
  ] as const)
    expect(predict(h, at(12), goal)).toMatchObject({
      status: 'ok',
      reached: true,
      etaHours: 0,
      estimatedAt: at(12),
    })
  expect(
    predict(h, at(12), { kind: 'power', powerRaw: String(raw + 1n) }),
  ).toMatchObject({
    status: 'invalid_input',
  })
  expect(
    predict(h, at(12), { kind: 'hours', hours: 1 }).estimatedLevel,
  ).toBeUndefined()
  for (const query of [
    { kind: 'hours', hours: 0 },
    { kind: 'time', timestamp: at(12) },
  ] as const) {
    const atObservation = predict(h, at(12), query)
    expect(atObservation).toMatchObject({
      status: 'ok',
      estimatedLevel: level,
      levelPowerRaw: String(raw),
      estimatedAt: at(12),
    })
    expect(atObservation.continuousLevel).toBeUndefined()
  }
  expect(
    predict(
      h,
      at(12),
      { kind: 'level', level },
      {
        mode: 'MANUAL_SCENARIO',
        manualRateAaPerDay: -1,
      },
    ).status,
  ).toBe('invalid_input')
})
const initial: HistoryEvent[] = [
  {
    id: 'realm',
    type: 'realm_change',
    realmName: '甲',
    time: time(0),
    sequence: 0,
    source: 'manual',
  },
  {
    id: 'talent',
    type: 'talent_change',
    talentTier: 'I',
    time: time(0),
    sequence: 1,
    source: 'manual',
  },
]
const rebirth: HistoryEvent = {
  id: 'reset',
  type: 'rebirth',
  time: time(13),
  sequence: 0,
  source: 'manual',
}
const current = obs('new', 14, '1500000')
const both: ForecastHistory = {
  observations: [...points, current],
  events: [...initial, rebirth],
}

describe('同段速率与明确的回退', () => {
  test('MODEL-02/03：稳健斜率与首末均值给出实际证据，指定近期不会自动退回', () => {
    const fit = estimateRate(enough, at(12))
    expect(fit).toMatchObject({
      status: 'ok',
      modelId: 'recent_theil_sen_v1',
      rateAaPerDay: 52,
      observationIds: ['a', 'b', 'c'],
    })
    expect(fit.candidates[0]).toMatchObject({
      startAt: 0,
      endAt: at(12),
      pairCount: 3,
      excludedPairCount: 0,
    })
    expect(estimateRate(enough, at(6))).toMatchObject({
      modelId: 'segment_average_v1',
      rateAaPerDay: 28,
      observationIds: ['a', 'b'],
    })
    expect(estimateRate(enough, at(6), { mode: 'RECENT' })).toMatchObject({
      status: 'insufficient_data',
      observationIds: [],
    })
    expect(estimateRate(enough, at(6), { minSpanHours: 7 }).status).toBe(
      'insufficient_data',
    )
    expect(estimateRate(enough, at(12), { windowHours: 8 }).modelId).toBe(
      'segment_average_v1',
    )
  })
  test('所有合格点对的中位数，不对表现好的相邻点作筛选', () => {
    const data = {
      observations: [...points, obs('d', 18, '5000000')],
      events: [],
    }
    // Slopes sorted: 28, 52, 76, 165⅓, 234, 392.
    expect(estimateRate(data, at(18)).rateAaPerDay).toBeCloseTo(
      (76 + (124 * 24) / 18) / 2,
      10,
    )
    const flat = {
      observations: [obs('a', 0, '1'), obs('b', 6, '1'), obs('c', 12, '1')],
      events: [],
    }
    expect(estimateRate(flat, at(12)).status).toBe('insufficient_data')
  })
  test('MODEL-06：同刻、恰好 10 分钟的点对都排除；最小间隔可配置', () => {
    const data = {
      observations: [
        ...points,
        obs('extra', 0, '1000000', 3),
        obs('ten', 1 / 6, '1000001'),
      ],
      events: [],
    }
    expect(estimateRate(data, at(12)).candidates[0]).toMatchObject({
      pairCount: 7,
      excludedPairCount: 3,
    })
    expect(
      estimateRate(data, at(12), { minPairMinutes: 0 }).candidates[0],
    ).toMatchObject({ pairCount: 9, excludedPairCount: 1 })
    expect(
      estimateRate(
        { observations: [points[0], obs('z', 0, '1234567')], events: [] },
        0,
      ).status,
    ).toBe('insufficient_data')
  })
  test('MODEL-04/05：相同且有证据的环境、已完成周期才进入先验；优先包围等级的点对', () => {
    const fit = estimateRate(both, at(14))
    expect(fit).toMatchObject({
      modelId: 'historical_same_context_v1',
      rateAaPerDay: 28,
      observationIds: ['a', 'b'],
      sourceCycleIds: ['cycle:a'],
    })
    expect(fit.candidates[2].eventIds).toEqual(['realm', 'talent', 'reset'])
    expect(projectForecast(fit, { kind: 'hours', hours: 1 }).modelId).toBe(
      'latest_interval_v1',
    )
    expect(
      predict(
        both,
        at(14),
        { kind: 'hours', hours: 1 },
        { mode: 'AUTO_BASELINE' },
      ).risk,
    ).toBe('high')
    for (const events of [[rebirth], [initial[0], rebirth]]) {
      const history = { events, observations: [...points, obs('new', 14, '1')] }
      expect(estimateRate(history, at(14)).status).toBe('insufficient_data')
    }
    // A level-one record alone completes the previous round.
    expect(
      estimateRate(
        { observations: [...points, obs('new', 14, '1')], events: initial },
        at(14),
      ).modelId,
    ).toBe('historical_same_context_v1')
    const upgraded: HistoryEvent = {
      id: 'upgrade',
      type: 'upgrade',
      upgradeName: '强化',
      time: time(13),
      sequence: 1,
      source: 'manual',
    }
    expect(
      estimateRate({ ...both, events: [...both.events, upgraded] }, at(14))
        .status,
    ).toBe('insufficient_data')
  })
  test('近期、段平均、先验、手动皆无法跨越末次实测后已发生的重要事件', () => {
    for (const event of [
      { ...initial[0], time: time(13) },
      {
        id: 'upgrade',
        type: 'upgrade' as const,
        upgradeName: '强化',
        time: time(13),
        sequence: 1,
        source: 'manual' as const,
      },
    ]) {
      const history = { ...enough, events: [event] }
      for (const mode of [
        'AUTO',
        'RECENT',
        'SEGMENT_AVG',
        'MANUAL_SCENARIO',
      ] as const) {
        const result = predict(
          history,
          at(13),
          { kind: 'level', level: '99000000' },
          { mode, manualRateAaPerDay: 42 },
        )
        expect(result.status).toBe('insufficient_data')
        expect(result.estimatedAt).toBeUndefined()
      }
    }
  })
  test('一次无转生证据的下降切断取样，并保留待核对提示', () => {
    const history = {
      ...enough,
      observations: [
        ...points,
        obs('drop', 18, '1500000'),
        obs('after', 24, '2500000'),
      ],
    }
    expect(estimateRate(history, at(18)).status).toBe('insufficient_data')
    const fit = estimateRate(history, at(24))
    expect(fit.observationIds).toEqual(['drop', 'after'])
    expect(fit.warnings.join()).toContain('待核实')
  })
})

describe('从上次记录外推及范围保护', () => {
  test('MODEL-07/08：目标已达无需速率；过期与高风险分别按阈值判断', () => {
    const one = { observations: points.slice(0, 1), events: [] }
    expect(predict(one, at(72), { kind: 'level', level: '1' })).toMatchObject({
      status: 'ok',
      reached: true,
      etaHours: 0,
      estimatedAt: 0,
      stale: false,
    })
    expect(predict(one, at(73), { kind: 'level', level: '1' })).toMatchObject({
      status: 'stale',
      reached: true,
      estimatedAt: 0,
      stale: true,
    })
    expect(predict(one, 0, { kind: 'level', level: '1000001' }).status).toBe(
      'insufficient_data',
    )
    const p = predict(enough, at(96), { kind: 'hours', hours: 12 })
    expect(p).toMatchObject({
      status: 'stale',
      lastObservedAt: at(12),
      estimatedAt: at(24),
      risk: 'high',
      estimatedPowerRaw: '65000000000000000000',
    })
    expect(predict(enough, at(12), { kind: 'hours', hours: 73 }).risk).toBe(
      'high',
    )
    expect(
      predict(
        enough,
        at(12),
        { kind: 'hours', hours: 24 },
        { highRiskHours: 12 },
      ).risk,
    ).toBe('high')
    expect(
      predict(
        enough,
        at(12),
        { kind: 'level', level: '3100000' },
        { highRiskLevelFactor: 1.01 },
      ).risk,
    ).toBe('high')
    expect(
      predict(
        enough,
        at(12),
        { kind: 'hours', hours: 72 },
        { highRiskLevelFactor: 5 },
      ).risk,
    ).toBe('medium')
  })
  test('指定时刻与相对小时等价；连续理论神力截尾后精确取整数立方根', () => {
    const anchored = { observations: [obs('tiny', 0, '1')], events: [] }
    const options = {
      mode: 'MANUAL_SCENARIO' as const,
      manualRateAaPerDay: 26e-18,
    }
    const p = predict(anchored, 0, { kind: 'hours', hours: 24 }, options)
    expect(p).toMatchObject({
      estimatedLevel: '3',
      estimatedPowerRaw: '27',
      estimatedPowerAa: '0.000000000000000027',
      observationIds: [],
    })
    expect(
      predict(anchored, 0, { kind: 'time', timestamp: at(24) }, options),
    ).toEqual(p)
    expect(
      predict(anchored, 0, { kind: 'hours', hours: 23.99 }, options)
        .estimatedLevel,
    ).toBe('2')
    expect(
      predict(anchored, 0, { kind: 'power', powerRaw: '26' }, options),
    ).toMatchObject({ targetLevel: '3', etaHours: 24, estimatedPowerRaw: '27' })
    expect(
      predict(anchored, 0, { kind: 'power', powerRaw: '0' }),
    ).toMatchObject({ etaHours: 0 })
    expect(
      predict(anchored, 0, { kind: 'time', timestamp: -1 }, options).status,
    ).toBe('invalid_input')
  })
  test('MODEL-06：拒绝坏输入和数值越界，不返回无效数字的预测', () => {
    for (const value of [NaN, Infinity, -1, 0])
      expect(
        estimateRate(enough, at(12), {
          mode: 'MANUAL_SCENARIO',
          manualRateAaPerDay: value,
        }).status,
      ).toBe('invalid_input')
    expect(estimateRate(enough, NaN).status).toBe('invalid_input')
    expect(
      estimateRate({ observations: [obs('bad', NaN, '1')], events: [] }, 0)
        .status,
    ).toBe('invalid_input')
    expect(
      estimateRate({ observations: [obs('bad', 0, '-100')], events: [] }, 0)
        .status,
    ).toBe('invalid_input')
    expect(
      estimateRate(
        { observations: [obs('bad', 0, '9'.repeat(256))], events: [] },
        0,
      ).status,
    ).toBe('invalid_input')
    expect(
      predict(enough, at(12), { kind: 'level', level: '9'.repeat(256) }).status,
    ).toBe('invalid_input')
    expect(predict(enough, at(12), { kind: 'hours', hours: NaN }).status).toBe(
      'invalid_input',
    )
    expect(
      predict(enough, at(12), { kind: 'hours', hours: 1e100 }).estimatedAt,
    ).toBeUndefined()
    expect(estimateRate({ observations: [], events: [] }, 0).status).toBe(
      'insufficient_data',
    )
  })
  test('MODEL-09/10：同刻截点独立于后续事件、实测与事后修订', () => {
    const boundary = obs('origin', 12, '3000000', 2)
    const later: HistoryEvent = {
      id: 'later',
      type: 'upgrade',
      upgradeName: '后续强化',
      time: time(12),
      sequence: 3,
      source: 'manual',
    }
    const revised = { ...obs('edit', 3, '999999'), editedAt: at(20) }
    const history = {
      observations: [
        points[0],
        points[1],
        boundary,
        obs('fast', 13, '9000000'),
        revised,
      ],
      events: [later],
    }
    const options = { through: boundary }
    const result = predict(
      history,
      at(12),
      { kind: 'hours', hours: 24 },
      options,
    )
    expect(result).toEqual(
      predict(
        { observations: [points[0], points[1], boundary], events: [] },
        at(12),
        { kind: 'hours', hours: 24 },
        options,
      ),
    )
    expect(
      predict(history, at(12), { kind: 'hours', hours: 24 }).estimatedAt,
    ).toBeUndefined()
    expect(
      predict(history, at(12), { kind: 'hours', hours: 24 }, options),
    ).toEqual(result)
  })
})

test('等级与神力已达目标跨环境仍然成立，转生后按新一轮判断', () => {
  const p = obs('last', 12, '1000')
  const realm: HistoryEvent = { ...initial[0], time: time(13) }
  for (const [low, high] of [
    [
      { kind: 'level', level: '900' },
      { kind: 'level', level: '1100' },
    ],
    [
      { kind: 'power', powerRaw: String(900n ** 3n) },
      { kind: 'power', powerRaw: String(1100n ** 3n) },
    ],
  ] as const) {
    const history = { observations: [p], events: [realm] }
    expect(predict(history, at(14), low)).toMatchObject({
      status: 'ok',
      reached: true,
      etaHours: 0,
      estimatedAt: at(12),
    })
    expect(predict(history, at(14), high).etaHours).toBeUndefined()
    const reset: HistoryEvent = {
      id: 'r',
      sequence: 2,
      type: 'rebirth',
      source: 'manual',
      time: time(14),
    }
    expect(
      predict({ ...history, events: [realm, reset] }, at(14), low),
    ).toMatchObject({ lastObservedLevel: '1', status: 'insufficient_data' })
  }
})

test('轮间速度只比较同环境同模型，区分缺上轮和零速率', () => {
  const first = [obs('a', 0, '1'), obs('b', 6, '1000')]
  const current = [obs('c', 24, '1'), obs('d', 30, '2000')]
  const measure = (
    observations: Observation[],
    events: HistoryEvent[] = initial,
  ) => estimateRate({ observations, events }, at(30))
  expect(measure(current).comparisonReason).toContain('尚无上一轮')
  expect(measure([...first, ...current], []).comparisonReason).toContain('环境')
  expect(
    measure([obs('a', 0, '500'), obs('b', 6, '500'), ...current])
      .comparisonReason,
  ).toContain('零')
})
