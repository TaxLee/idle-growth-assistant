// Synthetic engineering histories. All five permanent attributes only increase.
// Player facts enter through the same transaction as the record form.
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { type HistoryRecord, type BalancePhase } from '../domain/history'
import { integerCubeRoot } from '../domain/power'
import { workbookCost } from '../domain/attributeBudget'
import { HistoryDatabase } from '../storage/db'
import { readHistory, saveRecord } from '../storage/history'
import { freezePlan } from '../storage/planTrials'
import { databaseName } from '../storage/slots'
import { exportBackup, restoreBackup, previewRestore } from '../storage/backup'
import { resetSlot } from '../storage/resetSlot'
import { runSchedule, type ScheduleRequest } from './scheduleRun'
import { followPlan } from './planFollowup'
import { dayMs as D } from './rates'
import { type PlanTrial } from './planTrial'
import { runBacktest, summarizeEvaluations } from './backtest'
import { currentRoundRate, projectForecast } from './predict'
import { timelineAt } from '../domain/timeline'
import { localDate } from '../domain/historyTime'
import fixture from '../../fixtures/level_history_2026.txt?raw'
import { previewImport } from '../import/records'
const zone = 'Asia/Shanghai'
const start = Date.UTC(2026, 1, 1)
const panel = (n: number) => ({
  attack: String(n),
  crit: String(n),
  bonus: String(n),
  exp: '0',
  other: '0',
})
const fields = (id: string, at: number) => ({
  id,
  time: { timestamp: at, precision: 'second' as const, timeZone: zone },
  sequence: 0,
  source: 'manual' as const,
})
let db: HistoryDatabase
beforeEach(async () => {
  db = new HistoryDatabase(databaseName('1'))
  await db.open()
})
afterEach(async () => {
  await db.delete()
})
async function enter(
  row: HistoryRecord,
  at: number,
  balances?: Partial<Record<BalancePhase, string>>,
  edit = false,
) {
  return saveRecord(
    row,
    {
      mode: edit ? 'edit' : 'create',
      asOf: at,
      expectedRevision: (await readHistory(db)).revision,
      position: edit ? 'keep' : 'last',
      balances,
    },
    db,
  )
}
async function seed() {
  await enter(
    {
      ...fields('version', start),
      type: 'version_change',
      gameVersion: '验证版',
    },
    start,
  )
  await enter(
    { ...fields('realm', start), type: 'realm_change', realmName: '遗忘 IV' },
    start,
  )
  await enter(
    {
      ...fields('birth', start + 1000),
      type: 'rebirth',
      confirmedFinalLevel: '50000',
      actualSettledPowerRaw: '0',
    },
    start + 1000,
  )
}
function query(req: ScheduleRequest) {
  const it = runSchedule(req, () => false)
  let r = it.next()
  while (!r.done) r = it.next()
  return r.value
}
async function request(
  at: number,
  n: number,
  mode: 'deadline' | 'target' = 'target',
  days = '7',
  fallback = '',
): Promise<ScheduleRequest> {
  const h = await readHistory(db)
  return {
    history: h,
    trials: h.planTrials,
    revision: h.revision,
    asOf: at,
    zone,
    slot: '1',
    values: { 'plan.common': String(n + 1) },
    form: {
      mode,
      days,
      overhead: '0',
      limited: false,
      open: '00:00',
      close: '23:59',
      fallback,
      custom: '',
    },
  }
}
async function observe(at: number, n: number, level: bigint, cash: bigint) {
  await enter(
    {
      ...fields('obs-' + at, at),
      level: String(level),
      observedPanel: panel(n),
      observedBalanceRaw: String(cash),
    },
    at,
  )
}
async function origin(
  at: number,
  n: number,
  cash: bigint,
  margin = 5n,
  slope = 8n,
  inheritState = false,
) {
  const cost = workbookCost(panel(n), panel(n + 1))
  const level = integerCubeRoot(cost - cash) + margin
  await observe(at - D, n, level - slope, cash)
  if (inheritState)
    await enter({ ...fields('obs-' + at, at), level: String(level) }, at)
  else await observe(at, n, level, cash)
}
async function execute(
  t: PlanTrial,
  n: number,
  payoutPercent = 100n,
  delta = 0,
) {
  const step = t.steps[0],
    at = t.anchor + step.offset + delta,
    level = BigInt(step.level)
  const actual = (level ** 3n * payoutPercent) / 100n
  const cost = workbookCost(panel(n), panel(n + 1))
  const cash = BigInt(t.balance) + actual - cost
  expect(cash).toBeGreaterThanOrEqual(0n)
  await enter(
    {
      ...fields('reset-' + at, at),
      type: 'rebirth',
      confirmedFinalLevel: String(level),
      actualSettledPowerRaw: String(actual),
    },
    at + 1000,
  )
  await enter(
    {
      ...fields('purchase-' + at, at),
      type: 'upgrade',
      upgradeName: '三维各升一点',
      rebirthId: 'reset-' + at,
      before: panel(n),
      after: panel(n + 1),
      costPowerRaw: String(cost),
    },
    at + 2000,
    { afterPurchase: String(cash) },
  )
  return cash
}
async function replay(
  percent = 100n,
  mode: 'target' | 'deadline' = 'target',
  slope = 8n,
  inheritFirstState = false,
) {
  await seed()
  let cash = 0n
  const tickets: PlanTrial[] = []
  for (let i = 0; i < 2; i++) {
    const at = start + (3 + i * 10) * D,
      n = 101 + i
    await origin(at, n, cash, 5n, slope, i === 0 && inheritFirstState)
    const req = await request(
      at,
      n,
      mode,
      '7',
      mode === 'deadline' ? '1000' : '',
    )
    const result = query(req)
    const draft = result.drafts?.find(
      (v) => v.draft.steps.length === 1 && v.draft.steps[0].offset === 7 * D,
    )?.draft
    expect(draft, result.error).toBeDefined()
    const t = await freezePlan(db, '1', draft!, () => at + 100)
    expect(await freezePlan(db, '1', draft!, () => at + 200)).toEqual(t)
    expect(followPlan(t, await readHistory(db), at + 1000, '1').status).toBe(
      'waiting',
    )
    cash = await execute(t, n, percent)
    const complete = followPlan(
      t,
      await readHistory(db),
      at + 7 * D + 2000,
      '1',
    )
    expect(complete, complete.reason).toMatchObject({
      status: 'complete',
      panelError: 0n,
    })
    tickets.push(t)
  }
  const at = start + 23 * D
  await origin(at, 103, cash, 5n, slope)
  return {
    req: await request(at, 103, mode, '7', mode === 'deadline' ? '1000' : ''),
    tickets,
    cash,
  }
}
it('合成 RP-08：同一玩家三维 101→102→103，冻结、真实回执、无需重复终点实测，最快达标建议及 90 天弃答', async () => {
  const { req, tickets } = await replay()
  const r = query(req)
  expect(r.advice, r.advice?.reason).toMatchObject({
    status: 'qualified',
    windows: [0],
    rounds: 2,
    checked: 2,
  })
  expect(
    r.followups?.map((f) => [
      f.panelError,
      f.etaErrorMs,
      f.deviations[0].settlementError,
      f.deviations[0].costError,
    ]),
  ).toEqual([
    [0n, 0, 0n, 0n],
    [0n, 0, 0n, 0n],
  ])
  expect(
    query({ ...req, form: { ...req.form, days: '90' } }).advice,
  ).toMatchObject({ status: 'projection', accepted: [] })
  expect(query({ ...req, slot: '2' }).advice?.accepted).toEqual([])
  expect(query({ ...req, trials: [] }).advice?.status).toBe('projection')
  const first = tickets[0],
    cut = first.anchor + 7 * D
  expect(followPlan(first, req.history, cut + 1500, '1').status).not.toBe(
    'complete',
  )
  const archive = await exportBackup(db)
  await resetSlot(db)
  db.close()
  db = new HistoryDatabase(databaseName('1'))
  await db.open()
  expect((await readHistory(db)).planTrials).toBeUndefined()
  await restoreBackup(archive, 'empty', db)
  expect(query(await request(req.asOf, 103)).advice?.status).toBe('qualified')
  expect((await previewRestore(archive, 'merge', db)).planTrials).toBe(0)
  const invalid = JSON.parse(archive)
  invalid.planTrials[0].steps[0].spent = '-3'
  await expect(
    previewRestore(JSON.stringify(invalid), 'merge', db),
  ).rejects.toThrow()
  const purchase = req.history.events.find((e) => e.type === 'upgrade')!
  await enter({ ...purchase, note: '核对' }, req.asOf + 1000, undefined, true)
  const corrected = await readHistory(db)
  expect(followPlan(first, corrected, cut + 2000, '1')).toEqual(
    followPlan(first, req.history, cut + 2000, '1'),
  )
  const gone = {
    ...corrected,
    events: corrected.events.filter((e) => e.id !== purchase.id),
    deletions: [
      {
        id: purchase.id,
        kind: 'event' as const,
        source: purchase.source,
        deletedAt: req.asOf + 2000,
        row: corrected.events.find((e) => e.id === purchase.id),
      },
    ],
  }
  expect(followPlan(first, gone, req.asOf + 2000, '1').status).toBe('missing')
  expect(followPlan(first, gone, cut + 2000, '1').status).toBe('complete')
})
it('真实 TXT 独立基线：335 条观测、17 轮，零份冻结留后，账目不足', async () => {
  const h = await previewImport(fixture, {
    format: 'txt',
    timeZone: zone,
    includeKnownRealmChange: true,
  })
  const req = await request(Date.parse('2026-12-08T10:02:00+08:00'), 0)
  const history = {
    observations: h.observations,
    events: h.events,
    balances: [],
    deletions: [],
  }
  const r = query({ ...req, history })
  expect(
    history.observations.filter((o) => o.time.timestamp <= req.asOf),
  ).toHaveLength(335)
  const prefix = timelineAt(history, req.asOf)
  expect(prefix.grouping.cycles).toHaveLength(17)
  const scores = summarizeEvaluations(
    runBacktest({ observations: prefix.obs, events: prefix.known }, [
      'AUTO',
    ]).filter((r) => r.horizon === 24),
  )
  expect(scores).toMatchObject({
    candidates: 335,
    scored: 228,
    reasons: expect.objectContaining({ exact: 2, interpolated: 226 }),
  })
  expect(scores.maeLevel).toBeCloseTo(38365.3947368421, 5)
  expect(r.capability).toBe('insufficient')
  expect(r.level).toBe('12904900')
  expect(r.search).toBeUndefined()
  expect(r.followups).toEqual([])
})

it('合成 RP-08：两次同路径联合偏差重放，立即转原先领先，按实际到账则延后更快', async () => {
  await seed()
  let cash = 0n
  const fallback = '100000000000'
  for (let i = 0; i < 2; i++) {
    const at = start + (3 + i * 10) * D,
      n = 101 + i
    await origin(at, n, cash, i === 0 ? -10n : 5n, 250n)
    const req = await request(at, n, 'target', '7', fallback)
    const r = query(req)
    const draft = r.drafts!.find(
      ({ draft }) =>
        draft.steps.length === (i === 0 ? 2 : 1) &&
        draft.steps.at(-1)!.offset === 7 * D,
    )!.draft
    const t = await freezePlan(db, '1', draft, () => at + 100)
    for (const [j, s] of t.steps.entries()) {
      const time = at + s.offset + (s.offset === 0 ? 1000 : 0),
        level = BigInt(s.level),
        raw = (level ** 3n * 99n) / 100n
      cash += raw
      await enter(
        {
          ...fields('stress-reset-' + time, time),
          type: 'rebirth',
          confirmedFinalLevel: s.level,
          actualSettledPowerRaw: String(raw),
        },
        time + 100,
        { afterSettlement: String(cash) },
      )
      if (j === t.steps.length - 1) {
        const cost = workbookCost(panel(n), panel(n + 1))
        cash -= cost
        expect(cash).toBeGreaterThanOrEqual(0n)
        await enter(
          {
            ...fields('stress-buy-' + time, time),
            type: 'upgrade',
            upgradeName: '三维',
            rebirthId: 'stress-reset-' + time,
            before: panel(n),
            after: panel(n + 1),
            costPowerRaw: String(cost),
          },
          time + 200,
          { afterPurchase: String(cash) },
        )
      }
    }
    const f = followPlan(t, await readHistory(db), at + 7 * D + 200, '1')
    expect(f, f.reason).toMatchObject({ status: 'complete', etaErrorMs: 0 })
  }
  const at = start + 23 * D
  await origin(at, 103, cash, 5n, 250n)
  const result = query(await request(at, 103, 'target', '7', fallback))
  expect(result.search?.best?.offsets[0]).toBe(0)
  expect(result.advice, result.advice?.reason).toMatchObject({
    status: 'observed',
    windows: expect.arrayContaining([0, D]),
    reason: expect.stringContaining('改变了首转排序'),
  })
})
it('合成 RP-08：期限以点数判并列，互不重叠计划才累计支持', async () => {
  const { req } = await replay(100n, 'deadline')
  const r = query(req)
  expect(r.advice).toMatchObject({
    status: 'observed',
    unit: '点',
    rounds: 2,
    windows: expect.arrayContaining([0, 7 * D]),
  })
  const duplicated = query({ ...req, trials: [req.trials![0], req.trials![0]] })
  expect(duplicated.advice?.accepted).toHaveLength(1)
})
it.each([false, true])(
  '合成 RP-08：7 天期限、操作用时占用窗口，期末最低项领先或同分（并列=%s）',
  async (tie) => {
    await seed()
    let cash = 0n,
      n = 1001
    for (let i = 0; i < 3; i++) {
      const at = start + (3 + i * 10) * D
      const cost = workbookCost(panel(n), panel(n + 1))
      const level = integerCubeRoot((cost * 18n) / 10n - cash)
      await observe(at - D, n, tie && i === 2 ? level - 1n : level / 2n, cash)
      await observe(at, n, level, cash)
      const req = await request(at, n, 'deadline')
      req.form.overhead = String(6.5 * 1440)
      const r = query(req)
      if (i === 2) {
        if (tie) {
          expect(r.advice, r.advice?.reason).toMatchObject({
            status: 'observed',
            windows: [0, D / 2],
            gap: 0n,
            reason: expect.stringContaining('并列'),
          })
          break
        }
        expect(r.advice, r.advice?.reason).toMatchObject({
          status: 'qualified',
          windows: [D / 2],
          unit: '点',
          gap: 1n,
          rounds: 2,
        })
        break
      }
      const draft = r.drafts!.find(
        ({ draft }) => draft.steps[0].offset === D / 2,
      )!.draft
      const t = await freezePlan(db, '1', draft, () => at + 100)
      const step = t.steps[0],
        reset = at + D / 2,
        end = at + 7 * D
      expect(step.after.attack).toBe(String(n + 2))
      const raw = BigInt(step.level) ** 3n
      const spent = workbookCost(panel(n), panel(n + 2))
      cash += raw - spent
      await enter(
        {
          ...fields('dc-reset-' + i, reset),
          type: 'rebirth',
          confirmedFinalLevel: step.level,
          actualSettledPowerRaw: String(raw),
        },
        reset + 1000,
      )
      await enter(
        {
          ...fields('dc-pay-' + i, end),
          type: 'upgrade',
          upgradeName: '三维加点',
          rebirthId: 'dc-reset-' + i,
          before: panel(n),
          after: panel(n + 2),
          costPowerRaw: String(spent),
        },
        end + 1000,
        { afterPurchase: String(cash) },
      )
      expect(
        followPlan(t, await readHistory(db), end + 1000, '1'),
      ).toMatchObject({ status: 'complete', panelError: 0n })
      n += 2
    }
  },
)

it('事后补记日期级强化只撤回起点账目受影响的随访', async () => {
  const { req, tickets } = await replay(100n, 'target', 8n, true)
  const known = req.asOf + 1000
  await enter(
    {
      ...fields('late-dated-upgrade', known),
      time: {
        precision: 'date',
        date: localDate(tickets[0].anchor - D, zone),
        timeZone: zone,
      },
      type: 'upgrade',
      upgradeName: '补记购买',
      costPowerRaw: '500',
    },
    known,
  )
  const history = await readHistory(db)
  expect(query({ ...req, history, asOf: known - 1 }).advice).toMatchObject({
    status: 'qualified',
    accepted: tickets.map((t) => t.id),
  })
  const after = query({ ...req, history, asOf: known })
  expect(after.followups?.map((r) => r.status)).toEqual(['missing', 'complete'])
  expect(after.advice).toMatchObject({
    status: 'observed',
    accepted: [tickets[1].id],
  })
})

it.each([
  ['购齐后转生', false, true, 'complete'],
  ['购齐后单独记 1 级', false, false, 'complete'],
  ['购齐前再次转生', true, true, 'deviated'],
  ['购齐前的 1 级与计划转生配对', true, false, 'complete'],
] as const)(
  '同刻按来源顺序核对随访：%s',
  async (_, before, reset, expected) => {
    const { req, tickets } = await replay()
    const t = tickets[0]
    const at = t.anchor + t.horizon
    await saveRecord(
      {
        ...fields('same-second', at),
        ...(reset ? { type: 'rebirth' as const } : { level: '1' }),
      },
      {
        mode: 'create',
        asOf: req.asOf,
        expectedRevision: req.revision,
        position: before ? { beforeId: 'purchase-' + at } : 'last',
      },
      db,
    )
    const follow = followPlan(t, await readHistory(db), req.asOf, '1')
    expect(follow.status, follow.reason).toBe(expected)
  },
)

it.each([
  ['先买后转', true, 'complete'],
  ['先转后买', false, 'deviated'],
] as const)('期初现款购买与首次转生同刻：%s', async (_, buyFirst, expected) => {
  await seed()
  const anchor = start + 3 * D
  const cash = workbookCost(panel(101), panel(102))
  await observe(anchor, 101, 10000000n, cash)
  const req = await request(anchor, 102, 'target', '7', '100')
  req.form.custom = '0.001'
  const draft = query(req).drafts!.find((p) => p.label === '自定日程')!.draft
  expect(draft.initialSpend).toBe(String(cash))
  const t = await freezePlan(db, '1', draft, () => anchor + 300)
  const at = anchor + 86000
  const level = t.steps[0].level
  const settled = BigInt(level) ** 3n
  const initial: HistoryRecord = {
    ...fields('initial-buy', at),
    type: 'upgrade',
    upgradeName: '现款购买',
    before: panel(101),
    after: panel(102),
    costPowerRaw: String(cash),
  }
  const reset: HistoryRecord = {
    ...fields('reset', at),
    type: 'rebirth',
    confirmedFinalLevel: level,
    actualSettledPowerRaw: String(settled),
  }
  for (const row of buyFirst ? [initial, reset] : [reset, initial])
    await enter(row, at + 1000)
  const cost = workbookCost(panel(102), panel(103))
  await enter(
    {
      ...fields('linked-buy', at),
      type: 'upgrade',
      rebirthId: reset.id,
      upgradeName: '实结后购买',
      before: panel(102),
      after: panel(103),
      costPowerRaw: String(cost),
    },
    at + 2000,
    { afterPurchase: String(settled - cost) },
  )
  const follow = followPlan(t, await readHistory(db), at + 3000, '1')
  expect(follow.status, follow.reason).toBe(expected)
})

it.each([
  ['截止时已有购后余额', true, 'complete'],
  ['截止后的面板实测前还有交易', false, 'deviated'],
] as const)('截止后追加关联购买：%s', async (_, direct, expected) => {
  await seed()
  const anchor = start + 3 * D
  await origin(anchor, 101, 0n)
  const req = await request(anchor, 101, 'deadline', '7', '1000')
  const draft = query(req).drafts!.find(
    (p) => p.draft.steps.length === 1 && p.draft.steps[0].offset === 7 * D,
  )!.draft
  const t = await freezePlan(db, '1', draft, () => anchor + 100)
  const delta = direct ? 0 : -60000
  const cash = await execute(t, 101, 100n, delta)
  const end = anchor + t.horizon
  // Without the deadline receipt, only this later reading brackets the endpoint.
  const check = end + 10 * 60000
  if (!direct) await observe(check, 102, 300n, cash)
  expect(followPlan(t, await readHistory(db), check, '1').status).toBe(
    'complete',
  )

  // The extra transaction changes none of the five tracked attributes or cash.
  // Its position relative to the reading still matters for endpoint evidence.
  await enter(
    {
      ...fields('later-purchase', end + 60000),
      type: 'upgrade',
      rebirthId: 'reset-' + (end + delta),
      upgradeName: '补记后续强化',
      costPowerRaw: '0',
      before: panel(102),
      after: panel(102),
    },
    check + 1000,
  )
  const follow = followPlan(t, await readHistory(db), check + 1000, '1')
  expect(follow.status, follow.reason).toBe(expected)
})

it('合成：新知识、异环境、旧时刻及缺字段均不能抬高当前证据状态', async () => {
  const { req, tickets } = await replay()
  const first = tickets[0],
    end = first.anchor + first.horizon
  const late = structuredClone(req.history)
  const r = late.events.find(
    (e) => e.type === 'rebirth' && e.time.timestamp === end,
  )!
  delete r.firstKnownAt
  expect(followPlan(first, late, req.asOf, '1')).toMatchObject({
    status: 'missing',
    reason: expect.stringContaining('获知'),
  })
  const future = structuredClone(req.history)
  future.events
    .filter((e) => e.type === 'upgrade')
    .forEach((e) => {
      e.firstKnownAt = req.asOf + 1000
    })
  expect(query({ ...req, history: future }).advice?.accepted).toEqual([])
  const changed = {
    ...req.history,
    events: [
      ...req.history.events,
      {
        ...fields('new-version', req.asOf - 60000),
        type: 'version_change' as const,
        gameVersion: '另一个版本',
        firstKnownAt: req.asOf,
      },
    ],
  }
  expect(query({ ...req, history: changed }).advice?.status).not.toBe(
    'observed',
  )
  expect(
    query({ ...req, values: { 'plan.common': '105' } }).advice,
  ).toMatchObject({ status: 'projection', accepted: [] })
  const pending = query({
    ...req,
    trials: tickets.map((t) => ({
      ...t,
      cutoff: req.asOf + 1000,
      frozenAt: req.asOf + 2000,
    })),
  })
  expect(pending.advice).toMatchObject({ status: 'projection', accepted: [] })
  const costs = structuredClone(req.history)
  const buy = costs.events.find((e) => e.type === 'upgrade')!
  if (buy.type !== 'upgrade') throw Error()
  const receipt = costs.balances.find((b) => b.eventId === buy.id)!
  const old = BigInt(buy.costPowerRaw!)
  buy.costPowerRaw = String(old - 12345n)
  receipt.versions[0].powerRaw = String(
    BigInt(receipt.versions[0].powerRaw!) + 12345n,
  )
  const review = followPlan(first, costs, req.asOf, '1')
  expect(review).toMatchObject({
    status: 'complete',
    balanceError: 12345n,
    deviations: [expect.objectContaining({ costError: -12345n })],
  })
  const delayed = structuredClone(req.history)
  const p = delayed.events.find((e) => e.id === buy.id)!
  if (p.time.precision === 'date') throw Error()
  p.time.timestamp += 6 * 60000
  p.firstKnownAt = p.time.timestamp
  expect(followPlan(first, delayed, req.asOf, '1')).toMatchObject({
    status: 'deviated',
  })
})

it.each(['target', 'deadline'] as const)(
  '合成：%s 按实购时间或截止两侧实测核对，保存实际偏移',
  async (mode) => {
    const { req, tickets } = await replay(100n, mode)
    const t = tickets[0],
      end = t.anchor + t.horizon
    const h = structuredClone(req.history)
    for (const e of h.events)
      if (e.time.precision !== 'date' && e.time.timestamp === end)
        e.time.timestamp -= 60000
    for (const b of h.balances)
      for (const v of b.versions)
        if (v.time.timestamp === end) v.time.timestamp -= 60000
    if (mode === 'deadline') {
      expect(followPlan(t, h, end + 3000, '1').status).toBe('missing')
      h.observations.push({
        ...fields('later', end + 3 * 3600000),
        firstKnownAt: end + 3 * 3600000,
        level: '300',
        observedPanel: t.steps[0].after,
        observedBalanceRaw: t.steps[0].balance,
      })
    }
    const f = followPlan(t, h, end + 3 * 3600000, '1')
    expect(f, f.reason).toMatchObject({
      status: 'complete',
      deviations: [expect.objectContaining({ timingMs: -60000 })],
      panelError: 0n,
    })
    const prefix = timelineAt(h, t.cutoff)
    const ref = projectForecast(currentRoundRate(prefix), {
      kind: 'time',
      timestamp: end - 60000,
    })
    expect(f.deviations[0].predictedGain).toBe(
      BigInt(ref.estimatedLevel!) - BigInt(t.level),
    )
    if (mode === 'target') expect(f.etaErrorMs).toBe(-60000)
    else expect(f.links.at(-1)?.id).toBe('later')
  },
)
it('合成：同一档、同一起点并发冻结只写一次，旧页面和改写后的来源失效', async () => {
  await seed()
  const at = start + 3 * D
  await origin(at, 101, 0n)
  const req = await request(at, 101)
  const choices = query(req).drafts!
  const draft = choices.find((v) => v.draft.steps[0].offset === 7 * D)!.draft
  const [t, retry] = await Promise.all([
    freezePlan(db, '1', draft, () => at + 100),
    freezePlan(db, '1', draft, () => at + 101),
  ])
  expect(t).toEqual(retry)
  expect(await db.planTrials.count()).toBe(1)
  await expect(
    freezePlan(
      db,
      '1',
      choices.find((v) => v.draft.selected !== draft.selected)!.draft,
      () => at + 200,
    ),
  ).rejects.toThrow('已冻结')
  const other = new HistoryDatabase(databaseName('2'))
  await other.open()
  try {
    expect(() => freezePlan(other, '2', draft)).toThrow('档位')
    await restoreBackup(await exportBackup(db), 'empty', other)
    expect(
      followPlan(t, await readHistory(other), at + 10000, '2').status,
    ).toBe('missing')
  } finally {
    await other.delete()
  }
  const originRow = req.history.observations.at(-1)!
  await enter(
    { ...originRow, level: String(BigInt(originRow.level) + 1n) },
    at + 3000,
    undefined,
    true,
  )
  expect(followPlan(t, await readHistory(db), at + 3000, '1')).toMatchObject({
    status: 'missing',
    reason: expect.stringContaining('修订'),
  })
  expect(followPlan(t, await readHistory(db), at + 1000, '1').status).toBe(
    'waiting',
  )
  await resetSlot(db)
  await expect(freezePlan(db, '1', draft, () => at + 3000)).rejects.toThrow(
    '重置',
  )
})
