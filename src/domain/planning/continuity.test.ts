import { expect, test } from 'vitest'
import source from '../../../fixtures/level_history_2026.txt?raw'
import { blank, type Panel } from '../model'
import { parseText } from '../text'
import { DAY, HOUR, ZONE } from '../time'
import { confirmedRealm, timeline } from '../timeline'
import { planBudget } from './budget'
import { historicalRounds } from './history'
import { rounds } from './rounds'
import { replay, schedule } from './search'
import type { ScheduleInput } from './types'

const panel: Panel = { attack: '0', bonus: '0', crit: '0', exp: '0', other: '0' }
const input: ScheduleInput = {
  panel,
  targets: { attack: '1', bonus: '1', crit: '1' },
  mode: 'target',
  balance: '0',
  zone: ZONE,
  days: 7,
}
function sample(hour: number, level: number) {
  return {
    id: 'o' + hour,
    sequence: 2,
    source: 'manual' as const,
    observedRealm: '遗忘 IV',
    observedPanel: panel,
    level: String(level),
    time: {
      timestamp: Date.parse('2026-12-10T10:00:00+08:00') + hour * HOUR,
      precision: 'second' as const,
      timeZone: ZONE,
    },
  }
}

test('14 天内首转相差 36 秒，跨过历史覆盖上限只续算剩余增量', async () => {
  const observations = (await parseText(source, 'txt', ZONE)).rows
  const data = { ...blank(), observations, events: [confirmedRealm()] }
  const line = timeline(data, Date.parse('2026-12-08T00:32:00+08:00'))
  const fixed = { schedule: 'fixed', growth: 'auto', hours: 336, roundHours: 336 } as const
  const earlier = rounds(line, { ...fixed, firstHours: 111.63 })
  const later = rounds(line, { ...fixed, firstHours: 111.64 })
  expect(earlier.resets).toBe(1)
  expect(later.rows[1].level).toBe('12894234')
  const gain = Number(earlier.rows[1].level) - Number(later.rows[1].level)
  expect(gain).toBeGreaterThanOrEqual(0)
  expect(gain).toBeLessThan(1000)
  expect(earlier.rows[1].basis).toContain('超出')
  expect(earlier.rows[1].evidence).toContain(line.latest!.id)
  expect(earlier.difference!).toBeLessThan(0n)
  expect(
    rounds(line, { ...fixed, firstHours: 111.63, growth: 'historical' }).total,
  ).toBeUndefined()
  const second = timeline(data, Date.parse('2026-12-08T10:02:00+08:00'))
  function level(ms: number) {
    return Number(
      rounds(second, { ...fixed, firstHours: 0, roundHours: ms / HOUR, hours: 300 }).rows[1]
        .level,
    )
  }
  for (const sample of historicalRounds(second)) {
    const end = sample.points.at(-1)!.at - sample.start
    for (const delta of [1, 36000]) {
      const before = level(end - delta),
        after = level(end + delta)
      expect(after).toBeGreaterThanOrEqual(before)
      expect(after - before).toBeLessThanOrEqual(delta === 1 ? 1 : 2000)
    }
  }
})

test('日程在相同面板历史后只续算增量，关闭回退不造数据', () => {
  const observations = [
    [0, 1],
    [24, 100],
    [25, 1],
    [49, 100],
    [50, 1],
    [74, 10],
  ].map(([t, l]) => sample(t, l))
  const line = timeline({ ...blank(), observations }, observations.at(-1)!.time.timestamp)
  const get = (hours: number, fallbackRaw?: string) =>
    replay(line, { ...input, carry: false, fallbackRaw }, [[0, hours * HOUR]])[0].steps[1]
  expect(get(24).level).toBe('100')
  expect(get(25).level).toBeUndefined()
  expect(get(25, '0').level).toBe('100')
  expect(get(25, '24000000').level).toBe('125')
  expect(get(25, '0').evidence).toContain('o24')
})

test('单次购齐时刻独立于日网格，允许关闭窗口后顺延，扣除操作耗时', () => {
  const observations = [sample(0, 1), sample(24, 2000)]
  const line = timeline({ ...blank(), observations }, observations[1].time.timestamp)
  // The fixed-time schedule uses the measured rate. Its forecast is
  // intentionally independent of the prior-adjusted default budget ETA.
  const rate = 2000n ** 3n - 1n
  const needed = 2081n ** 3n - 2000n ** 3n
  const due = line.latest!.at + Number((needed * BigInt(DAY) + rate - 1n) / rate)
  const result = schedule(line, input)
  expect(result.best?.hitAt).toBe(due)
  expect(result.ties).toBe(1)
  expect(replay(line, input, [[due - line.latest!.at - 1]])[0].hitAt).toBeUndefined()
  const narrow = schedule(line, {
    ...input,
    window: { start: '10:00', end: '13:00' },
    overheadMinutes: 15,
  })
  expect(narrow.best?.hitAt).toBe(line.latest!.at + DAY + HOUR / 4)
  const morning = schedule(line, {
    ...input,
    window: { start: '09:00', end: '18:00' },
    overheadMinutes: 15,
  })
  expect(morning.best?.hitAt).toBe(due + HOUR / 4)
  const funded = schedule(line, { ...input, balance: '9000000000' })
  expect(funded.best?.offsets).toEqual([])
  expect(funded.ties).toBe(1)
  expect(schedule(line, { ...input, payout: 'unknown' }).best).toBeUndefined()
})

test('当前等级超过实录配对区间，不把历史门槛传作可用首转等级', () => {
  const archive = blank()
  archive.observations = [sample(0, 2), { ...sample(4, 3000), observedBalanceRaw: '0' }]
  archive.events = [
    {
      id: 'version',
      sequence: 1,
      source: 'manual',
      time: sample(0, 1).time,
      type: 'version_change',
      gameVersion: '1',
    },
  ]
  for (const [h, l] of [
    [1, 2000],
    [2, 2100],
    [3, 2050],
  ])
    archive.events.push({
      id: 'r' + h,
      sequence: 1,
      source: 'manual',
      time: sample(h, 1).time,
      type: 'rebirth',
      actualSettledPowerRaw: String(l ** 3),
      confirmedFinalLevel: String(l),
    })
  const opt = { ...input, archive, payout: 'paired' as const }
  const line = () => timeline(archive, archive.observations[1].time.timestamp)
  const invalid = planBudget(line(), opt)
  expect(invalid.at).toBeUndefined()
  expect(invalid.level).toBeUndefined()
  expect(invalid.payoutRange).toEqual({ first: 2000n, last: 2100n, threshold: 2081n })
  expect(invalid.warnings.join()).toContain('超出')
  expect(schedule(line(), opt).best).toBeUndefined()
  archive.observations[1].level = '2100'
  const valid = planBudget(line(), opt)
  expect(valid.level).toBe(2081n)
  expect(valid.at).toBe(line().latest!.at)
  archive.observations[1].level = '1999'
  const upcoming = planBudget(line(), opt)
  expect(upcoming.level).toBe(2081n)
  expect(upcoming.at).toBeGreaterThan(line().latest!.at)
  const best = schedule(line(), opt).best!
  expect(best.steps[0].level).toBe('2081')
  const before = replay(line(), opt, [[best.offsets[0] - 1]])[0]
  expect(before.steps[0].level).toBe('2080')
  expect(before.hitAt).toBeUndefined()
})

test('期初可部分购买时，先检查合并结算，再按购买后的面板求最早时刻', () => {
  const observations = [sample(0, 1), sample(24, 2000)]
  const line = timeline({ ...blank(), observations }, observations[1].time.timestamp)
  const options = {
    ...input,
    targets: { exp: '1', attack: '1', bonus: '1', crit: '1' },
    balance: '4000000000',
  }
  const immediately = schedule(line, options)
  expect(immediately.best?.offsets).toEqual([0])
  expect(immediately.singleResetAt).toBe(line.latest!.at)
  const later = { ...options, balance: '3000000000', fallbackRaw: '8000000000' }
  const delayed = schedule(line, later)
  expect(delayed.best?.steps[0].kind).toBe('purchase')
  expect(delayed.best?.offsets).toEqual([delayed.singleResetAt! - line.latest!.at])
  const before = replay(line, later, [[delayed.best!.offsets[0] - 1]])[0]
  expect(before.hitAt).toBeUndefined()
})
