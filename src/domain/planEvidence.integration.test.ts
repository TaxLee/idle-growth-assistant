import { expect, it } from 'vitest'
import history from '../../fixtures/level_history_2026.txt?raw'
import { apply } from './actions'
import { combine, decodeBackup, encodeBackup } from './archive'
import { ledger } from './ledger'
import { blank, type GrowthEvent, type Journal, type Observation } from './model'
import { coverage } from './planEvidence/coverage'
import {
  freezePlan,
  followPlan,
  planAdvice,
  remapPlan,
  reviewPlans,
  validatePlan,
  validatePlanSource,
} from './planEvidence'
import { replay, schedule, type Candidate, type ScheduleInput } from './planner'
import { parseText } from './text'
import { DAY, HOUR, ZONE } from './time'
import { timeline, confirmedRealm } from './timeline'
import { combat } from './workbook'
import { validateJournal } from './validate'

const at = Date.parse('2026-12-08T10:02:00+08:00')
const panel = (n: string) => ({ attack: n, bonus: n, crit: n, exp: '0', other: '0' })
const fact = (id: string, timestamp: number) => ({
  id,
  source: 'manual' as const,
  sequence: 0,
  time: { timestamp, precision: 'second' as const, timeZone: ZONE },
})
function origin(data: Journal, anchor: number, n: number, previous = '39900') {
  const options: ScheduleInput = {
    panel: panel(String(n)),
    targets: panel(String(n + 1)),
    scope: combat,
    mode: 'target',
    days: 7,
    balance: '0',
    zone: ZONE,
  }
  for (const [time, level] of [
    [anchor - 24 * HOUR, '1'],
    [anchor - HOUR, previous],
    [anchor, '40000'],
  ] as const) {
    const reading: Observation = { ...fact('o' + time, time), level, playerId: '003' }
    if (time === anchor)
      Object.assign(reading, { observedPanel: options.panel, observedBalanceRaw: '0' })
    apply(data, { type: 'put', fact: reading, allowRisk: true }, time)
  }
  const line = timeline(data, anchor)
  return { line, options, scan: schedule(line, options) }
}
it('真实搜索、确认转生、关联购买、备份与重复合并保留首次购齐时间和原值', async () => {
  const data = blank()
  const { options, scan } = origin(data, at, 101)
  const chosen = scan.best!
  expect(chosen.hitAt).toBe(at)
  const entry = freezePlan(data, '1', at, options, scan, chosen, at + 15_000)
  data.entries.push(entry)
  const time = at + 40_000
  const step = chosen.steps[0]
  apply(
    data,
    {
      type: 'put',
      fact: {
        ...fact('reset', time),
        type: 'rebirth',
        confirmedFinalLevel: step.level,
        actualSettledPowerRaw: step.payout,
      },
    },
    time + 100,
  )
  expect(followPlan(entry, data, time + 100, '1').next).toMatchObject({
    kind: 'upgrade',
    rebirthId: 'reset',
  })
  apply(
    data,
    {
      type: 'put',
      afterId: 'reset',
      fact: {
        ...fact('receipt', time),
        type: 'upgrade',
        upgradeName: '三项',
        rebirthId: 'reset',
        before: options.panel,
        after: step.panel,
        costPowerRaw: step.spent,
      },
    },
    time + 300,
  )
  apply(
    data,
    { type: 'balance', eventId: 'receipt', phase: 'afterPurchase', powerRaw: step.balance },
    time + 500,
  )
  const restored = await decodeBackup(encodeBackup(data))
  expect(restored.entries).toEqual(data.entries)
  expect(combine(restored, data, 'merge').added).toBe(0)
  expect(reviewPlans(restored, time + 500, '1')[0]).toMatchObject({
    status: 'complete',
    panelError: 0n,
    balanceError: 0n,
    etaErrorMs: 40000,
    deviations: [{ actualLevel: '40000', costError: 0n, settlementError: 0n }],
  })
  expect(reviewPlans(restored, time + 500, '3')[0].status).toBe('missing')
  apply(restored, { type: 'delete', id: 'o' + at }, time + 600)
  const after = await decodeBackup(encodeBackup(restored))
  expect(followPlan(entry, after, time + 500, '1').status).toBe('complete')
  expect(followPlan(entry, after, time + 600, '1').status).toBe('missing')
})

it.each([
  [0, 15, 'complete'],
  [-1, 14, 'deviated'],
  [4, 11, 'deviated'],
  [4, 19, 'complete'],
] as const)(
  '冻结窗口内操作，首转偏差 %i 分钟、购买在第 %i 分钟，逐笔和总耗时均须符合',
  async (delay, finish, status) => {
    const data = blank()
    const { line, options } = origin(data, at, 101)
    const input = { ...options, window: { start: '21:15', end: '23:00' }, overheadMinutes: 15 }
    const result = schedule(line, input)
    const first = result.best!.steps[0]
    const entry = freezePlan(data, '1', at, input, result, result.best!, at + 100)
    data.entries.push(entry)
    const resetAt = first.at + delay * 60_000
    const paidAt = first.at + finish * 60_000
    apply(
      data,
      {
        type: 'put',
        fact: {
          ...fact('reset', resetAt),
          type: 'rebirth',
          actualSettledPowerRaw: first.payout,
          confirmedFinalLevel: first.level,
        },
      },
      resetAt + 100,
    )
    apply(
      data,
      {
        type: 'put',
        fact: {
          ...fact('receipt', paidAt),
          type: 'upgrade',
          upgradeName: '三项',
          rebirthId: 'reset',
          before: options.panel,
          after: first.panel,
          costPowerRaw: first.spent,
        },
      },
      paidAt + 100,
    )
    apply(
      data,
      { type: 'balance', eventId: 'receipt', phase: 'afterPurchase', powerRaw: first.balance },
      paidAt + 200,
    )
    const restored = await decodeBackup(encodeBackup(data))
    expect(reviewPlans(restored, paidAt + 300, '1')[0].status).toBe(status)
  },
)

it('两笔购买之间的等级实测照常核对，但不截断同一次购买', () => {
  const data = blank()
  const { options, scan } = origin(data, at, 101)
  const plan = freezePlan(data, '1', at, options, scan, scan.best!, at + 200)
  const time = at + 20_000
  const middle = { ...panel('101'), attack: '102' }
  data.events.push({
    ...fact('reset', time),
    firstKnownAt: time,
    type: 'rebirth',
    confirmedFinalLevel: '40000',
    actualSettledPowerRaw: '64000000000000',
  })
  for (const [id, offset, before, after, price, balance] of [
    ['first', 0, options.panel, middle, '15759000000000', '48241000000000'],
    ['second', 2000, middle, options.targets, '31518000000000', '16723000000000'],
  ] as const) {
    const purchase = fact(id, time + offset)
    data.events.push({
      ...purchase,
      sequence: 1,
      firstKnownAt: time + offset + 100,
      type: 'upgrade',
      upgradeName: id,
      rebirthId: 'reset',
      before,
      after,
      costPowerRaw: price,
    })
    data.balances.push({
      id: id + '-balance',
      eventId: id,
      source: 'manual',
      phase: 'afterPurchase',
      versions: [{ time: purchase.time, knownAt: time + offset + 200, powerRaw: balance }],
    })
  }
  const review = () => followPlan(plan, data, time + 3000, '1')
  expect(review().status).toBe('complete')
  const reading: Observation = {
    ...fact('midpoint', time + 1000),
    level: '2',
    firstKnownAt: time + 1100,
    observedPanel: middle,
    observedBalanceRaw: '48241000000000',
  }
  data.observations.push(reading)
  expect(followPlan(plan, data, time + 1200, '1')).toMatchObject({
    status: 'missing',
    next: { kind: 'upgrade', rebirthId: 'reset' },
    deviations: [{ actualCost: '15759000000000' }],
  })
  expect(review()).toMatchObject({
    status: 'complete',
    actualBalance: '16723000000000',
    finishedAt: time + 2000,
    deviations: [{ actualCost: '47277000000000', costError: 0n, purchaseTimingMs: 22000 }],
  })
  reading.observedBalanceRaw = '48241000000001'
  expect(review()).toMatchObject({ status: 'missing', next: { edit: 'midpoint' } })
  reading.observedBalanceRaw = '48241000000000'
  reading.observedPanel = panel('102')
  expect(review()).toMatchObject({ status: 'missing', next: { edit: 'midpoint' } })
  reading.observedPanel = middle
  reading.level = '1'
  expect(review().status).toBe('deviated')
  reading.level = '2'
  data.events = data.events.filter((e) => e.id !== 'second')
  data.balances = data.balances.filter((b) => b.eventId !== 'second')
  expect(followPlan(plan, data, at + 300000, '1').next?.kind).toBe('upgrade')
  expect(followPlan(plan, data, at + 300001, '1').status).toBe('missed')
})

it('实付报价必须按冻结时的来源版本还原，价格差一单位或缺价均不能通过备份复核', async () => {
  const data = blank()
  const { options } = origin(data, at, 0)
  const quote: GrowthEvent = {
    ...fact('paid', at - 2 * DAY),
    firstKnownAt: at - 2 * DAY,
    type: 'upgrade',
    upgradeName: '整笔报价',
    before: panel('0'),
    after: panel('1'),
    costPowerRaw: '200',
  }
  data.events.push(quote)
  const input: ScheduleInput = { ...options, cost: 'receipt', quotes: ledger(data, at).quotes }
  const result = schedule(timeline(data, at), input)
  expect(result.best?.steps[0]).toMatchObject({ spent: '200', evidence: ['paid'] })
  const entry = freezePlan(data, '1', at, input, result, result.best!, at + 200)
  data.entries.push(entry)
  const original = encodeBackup(data)
  expect((await decodeBackup(original)).entries).toEqual([entry])
  await expect(
    decodeBackup(original.replace('"costPowerRaw":"200"', '"costPowerRaw":"199"')),
  ).rejects.toThrow('实付报价')
  quote.costPowerRaw = '199'
  expect(() => validatePlanSource(entry, data)).toThrow('实付报价')
  expect(() => encodeBackup(data)).toThrow('实付报价')
  delete quote.costPowerRaw
  expect(() => validatePlanSource(entry, data)).toThrow('实付报价')
  quote.costPowerRaw = '200'
  quote.revisions = [{ row: { ...quote }, until: at + HOUR }]
  quote.editedAt = at + HOUR
  quote.costPowerRaw = '199'
  expect(() => validatePlanSource(entry, data)).not.toThrow()
})

it.each(['purchase', 'reset'] as const)(
  '整笔零价回执在 %s 时须核对实际购买，缺实付不得算零',
  async (kind) => {
    const data = blank()
    const { options } = origin(data, at, 0)
    const before = panel('0'),
      after = panel('1')
    const price: GrowthEvent = {
      ...fact('free', at - 2 * DAY),
      firstKnownAt: at - 2 * DAY,
      type: 'upgrade',
      upgradeName: '已记报价',
      before,
      after,
      costPowerRaw: '0',
    }
    data.events.push(price)
    const quotes = ledger(data, at).quotes
    expect(quotes).toMatchObject([{ id: 'free', cost: 0n }])
    const input: ScheduleInput = { ...options, cost: 'receipt', quotes }
    const reset = kind === 'reset'
    const balance = reset ? '64000000000000' : '0'
    const offsets = reset ? [0] : []
    const choice: Candidate = {
      title: '零价购买',
      steps: [
        {
          kind,
          at,
          end: at,
          activeMs: 0,
          panel: after,
          spent: '0',
          balance,
          evidence: ['free'],
          ...(reset && { level: '40000', payout: balance }),
        },
      ],
      offsets,
      balance,
      panel: after,
      hitAt: at,
    }
    const result = reset
      ? {
          origin: at,
          deadline: at + 7 * DAY,
          best: choice,
          alternatives: [],
          offsets: [offsets],
        }
      : schedule(timeline(data, at), input)
    const plan = freezePlan(data, '1', at, input, result, result.best!, at + 200)
    delete price.costPowerRaw
    expect(() => validatePlanSource(plan, data)).toThrow(/实付|报价/)
    price.costPowerRaw = '0'
    data.entries.push(plan)
    const time = at + 20_000
    if (reset)
      data.events.push({
        ...fact('reset', time),
        firstKnownAt: time,
        type: 'rebirth',
        confirmedFinalLevel: '40000',
        actualSettledPowerRaw: balance,
      })
    const review = () => followPlan(plan, data, time + 1000, '1')
    expect(review().next?.kind).toBe('upgrade')
    const actual = fact('actual', time)
    const purchase: GrowthEvent = {
      ...actual,
      sequence: 1,
      firstKnownAt: time + 100,
      type: 'upgrade',
      upgradeName: '当前购买',
      before,
      after,
      ...(reset && { rebirthId: 'reset' }),
    }
    data.events.push(purchase)
    data.balances.push({
      id: 'actual-balance',
      eventId: purchase.id,
      source: 'manual',
      phase: 'afterPurchase',
      versions: [{ time: actual.time, knownAt: time + 200, powerRaw: balance }],
    })
    expect(review()).toMatchObject({ status: 'missing', next: { edit: 'actual' } })
    purchase.costPowerRaw = '0'
    const restored = await decodeBackup(encodeBackup(data))
    expect(reviewPlans(restored, time + 1000, '1')[0]).toMatchObject({
      status: 'complete',
      actualBalance: balance,
      balanceError: 0n,
      etaErrorMs: 20000,
      deviations: [{ actualCost: '0', costError: 0n }],
    })
  },
)

it('零价购买仍需要前后面板的独立覆盖，单纯转生不算购买', () => {
  const data = blank()
  const { options, scan } = origin(data, at, 101)
  const best = scan.best!
  const step = { ...best.steps[0], kind: 'purchase' as const, spent: '0' }
  const covered = coverage([], options)
  expect(covered([{ ...best, steps: [step] }])).toContain('实付')
  expect(covered([{ ...best, steps: [{ ...step, panel: options.panel }] }])).toBeUndefined()
})

it('固定截点 335 条真实历史叠加明确的演示面板，逐项验证所有可冻结候选', async () => {
  const { rows, source } = await parseText(history, 'txt', ZONE)
  const data = blank()
  data.observations = rows
  data.sources.push(source)
  data.events.push(confirmedRealm())
  const line = timeline(data, at)
  expect(line.points).toHaveLength(335)
  expect(line.rounds).toHaveLength(17)
  expect(line.latest?.level).toBe('12904900')
  const actual = panel('16200')
  Object.assign(line.latest!.observation!, { observedPanel: actual, observedBalanceRaw: '0' })
  const common: ScheduleInput = {
    panel: actual,
    balance: '0',
    scope: combat,
    targets: panel('19000'),
    mode: 'target',
    zone: ZONE,
    days: 7,
  }
  const inputs: ScheduleInput[] = [
    common,
    {
      ...common,
      mode: 'deadline',
      days: 30,
      overheadMinutes: 15,
      fallbackRaw: '100000000000000',
    },
    {
      ...common,
      scope: undefined,
      targets: { ...panel('16500'), exp: '1.25', other: '1' },
      window: { start: '22:00', end: '04:00' },
    },
  ]
  let count = 0
  for (const input of inputs) {
    const result = schedule(line, input)
    expect(result.best).toBeDefined()
    const reviews = reviewPlans(data, at, '1')
    expect(
      planAdvice(data, at, '1', input, result, reviews, (f) =>
        replay(line, input, result.offsets, f),
      ).status,
    ).toBe('projection')
    for (const candidate of [result.best, ...result.alternatives]) {
      if (
        !candidate ||
        candidate.issue ||
        !candidate.steps.some((s) => s.kind === 'reset') ||
        (input.mode === 'target' && candidate.hitAt === undefined)
      )
        continue
      const saved = freezePlan(data, '1', at, input, result, candidate, at + 1)
      validatePlan(saved)
      expect(followPlan(saved, data, at + 2, '1').status).not.toBe('complete')
      count++
    }
  }
  expect(count).toBeGreaterThan(12)
  expect(data.entries).toEqual([])
})

it('按实付、同秒且顺序相反的两笔购买不能与先买后转混为一条', () => {
  const data = blank()
  const { line, options } = origin(data, at, 101)
  const cash = '47277000000000'
  data.observations.at(-1)!.observedBalanceRaw = cash
  const input = { ...options, balance: cash, targets: panel('103'), intervals: '0.001' }
  const scan = schedule(line, input)
  const candidate = scan.alternatives.find((c) => c.title === '自定日程') ?? scan.best!
  expect(candidate.steps[0].kind).toBe('purchase')
  expect(candidate.steps[1].kind).toBe('reset')
  const plan = freezePlan(data, '1', at, input, scan, candidate, at + 200)
  const t = at + 86000
  const first = candidate.steps[0],
    second = candidate.steps[1]
  data.events.push(
    {
      ...fact('initial', t),
      firstKnownAt: t,
      sequence: 1,
      type: 'upgrade',
      upgradeName: '期初',
      costPowerRaw: first.spent,
      before: options.panel,
      after: first.panel,
    },
    {
      ...fact('later', t),
      firstKnownAt: t,
      sequence: 2,
      type: 'rebirth',
      actualSettledPowerRaw: second.payout,
      confirmedFinalLevel: second.level,
    },
    {
      ...fact('last', t),
      firstKnownAt: t,
      sequence: 3,
      type: 'upgrade',
      upgradeName: '末笔',
      rebirthId: 'later',
      costPowerRaw: second.spent,
      before: first.panel,
      after: second.panel,
    },
  )
  data.balances.push({
    id: 'last-post',
    eventId: 'last',
    phase: 'afterPurchase',
    source: 'manual',
    versions: [{ knownAt: t, time: fact('receipt', t).time, powerRaw: second.balance }],
  })
  expect(followPlan(plan, data, at + DAY, '1').status).toBe('complete')
  data.events[0].sequence = 4
  expect(followPlan(plan, data, at + DAY, '1').status).toBe('deviated')
})

it.each([0, 7 * DAY])(
  '两份独立随访只对覆盖的同档位、同目标和同环境日程给出首转建议，样本时长 %i',
  (duration) => {
    const data = blank()
    const before = at - 3 * DAY
    apply(
      data,
      {
        type: 'put',
        fact: { ...fact('realm', before), type: 'realm_change', realmName: '遗忘 IV' },
      },
      before,
    )
    apply(
      data,
      {
        type: 'put',
        fact: {
          ...fact('version', before + 1000),
          type: 'version_change',
          gameVersion: '测试版',
        },
      },
      before + 1000,
    )
    for (let i = 0; i < 2; i++) {
      const time = at + i * 10 * DAY
      const { options, scan } = origin(data, time, 101 + i, '39999')
      const chosen = duration
        ? scan.alternatives.find(
            (row) => row.offsets.length === 1 && row.offsets[0] === duration,
          )!
        : scan.best!
      const plan = freezePlan(data, '1', time, options, scan, chosen, time + 200)
      data.entries.push(plan)
      const step = chosen.steps[0]
      const end = time + (duration || 1000)
      const rebirthId = 'reset' + i
      apply(
        data,
        {
          type: 'put',
          fact: {
            ...fact(rebirthId, end),
            type: 'rebirth',
            confirmedFinalLevel: step.level,
            actualSettledPowerRaw: step.payout,
          },
        },
        end + 100,
      )
      apply(
        data,
        {
          type: 'put',
          afterId: rebirthId,
          fact: {
            ...fact('receipt' + i, end),
            type: 'upgrade',
            upgradeName: '三项',
            rebirthId,
            before: options.panel,
            after: step.panel,
            costPowerRaw: step.spent,
          },
        },
        end + 300,
      )
      apply(
        data,
        {
          type: 'balance',
          eventId: 'receipt' + i,
          phase: 'afterPurchase',
          powerRaw: step.balance,
        },
        end + 500,
      )
      expect(followPlan(plan, data, end + 500, '1').status).toBe('complete')
    }
    const now = at + 20 * DAY
    const { line, options, scan } = origin(data, now, 103, '39999')
    const current = reviewPlans(data, now, '1')
    const compare = (input: ScheduleInput) =>
      planAdvice(data, now, '1', input, scan, current, (f) =>
        replay(line, input, scan.offsets, f),
      )
    expect(compare(options)).toMatchObject({
      status: duration ? 'qualified' : 'observed',
      windows: [0],
      checked: 2,
    })
    expect(
      compare({ ...options, panel: panel('107'), targets: panel('108') }).accepted,
    ).toHaveLength(0)
    expect(
      compare({ ...options, panel: panel('100'), targets: panel('101') }).accepted,
    ).toHaveLength(2)
    if (duration) {
      function rerun(extra: Partial<typeof scan>, reviews = current) {
        return planAdvice(data, now, '1', options, { ...scan, ...extra }, reviews, (f) =>
          replay(line, options, scan.offsets, f),
        )
      }
      expect(rerun({ cancelled: true }).status).not.toBe('qualified')
      expect(rerun({ offsets: Array.from({ length: 50001 }, () => [0]) }).checked).toBe(0)
      expect(
        rerun(
          {},
          current.map((r) => ({ ...r, etaErrorMs: DAY })),
        ).status,
      ).toBe('observed')
      expect(
        rerun(
          {},
          current.map((r) => ({
            ...r,
            deviations: r.deviations.map((d) => ({ ...d, actualLevel: '100000' })),
          })),
        ).status,
      ).toBe('observed')
    }
    expect(compare({ ...options, targets: panel('105') }).accepted).toHaveLength(0)
    expect(compare({ ...options, days: 90 }).accepted).toHaveLength(0)
    apply(
      data,
      {
        type: 'put',
        fact: {
          ...fact('version2', now - 5000),
          type: 'version_change',
          gameVersion: '新版本',
        },
      },
      now,
    )
    expect(compare(options).accepted).toHaveLength(0)
  },
)

it('首转提前一分钟，冻结曲线按实际时刻核对等级，计划时间差单列', async () => {
  const { forecast } = await import('./forecast')
  const data = blank()
  const { options } = origin(data, at, 101)
  data.observations[1].level = '30000'
  const line = timeline(data, at)
  const scan = schedule(line, options)
  const selected = scan.alternatives.find(
    (row) => row.offsets.length === 1 && row.offsets[0] === 7 * DAY,
  )!
  const step = selected.steps[0]
  const saved = freezePlan(data, '1', at, options, scan, selected, at + 10)
  const time = at + 7 * DAY - 60_000
  const result = forecast(line, { kind: 'time', timestamp: time })
  expect(result.level).toBeDefined()
  expect(result.level).not.toBe(step.level)
  apply(
    data,
    {
      type: 'put',
      fact: {
        ...fact('reset', time),
        type: 'rebirth',
        confirmedFinalLevel: result.level,
        actualSettledPowerRaw: String(result.power),
      },
    },
    time + 100,
  )
  const review = followPlan(saved, data, time + 101, '1')
  expect(review.deviations[0]).toMatchObject({
    timingMs: -60_000,
    referenceLevel: result.level,
    growthError: 0n,
    predictedGain: BigInt(result.level!) - 40_000n,
  })
  expect(review.deviations[0].levelError).toBe(BigInt(result.level!) - BigInt(step.level!))
})

it('未显示的日程也冻结评分，按原偏移重放与 256 个候选逐一相符', () => {
  const data = blank()
  const { line, options, scan } = origin(data, at, 101)
  const issued = freezePlan(data, '1', at, options, scan, scan.best!, at + 100)
  const { choices } = followPlan(issued, data, at + 300, '1').plan
  expect(choices).toHaveLength(256)
  const runs = replay(line, options, scan.offsets)
  for (const [index, c] of choices.entries()) {
    expect(c.offsets).toEqual(runs[index].offsets)
    expect(c.score).toBe(runs[index].score)
    expect(c.hitAt).toBe(runs[index].hitAt)
  }
})

it.each([0, 7 * DAY])(
  '合并异机计算器实测后冻结日程沿用本档编号和原评分，首次转生偏移 %i',
  async (offset) => {
    const local = blank()
    const { options } = origin(local, at, 101)
    local.observations[2].calculatorReading = { experiencePerMinute: '4', experienceUnit: 'AA' }
    const remote = structuredClone(local)
    remote.observations[2].id = '003'
    function issue(data: Journal) {
      const scan = schedule(timeline(data, at), options)
      const choice =
        offset === 0
          ? scan.best!
          : scan.alternatives.find((c) => c.offsets.length === 1 && c.offsets[0] === offset)!
      return freezePlan(data, '1', at, options, scan, choice, at + 10)
    }
    const reference = issue(local)
    const signed = issue(remote)
    remote.entries.push(signed)
    const backup = await decodeBackup(encodeBackup(remote))
    const { data } = combine(local, backup, 'merge')
    validateJournal(data)
    expect(data.aliases).toContainEqual({ id: '003', recordId: 'o' + at })
    expect(data.entries).toEqual([reference])
    const report = reviewPlans(data, at + 100, '1')[0]
    expect(report.plan.playerId).toBe('003')
    expect(report.plan.anchorId).toBe('o' + at)
    expect(report.plan.sources.some((s) => s.id === '003')).toBe(false)
    if (offset) {
      expect(report.plan.curve?.ids).toContain('o' + at)
      expect(report.plan.steps[0].evidence).toContain('o' + at)
    }
    expect(combine(data, backup, 'merge').added).toBe(0)
    expect((await decodeBackup(encodeBackup(data))).entries).toEqual([reference])
    expect(backup.entries).toEqual([signed])
    expect(local.entries).toHaveLength(0)
  },
)

it('只替换确定的轮次与环境编号，保留同名标签和未关联原文，拒绝合并不同依据', () => {
  const data = blank()
  const earlier = at - 2 * DAY
  apply(
    data,
    {
      type: 'put',
      fact: { ...fact('003', earlier), type: 'version_change', gameVersion: '003' },
    },
    earlier,
  )
  const { options, scan } = origin(data, at, 101)
  const signed = freezePlan(data, '2', at, options, scan, scan.best!, at + 10)
  const formatted = { ...signed, payload: '\n' + signed.payload + '\n' }
  const first = data.observations[0].id
  const last = data.observations[2].id
  expect(
    remapPlan(
      formatted,
      new Map([
        ['unrelated', 'new'],
        [first, first],
      ]),
    ),
  ).toBe(formatted)
  expect(() => remapPlan(signed, new Map([[first, last]]))).toThrow()
  data.events[0].id = 'replacement'
  data.observations[0].id = 'other-round'
  const mapped = remapPlan(
    signed,
    new Map([
      [first, 'other-round'],
      ['003', 'replacement'],
    ]),
  )
  data.entries.push(mapped)
  validateJournal(data)
  const { plan } = reviewPlans(data, at + 100, '2')[0]
  expect(plan).toMatchObject({
    slot: '2',
    roundId: 'other-round',
    anchorId: last,
    playerId: '003',
  })
  expect(plan.environment).toContain('"003",["replacement"]')
  expect(
    remapPlan(
      mapped,
      new Map([
        ['other-round', first],
        ['replacement', '003'],
      ]),
    ),
  ).toEqual(signed)
})
