import { test, expect } from 'vitest'
import type { HistoryEvent, Observation } from '../domain/history'
import { historyAt } from '../domain/timeline'
import { checkForecast, type ForecastCheck } from './forecastCheck'

const h = 3600000
function obs(
  id: string,
  hours: number,
  level: string,
  sequence = 0,
): Observation {
  return {
    id,
    level,
    sequence,
    source: 'manual',
    time: { precision: 'second', timeZone: 'UTC', timestamp: hours * h },
  }
}
const anchor = obs('a', 1, '4')
const saved: ForecastCheck = {
  id: 'test',
  originId: 'a',
  originAt: h,
  originLevel: '4',
  issuedAt: h,
  savedAt: h,
  targetAt: 25 * h,
  predictedLevel: '12',
  basis: 'observation',
  model: 'segment_average_v1',
}
function result(
  rows: Observation[],
  events: HistoryEvent[] = [],
  asOf = 27 * h,
) {
  return checkForecast(saved, historyAt([anchor, ...rows], events, asOf))
}
test('只用已可见的目标读数，按源序取同刻末条并精确计算有符号差值', () => {
  const rows = [obs('x', 25, '11'), obs('y', 25, '9007199254740994', 1)]
  expect(result(rows, [], 24 * h).level).toBeUndefined()
  expect(result(rows)).toMatchObject({
    source: '实测',
    difference: 9007199254740982n,
  })
  expect(result([]).level).toBeUndefined()
})
test('神力段内插值标明上下界，跨度过长及跨境、跨转生的区间不能插值', () => {
  const a = obs('left', 24, '8'),
    b = obs('right', 26, '12')
  expect(result([a, b])).toMatchObject({
    source: '插值',
    level: 10n,
    difference: -2n,
    points: [a, b],
  })
  expect(result([obs('late', 27, '12')]).level).toBeUndefined()
  const realm: HistoryEvent = {
    ...obs('realm', 25, '1'),
    type: 'realm_change',
    realmName: '遗忘 IV',
  }
  expect(result([a, b], [realm]).notes.join('')).toContain('秘境')
  expect(result([a, b], [realm]).level).toBeUndefined()
  expect(result([a, obs('reset', 24.5, '1'), b]).notes.join('')).toContain(
    '转生',
  )
})
test('中途换境后精确读数仍可查看，冻结值保持不变', () => {
  const changed = { ...obs('inRealm', 20, '8'), observedRealm: '遗忘 IV' }
  const starting = { ...anchor, observedRealm: '普通' }
  const res = checkForecast(
    saved,
    historyAt([starting, changed, obs('exact', 25, '11')], [], 27 * h),
  )
  expect(res).toMatchObject({ source: '实测', level: 11n })
  expect(res.notes.join('')).toContain('秘境')
  expect(saved.predictedLevel).toBe('12')
})

test('概览取屏幕更新时间的分钟作为次日对账时刻，等级表单可以精确录入', async () => {
  const { overviewDayTarget } = await import('./horizons')
  expect(overviewDayTarget(Date.UTC(2026, 11, 8, 3, 45, 36, 517))).toBe(
    Date.UTC(2026, 11, 9, 3, 45),
  )
})

test('真实历史把 12 月 8 日保存的次日预测与 12 月 9 日 15:45 的实测核对', async () => {
  const { default: raw } =
    await import('../../fixtures/level_history_2026.txt?raw')
  const { previewImport } = await import('../import/records')
  const { currentRoundRate, projectForecast } = await import('./predict')
  const { forecastCheckDraft, checkId } = await import('./forecastCheck')
  const { overviewDayTarget } = await import('./horizons')
  const history = await previewImport(raw, {
    format: 'txt',
    includeKnownRealmChange: true,
  })
  const issuedAt = Date.parse('2026-12-08T15:45:29+08:00')
  const prefix = historyAt(history.observations, history.events, issuedAt)
  const result = projectForecast(currentRoundRate(prefix), {
    kind: 'time',
    timestamp: overviewDayTarget(issuedAt),
  })
  const draft = forecastCheckDraft(result, 'view')!
  const saved = { ...draft, id: checkId(draft), savedAt: issuedAt }
  expect(checkForecast(saved, prefix).status).toBe('等待目标时刻')
  const full = historyAt(history.observations, history.events, saved.targetAt)
  expect(checkForecast(saved, full)).toMatchObject({
    source: '实测',
    level: 13797260n,
    difference: 13797260n - BigInt(result.estimatedLevel!),
  })
})

test('仅有日期的换境提示不确定，同刻转生在目标实测之后才发生时不误报', () => {
  const later: HistoryEvent = {
    id: 'reset-event',
    source: 'manual',
    sequence: 2,
    time: obs('t', 25, '1').time,
    type: 'rebirth',
  }
  const withReset = result([obs('earlier', 25, '10')], [later])
  expect(withReset).toMatchObject({ source: '转生起点', notes: ['中途转生'] })
  const date: HistoryEvent = {
    id: 'maybe',
    source: 'manual',
    sequence: 0,
    type: 'realm_change',
    realmName: '遗忘 IV',
    time: { date: '1970-01-02', precision: 'date', timeZone: 'UTC' },
  }
  expect(result([obs('x', 25, '12')], [date]).notes.join('')).toContain(
    '具体时间待核实',
  )
  const after: HistoryEvent = {
    ...later,
    type: 'realm_change',
    realmName: '遗忘 IV',
  }
  expect(result([obs('earlier', 25, '10')], [after]).notes).toEqual([])
})
