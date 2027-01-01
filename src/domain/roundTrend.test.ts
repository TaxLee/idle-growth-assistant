import { expect, it } from 'vitest'
import history from '../../fixtures/level_history_2026.txt?raw'
import { decodeBackup, encodeBackup } from './archive'
import { check, checkTarget, checks } from './checks'
import { estimate, project } from './forecast'
import { blank, type Journal, type Timeline } from './model'
import { growthProjection } from './roundTrend'
import { parseText } from './text'
import { HOUR, DAY } from './time'
import { confirmedRealm, timeline } from './timeline'

const time = (h: number) => ({
  timestamp: h * HOUR,
  precision: 'minute' as const,
  timeZone: 'UTC',
})
function sample(levels = [1, 1000000], count = 3, known = true) {
  const d = blank('UTC')
  if (known)
    d.events.push({
      id: 'realm',
      source: 'manual',
      sequence: 0,
      type: 'realm_change',
      realmName: '遗忘 IV',
      time: time(0),
    })
  function add(level: number, h: number) {
    const sequence = d.observations.length + 1
    d.observations.push({
      id: 'p' + sequence,
      level: String(level),
      source: 'manual',
      time: time(h),
      sequence,
    })
  }
  for (let i = 0; i < count; i++)
    [1, 1000000, 1300000, 1500000].forEach((v, j) => add(v, 80 * i + 24 * j))
  levels.forEach((v, j) => add(v, 80 * count + 12 * j))
  return d
}
const view = (d: Journal) => timeline(d, d.observations.at(-1)!.time.timestamp)
function fallback(line: Timeline) {
  const f = growthProjection(line)
  expect(f.trend).toBeUndefined()
  const timestamp = line.asOf + DAY
  expect(f.at(timestamp)).toEqual(project(estimate(line), { kind: 'time', timestamp }))
}
it('公开第 17 轮只用第 14–16 轮定形，本轮最后三个有效区间定速', async () => {
  const d = blank()
  d.observations = (await parseText(history, 'txt', 'Asia/Shanghai')).rows
  d.events = [confirmedRealm()]
  const now = Date.parse('2026-12-04T00:00:00+08:00')
  const line = timeline(d, now)
  const f = growthProjection(line)
  expect(f.trend?.rounds).toEqual([14, 15, 16])
  expect(f.trend?.b).toBeCloseTo(0.303388428948, 10)
  expect(f.trend?.scale).toBeCloseTo(16.317301497898, 9)
  const day = f.at(now + DAY)
  expect(day.model).toBe('round_age_linear_v1')
  expect(day.pairCount).toBe(3)
  expect(Number(day.continuous! - line.latest!.power) / 1e18).toBeCloseTo(14.7096030423 * 24, 6)
  expect(day.power).toBe(BigInt(day.level!) ** 3n)
  expect(f.at(now).continuous).toBe(line.latest!.power)
  expect(f.at(now - 1).at).toBeUndefined()
  expect(f.at(Infinity).at).toBeUndefined()
  const prefix = { ...d, observations: d.observations.filter((x) => x.time.timestamp <= now) }
  expect(growthProjection(timeline(prefix, now)).at(now + DAY)).toEqual(day)
  fallback(timeline(d, Date.parse('2026-12-10T10:22:00+08:00')))
})
it('先验不足、断档、下降、玩家冲突、非正增长和短段完整回退', () => {
  for (const d of [
    blank(),
    sample([1]),
    sample([1, 100], 2),
    sample([1, 100, 99]),
    sample([1, 100, 100]),
  ])
    fallback(viewOrEmpty(d))
  for (const h of [0, 0.5, 25]) {
    const d = sample()
    d.observations.at(-1)!.time = time(240 + h)
    fallback(view(d))
  }
  const mixed = sample()
  mixed.observations[1].playerId = '1'
  mixed.observations.at(-1)!.playerId = '2'
  fallback(view(mixed))
  function viewOrEmpty(d: Journal) {
    return d.observations.length ? view(d) : timeline(d, 0)
  }
})
it('同名环境变更、首次秘境标记和历史日界缺口不借用旧轮', () => {
  for (const h of [230, 246, 253]) {
    const d = sample()
    d.events.push({ ...d.events[0], time: time(h), id: 'changed' })
    const line = timeline(d, 254 * HOUR)
    if (h === 246) expect(growthProjection(line).at(278 * HOUR).reason).toContain('换秘境')
    else fallback(line)
  }
  const d = sample()
  d.observations.splice(1, 1)
  fallback(view(d))
  const unmarked = sample(undefined, 3, false)
  expect(growthProjection(view(unmarked)).trend?.unlabelled).toBe(true)
  unmarked.observations.at(-1)!.observedRealm = '遗忘 IV'
  fallback(view(unmarked))
})
it('按连续神力积分，保留末段精确分数下限，覆盖短时、跨日、长时段及同刻替换', () => {
  const d = sample([1, 1000000, 1300000, 3000001])
  const a = view(d)
  const f = growthProjection(a)
  const end = a.latest!,
    prev = a.current!.points.at(-2)!
  expect(f.trend).toBeDefined()
  for (const dt of [1, 15990, HOUR, 24 * HOUR, 240 * HOUR]) {
    const p = f.at(end.at + dt)
    const floor = end.power + ((end.power - prev.power) * BigInt(dt)) / BigInt(end.at - prev.at)
    expect(p.continuous).toBe(floor)
  }
  d.observations.splice(-1, 0, {
    ...d.observations.at(-1)!,
    id: 'same-instant',
    level: '1900000',
    sequence: 0,
  })
  expect(growthProjection(view(d)).at(end.at + DAY).continuous).toBe(
    f.at(end.at + DAY).continuous,
  )
})
it('三轮跨日插值使用轮龄，转生起点与末条实测时间分开，毫秒级读数保持单调', () => {
  const d = sample()
  d.observations[1].time = time(19)
  d.observations[2].time = time(40)
  d.observations.splice(3, 0, {
    ...d.observations[2],
    id: 'later',
    level: '1450000',
    time: time(60),
  })
  const line = view(d),
    f = growthProjection(line)
  expect(f.trend?.rounds).toEqual([1, 2, 3])
  const t = line.latest!.at
  expect(f.at(t + HOUR + 1).continuous!).toBeGreaterThan(f.at(t + HOUR).continuous!)
  expect(f.at(t + DAY).continuous!).toBeGreaterThan(3n * 10n ** 18n)
})
it('新旧对账共享同一时刻也能独立保存，完整备份往返保留旧值和原始记录', async () => {
  const d = sample(),
    line = view(d)
  const at = checkTarget(line, 'overview')
  const before = structuredClone(d.observations)
  const old = check(line, project(estimate(line), { kind: 'time', timestamp: at }), 'overview')
  const next = check(line, growthProjection(line).at(at), 'overview')
  expect(next.id).not.toBe(old.id)
  d.entries = [old, next]
  const restored = await decodeBackup(encodeBackup(d))
  expect(restored.observations).toEqual(before)
  expect(restored.entries).toEqual(d.entries)
  expect(checks(restored, line.asOf).map((row) => row.model)).toContain('round_age_linear_v1')
})

it('日界两侧若有多笔同刻记录，按该时刻最后一笔校准，不让零间隔改动形状', () => {
  const d = sample()
  for (let i = 2; i >= 0; i--) {
    d.observations[i * 4 + 1].time = time(i * 80 + 12)
    d.observations[i * 4 + 2].time = time(i * 80 + 36)
    d.observations[i * 4 + 3].time = time(i * 80 + 48)
  }
  const shape = growthProjection(view(d)).trend?.b
  expect(shape).toBeCloseTo(0.30519, 4)
  for (let i = 2; i >= 0; i--) {
    d.observations.splice(i * 4 + 2, 0, {
      ...d.observations[i * 4 + 2],
      id: 'prior' + i,
      sequence: 0,
      level: '1100000',
    })
  }
  expect(growthProjection(view(d)).trend?.b).toBe(shape)
})

it('极端等级使未来十天超出安全范围时整条曲线回退，历史日界也不能越界', () => {
  const huge = view(sample([1, 6000000000000000]))
  expect(project(estimate(huge), { kind: 'hours', hours: 24 }).level).toBe('8653497421844450')
  fallback(huge)
  const d = sample()
  d.observations[1].level = '10000000000000000'
  d.observations[2].level = '13000000000000000'
  d.observations[3].level = '14000000000000000'
  fallback(view(d))
})

it('转生时刻另记更高等级时零间隔不计入首日提速，缺少三轮则回退', () => {
  const d = sample()
  d.observations.splice(1, 0, {
    ...d.observations[0],
    id: 'same-reset',
    sequence: 2,
    level: '1000000',
  })
  fallback(view(d))
})
it('只借用最近三个可用轮次，环境不相容、提速为负都不能外推', () => {
  const d = sample(undefined, 5)
  d.observations.splice(3 * 4 + 1, 1)
  expect(growthProjection(view(d)).trend?.rounds).toEqual([2, 3, 5])
  const slow = sample()
  for (let n = 0; n < 3; n++) slow.observations[4 * n + 2].level = '1100000'
  fallback(view(slow))
})

it('第17轮按同一曲线反解等级和非立方神力，超过图表十天仍求首次达标毫秒', async () => {
  const d = blank()
  d.observations = (await parseText(history, 'txt', 'Asia/Shanghai')).rows
  d.events = [confirmedRealm()]
  const now = Date.parse('2026-12-03T00:32:00+08:00'),
    line = timeline(d, now + HOUR)
  const f = growthProjection(line)
  for (const [goal, ms] of [
    [6000000n, 7498409],
    [8056448n, 86399983],
    [20000000n, 1792160924],
  ] as const) {
    const eta = f.predict({ kind: 'level', level: String(goal) })
    expect(eta).toMatchObject({
      at: now + ms,
      level: String(goal),
      power: goal ** 3n,
      model: 'round_age_linear_v1',
      reached: false,
    })
    for (const raw of [goal ** 3n, (goal - 1n) ** 3n + 1n])
      expect(f.predict({ kind: 'power', powerRaw: String(raw) })).toEqual(eta)
    expect(f.at(now + ms - 1).continuous!).toBeLessThan(goal ** 3n)
    expect(f.at(now + ms).continuous!).toBeGreaterThanOrEqual(goal ** 3n)
    expect(eta.rate).toBeCloseTo(
      ((Number(f.at(now + ms).continuous! - line.latest!.power) / 1e18) * DAY) / ms,
      9,
    )
  }
  const next = f.predict({ kind: 'hours', hours: 24 })
  expect(next).toEqual(f.at(now + DAY))
  expect(next.level).toBe('8056448')
  expect(next.rate).toBeCloseTo(334.7329696559, 8)
  expect(f.predict({ kind: 'level', level: '5730500' })).toMatchObject({
    at: now,
    reached: true,
  })
  expect(f.predict({ kind: 'power', powerRaw: '0' })).toMatchObject({
    at: now,
    reached: true,
    level: '1',
  })
  expect(f.predict({ kind: 'hours', hours: 0 }).power).toBe(5730500n ** 3n)
})
it('末段速度下限、穿越提速交点及单毫秒跳级时均取首次达标', () => {
  for (const [last, goal, ms] of [
    [1530000, 1630000, 23374753],
    [1530000, 2530000, 373090802],
    [3000001, 4000001, 64443784],
  ]) {
    const line = view(sample([1, 1000000, 1300000, last]))
    expect(growthProjection(line).predict({ kind: 'level', level: String(goal) }).at).toBe(
      line.asOf + ms,
    )
  }
  const high = view(sample([1, 1e15]))
  const f = growthProjection(high)
  expect(f.predict({ kind: 'level', level: '1000000000000001' }).at).toBe(high.asOf + 1)
  expect(f.predict({ kind: 'level', level: String(Number.MAX_SAFE_INTEGER) }).reason).toContain(
    '范围',
  )
})
it('无效目标、不可达日期和越界等级保留可见错误', () => {
  const f = growthProjection(view(sample([1, 2])))
  for (const query of [
    { kind: 'level', level: '0' },
    { kind: 'level', level: String(Number.MAX_SAFE_INTEGER) },
    { kind: 'level', level: '9007199254740992' },
    { kind: 'power', powerRaw: '-1' },
    { kind: 'hours', hours: -1e-10 },
    { kind: 'time', timestamp: Infinity },
    { kind: 'hours', hours: 1e20 },
  ] as const) {
    const p = f.predict(query)
    expect(p.at).toBeUndefined()
    expect(p.reason).toBeTruthy()
  }
})
it('用户选择的情景和非默认取样参数不被跨轮拟合覆盖，过期提醒不改变模型', () => {
  const line = view(sample())
  for (const options of [
    { mode: 'MANUAL_SCENARIO', manualRateAaPerDay: 55 },
    { mode: 'AUTO_BASELINE' },
    { mode: 'RECENT' },
    { mode: 'SEGMENT_AVG' },
    { windowHours: 3 },
    { minSpanHours: 1 },
    { minPairMinutes: 25 },
  ] as const) {
    const f = growthProjection(line, options)
    expect(f.trend).toBeUndefined()
    for (const q of [
      { kind: 'hours', hours: 12 },
      { kind: 'level', level: '1450000' },
    ] as const)
      expect(f.predict(q)).toEqual(project(estimate(line, options), q))
  }
  const later = timeline(sample(), line.asOf + 2 * HOUR)
  expect(
    growthProjection(later, { mode: 'AUTO', staleHours: 1 }).predict({
      kind: 'hours',
      hours: 6,
    }),
  ).toMatchObject({ model: 'round_age_linear_v1', stale: true })
  const short = view(sample(undefined, 2))
  const q = { kind: 'level', level: '1450000' } as const
  expect(growthProjection(short).predict(q)).toEqual(project(estimate(short), q))
})
it('独立页同一时刻的两版预测可并存及原样读回', async () => {
  const d = sample(),
    line = view(d)
  const query = { kind: 'hours', hours: 24 } as const
  const old = check(line, project(estimate(line), query), 'forecast')
  const next = check(line, growthProjection(line).predict(query), 'forecast')
  expect(old.id).not.toEqual(next.id)
  d.entries = [old, next]
  expect((await decodeBackup(encodeBackup(d))).entries).toEqual([old, next])
})

it('跨轮推算的依据包含三轮起点、两个日界的左右读数和本轮取样，不带无关末段', () => {
  const d = sample()
  d.observations[1].time = time(23)
  d.observations[2].time = time(47)
  d.observations[3].time = time(70)
  const f = growthProjection(view(d))
  const p = f.predict({ kind: 'level', level: '1500000' })
  expect(p.pairCount).toBe(1)
  expect(new Set(p.ids)).toEqual(
    new Set(['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p9', 'p10', 'p11', 'p13', 'p14']),
  )
})

function switched(known = true) {
  const d = sample([1, 600000, 1000000, 1300000, 1500000], 3, known)
  for (const p of d.observations.slice(-3)) p.observedRealm = '虚无 I'
  return d
}

it('跨秘境只共享提速形状，轮龄仍从转生开始，速度只来自换境后的实测', () => {
  const d = switched(true)
  const line = view(d),
    f = growthProjection(line)
  expect(f.trend?.rounds).toEqual([1, 2, 3])
  expect(f.trend?.pairCount).toBe(2)
  expect(f.trend?.b).toEqual(growthProjection(view(sample())).trend?.b)
  const b = f.trend!.b
  const scale = (v: number, start: number) =>
    v / 12 / (1 - (24 * b * Math.log1p(12 / (24 + start))) / 12)
  expect(f.trend?.scale).toBeCloseTo(
    (scale(1.3 ** 3 - 1, 24) + scale(1.5 ** 3 - 1.3 ** 3, 36)) / 2,
    12,
  )
  const day = f.predict({ kind: 'hours', hours: 24 })
  expect(day.model).toBe('cross_realm_linear_v1')
  const goal = f.predict({ kind: 'level', level: '2000000' })
  expect(f.at(goal.at! - 1).level).toBe('1999999')
  expect(f.at(goal.at!).level).toBe('2000000')
  expect(f.predict({ kind: 'power', powerRaw: String(2000000n ** 3n - 1n) }).at).toBe(goal.at)
  d.observations.at(-4)!.level = '800000'
  expect(growthProjection(view(d)).predict({ kind: 'hours', hours: 24 }).continuous).toBe(
    day.continuous,
  )
  expect(growthProjection(timeline(d, 264 * HOUR)).at(288 * HOUR).reason).toContain('换秘境')
  expect(growthProjection(timeline(d, 276 * HOUR)).trend?.pairCount).toBe(1)
})

it('跨境取最近三轮合格形状，前两天换境的轮次不参与，不借后知信息', () => {
  const d = sample([1, 900000, 1100000], 4)
  d.events.push({
    id: 'move',
    source: 'manual',
    sequence: 1,
    time: time(250),
    type: 'realm_change',
    realmName: '新秘境',
  })
  const f = growthProjection(view(d))
  expect(f.trend?.rounds).toEqual([1, 2, 3])
  expect(f.trend?.ids).not.toContain('p13')
  d.events.push({
    id: 'later',
    source: 'manual',
    sequence: 1,
    time: time(350),
    type: 'realm_change',
    realmName: '其他',
  })
  expect(growthProjection(view(d)).at(360 * HOUR)).toEqual(f.at(360 * HOUR))
  fallback(timeline(d, 351 * HOUR))
})

it('秘境切换不能掩盖版本、异能、强化、缺名或同名重设的证据边界', () => {
  for (const event of [
    { type: 'version_change', gameVersion: 'v1' },
    { type: 'talent_change', talentTier: 'III' },
    { type: 'upgrade', upgradeName: '生命' },
    { type: 'realm_change' },
    { type: 'realm_change', realmName: '遗忘 IV' },
  ] as const) {
    const d = switched()
    if (event.type === 'version_change' || event.type === 'talent_change')
      d.events.push({ id: 'before', sequence: 1, source: 'manual', time: time(0), ...event })
    d.events.push({ id: 'block', sequence: 2, source: 'manual', time: time(241), ...event })
    fallback(view(d))
  }
})

it('新跨境标记和旧自动预测同刻保存，完整备份不改写历史结果', async () => {
  const d = switched(true),
    line = view(d),
    query = { kind: 'hours', hours: 24 } as const
  d.entries = [
    check(line, project(estimate(line), query), 'forecast'),
    check(line, growthProjection(line).predict(query), 'forecast'),
  ]
  expect(d.entries[0].id).not.toBe(d.entries[1].id)
  const restored = await decodeBackup(encodeBackup(d))
  expect(restored.entries).toEqual(d.entries)
  expect(checks(restored, line.asOf).map((x) => x.model)).toContain('cross_realm_linear_v1')
})

it('出现秘境切换时停用无标签供体，保留明确标注和未发生变化的历史', () => {
  const d = switched(false)
  delete d.observations.at(-2)!.observedRealm
  const line = view(d)
  const f = growthProjection(line)
  expect(f.trend).toBeUndefined()
  expect(f.note).toContain('未标注秘境')
  expect(f.predict({ kind: 'hours', hours: 24 })).toEqual(
    project(estimate(line), { kind: 'hours', hours: 24 }),
  )
  expect(growthProjection(view(switched(true))).trend?.sharedShape).toBe(true)
  expect(growthProjection(view(sample(undefined, 3, false))).trend?.unlabelled).toBe(true)
})

it('同一天两次显式登记同名秘境，日期精度不放宽跨境限制', () => {
  for (const when of [
    time(244),
    { date: '1970-01-11', precision: 'date' as const, timeZone: 'UTC' },
  ]) {
    const d = sample([1, 1e6, 1.3e6])
    d.observations.at(-2)!.time = time(264)
    d.observations.at(-1)!.time = time(276)
    d.events.push(
      { ...d.events[0], realmName: '湮灭次元', id: 'a', time: when, type: 'realm_change' },
      { ...d.events[0], realmName: '湮灭次元', id: 'b', time: time(254), type: 'realm_change' },
    )
    expect(growthProjection(view(d)).trend).toBeUndefined()
  }
})

it('面板变化区间不能校速，新的连续区间仍可用，跨轮样本的前两天也须条件一致', () => {
  const d = switched()
  d.observations.at(-3)!.observedPanel = { exp: '1' }
  d.observations.at(-2)!.observedPanel = { exp: '101' }
  const changed = growthProjection(timeline(d, 276 * HOUR))
  expect(changed.trend).toBeUndefined()
  expect(changed.base.ids).not.toContain(d.observations.at(-3)!.id)
  expect(changed.note).toContain('属性面板')
  expect(growthProjection(view(d)).trend?.pairCount).toBe(1)
  const prior = sample()
  prior.observations[0].observedPanel = { exp: '1' }
  prior.observations[2].observedPanel = { exp: '101' }
  expect(growthProjection(view(prior)).trend).toBeUndefined()
})

it('未标秘境的历史仅在最近两次实测直接标注当前秘境时提供形状，日期事件不能替代标注', () => {
  const d = switched(false)
  const fit = growthProjection(view(d))
  expect(fit.trend?.unlabelled).toBe(true)
  expect(fit.trend?.sharedShape).toBe(true)
  expect(fit.trend?.scale).toBeCloseTo(growthProjection(view(switched())).trend!.scale, 12)
  delete d.observations.at(-1)!.observedRealm
  expect(growthProjection(view(d)).trend).toBeUndefined()
  const dateOnly = sample([1, 600000, 1000000, 1300000, 1500000], 3, false)
  dateOnly.events.push({
    type: 'realm_change',
    realmName: '虚无 I',
    id: 'day',
    sequence: 0,
    source: 'manual',
    time: { date: '1970-01-10', precision: 'date', timeZone: 'UTC' },
  })
  expect(growthProjection(view(dateOnly)).trend).toBeUndefined()
})

it('本轮明确换境后仅有作者先验时等待补测，已达标、手动和旧模型仍可用', () => {
  for (const event of [true, false]) {
    const d = sample([1, 1000000], 0)
    if (event) d.events.push({ ...d.events[0], time: time(6), id: 'switch' })
    else d.observations.at(-1)!.observedRealm = '新境'
    const line = view(d),
      f = growthProjection(line)
    expect(f.at(line.asOf + DAY).level).toBeUndefined()
    expect(f.at(line.asOf + 1).reason).toContain('换秘境')
    expect(f.at(line.asOf).level).toBe('1000000')
    expect(f.predict({ kind: 'level', level: '1000001' }).at).toBeUndefined()
    expect(f.predict({ kind: 'level', level: '1000000' }).reached).toBe(true)
    expect(project(estimate(line), { kind: 'hours', hours: 24 }).level).toBeDefined()
    expect(
      growthProjection(line, { mode: 'MANUAL_SCENARIO', manualRateAaPerDay: 1 }).at(
        line.asOf + DAY,
      ).level,
    ).toBeDefined()
    d.observations.push({
      ...d.observations.at(-1)!,
      id: 'later',
      time: time(18),
      level: '1100000',
    })
    expect(growthProjection(view(d)).at(42 * HOUR).level).toBeDefined()
  }
  const noEvent = sample([1, 1000000], 0, false)
  noEvent.observations.at(-1)!.observedRealm = '首次补标'
  expect(growthProjection(view(noEvent)).at(36 * HOUR).level).toBeDefined()
})
