import { describe, expect, it } from 'vitest'
import { blank, type Journal, type Fact, type Observation, type Panel } from './model'
import { DAY, HOUR, ZONE } from './time'
import { cube } from './power'
import { budget, combat } from './workbook'
import type { ScheduleInput, Candidate } from './planner'
import {
  freezePlan,
  followPlan,
  reviewPlans,
  validatePlan,
  validatePlanSource,
  planAdvice,
} from './planEvidence'

const start = Date.UTC(2026, 9, 21)
const horizon = 7 * DAY
const end = start + horizon
const details = (id: string, timestamp: number, sequence = 2) => ({
  id,
  sequence,
  source: 'manual' as const,
  time: { timestamp, precision: 'second' as const, timeZone: ZONE },
  firstKnownAt: timestamp + 100,
})
const panel = (n: number): Panel => ({
  exp: '0',
  attack: String(n),
  crit: String(n),
  bonus: String(n),
  other: '0',
})
const credit = cube('2000000')
function sample(mode: ScheduleInput['mode'] = 'target', at = start, n = 101, data = blank()) {
  const origin: Observation = {
    ...details('anchor' + at, at),
    firstKnownAt: at,
    level: '1000000',
    observedBalanceRaw: '0',
    observedPanel: panel(n),
    playerId: '001',
  }
  const marker: Observation = { ...details('initial' + at, at - DAY), level: '1' }
  data.observations.push(marker, origin)
  const input: ScheduleInput = {
    panel: panel(n),
    scope: combat,
    balance: '0',
    targets: panel(n + 1),
    mode,
    zone: ZONE,
    days: 7,
  }
  const cost = budget(input.panel, input.targets, combat).cost
  const amount = (credit - cost).toString()
  const target = at + horizon
  const chosen: Candidate = {
    title: '在第七天转生',
    offsets: [horizon],
    panel: panel(n + 1),
    balance: amount,
    score: String(n + 1),
    hitAt: mode === 'target' ? target : undefined,
    steps: [
      {
        kind: 'reset',
        at: target,
        end: target,
        activeMs: horizon,
        panel: panel(n + 1),
        balance: amount,
        level: '2000000',
        power: credit.toString(),
        payout: credit.toString(),
        spent: cost.toString(),
        evidence: [origin.id],
      },
    ],
  }
  const result = {
    origin: at,
    deadline: target,
    best: chosen,
    alternatives: [],
    offsets: [[horizon]],
  }
  const create = (when = at + 200) => freezePlan(data, '1', at, input, result, chosen, when)
  const entry = create()
  data.entries.push(entry)
  function execute(offset = 0, percent = 100n) {
    const time = target + offset
    const actual = (credit * percent) / 100n
    const reset = {
      ...details('reset' + at, time),
      type: 'rebirth' as const,
      confirmedFinalLevel: '2000000',
      actualSettledPowerRaw: String(actual),
    }
    const buy = {
      ...details('buy' + at, time, 4),
      firstKnownAt: time + 200,
      type: 'upgrade' as const,
      upgradeName: '强化',
      rebirthId: reset.id,
      costPowerRaw: cost.toString(),
      before: panel(n),
      after: panel(n + 1),
    }
    data.events.push(reset, buy)
    const balance = {
      id: 'money' + at,
      eventId: buy.id,
      source: 'manual' as const,
      phase: 'afterPurchase' as const,
      versions: [{ time: buy.time, knownAt: time + 300, powerRaw: String(actual - cost) }],
    }
    data.balances.push(balance)
    return { reset, buy, balance }
  }
  const review = (asOf = target + HOUR) => followPlan(entry, data, asOf, '1')
  return { data, input, result, chosen, origin, create, review, entry, execute }
}

describe('执行前保存当时的日程', () => {
  it('同一实测起点允许原样重试，选为另一条或过时不写入', () => {
    const { data, entry, chosen, create } = sample()
    expect(create(start + 900)).toEqual(entry)
    expect(data.entries).toHaveLength(1)
    expect(() => validatePlan(entry)).not.toThrow()
    expect(() => validatePlanSource(entry, data)).not.toThrow()
    chosen.offsets[0] -= DAY
    expect(() => create()).toThrow()
    data.entries = []
    expect(() => create(end + 1)).toThrow()
    expect(data.entries).toEqual([])
  })
  it('备份解析核对层级、来源、余额、选定时间和费用', () => {
    const { entry, data } = sample()
    for (const corrupt of [
      entry.payload.replace('"spent":"', '"spent":"-'),
      entry.payload.replace('"level":"2000000"', '"level":"1"'),
      entry.payload.replace('"payout":"', '"payout":"1'),
      entry.payload.replace('"001"', '1'),
      entry.payload.replace('"selected":0', '"selected":3'),
      entry.payload.replace('"anchorId":"anchor', '"anchorId":"已更改'),
    ]) {
      expect(corrupt).not.toBe(entry.payload)
      expect(() => validatePlan({ ...entry, payload: corrupt })).toThrow()
    }
    expect(() => validatePlan({ ...entry, kind: 'check' })).toThrow()
    expect(() => validatePlan({ ...entry, id: '伪造编号' })).toThrow()
    expect(() => validatePlan({ ...entry, createdAt: start - 1 })).toThrow()
    expect(() => validatePlanSource(entry, { ...data, observations: [] })).toThrow()
  })
  it('冻结前后的版本按知识截点重建，改过起点后不再评分，保留历史备份', () => {
    const { data, origin, entry, review } = sample()
    const at = start + HOUR
    const old: Fact = { ...origin }
    origin.level = '1000001'
    origin.editedAt = at
    origin.revisions = [{ row: old, until: at }]
    expect(review(at - 1).status).toBe('waiting')
    expect(review(at)).toMatchObject({
      status: 'missing',
      reason: expect.stringContaining('修订'),
    })
    expect(() => validatePlanSource(entry, data)).not.toThrow()
    expect(followPlan(entry, data, at, '2').status).toBe('missing')
    expect(reviewPlans(data, start, '1')).toEqual([])
  })
})

describe('只核对实际执行的方案', () => {
  it.each(['转生', '实测'] as const)('冻结后补入起点前的%s时暂停评分，保留原凭据', (kind) => {
    const { data, entry, execute, review } = sample()
    execute()
    expect(review().status).toBe('complete')
    const saved = entry.payload
    const earlier = { ...details('late', start - HOUR), firstKnownAt: end + 800 }
    if (kind === '转生') data.events.push({ ...earlier, type: 'rebirth' })
    else data.observations.push({ ...earlier, level: '999999' })
    expect(review(end + 700).status).toBe('complete')
    expect(review(end + 800).status).toBe('missing')
    expect(entry.payload).toBe(saved)
  })

  it('实际首转低于本轮实测，或本轮中途下降，均不能作为正常随访', () => {
    const { data, execute, review } = sample()
    const { reset } = execute()
    reset.confirmedFinalLevel = '999999'
    expect(review().status).toBe('deviated')
    reset.confirmedFinalLevel = '2000000'
    data.observations.push({ ...details('middle', start + HOUR), level: '999999' })
    expect(review().status).toBe('deviated')
    data.observations[2].level = '2000001'
    expect(review().status).toBe('deviated')
    data.observations[2].level = '2000000'
    expect(review().status).toBe('complete')
  })

  it('三维目标只核对所选购买，额外属性、过量升级或未付费均须单独复核', () => {
    const { execute, review } = sample()
    const { buy, balance } = execute()
    expect(review().status).toBe('complete')
    buy.after.other = '100'
    expect(review().status).toBe('deviated')
    buy.after.other = '0'
    buy.after.attack = '103'
    expect(review().status).toBe('deviated')
    buy.after.attack = '102'
    buy.costPowerRaw = '0'
    balance.versions[0].powerRaw = String(credit)
    expect(review().status).toBe('deviated')
  })
  it('起点面板只含目标所需的原值，实付回执补齐其余两项时可独立核对', () => {
    const { data, input, chosen, origin, create, execute } = sample()
    data.entries = []
    delete input.scope
    for (const key of ['exp', 'other'] as const) {
      delete input.panel[key]
      delete input.targets[key]
      delete origin.observedPanel![key]
      delete chosen.steps[0].panel[key]
    }
    const entry = create()
    data.entries.push(entry)
    const { buy } = execute()
    const review = () => reviewPlans(data, end + HOUR, '1')[0]
    expect(review().status).toBe('complete')
    buy.after.exp = '1'
    expect(review().status).toBe('deviated')
    delete buy.before.exp
    expect(review().status).toBe('missing')
  })
  it.each(['转生', '购买', '余额'] as const)(
    '提前填写的%s不能在未来自动变成执行证据',
    (part) => {
      const { execute, review } = sample()
      const { reset, buy, balance } = execute()
      if (part === '转生') reset.firstKnownAt = start + HOUR
      else if (part === '购买') buy.firstKnownAt = start + HOUR
      else balance.versions[0].knownAt = start + HOUR
      expect(review(start + HOUR).status).toBe('waiting')
      expect(review().status).toBe('missing')
      reset.firstKnownAt = buy.firstKnownAt = balance.versions[0].knownAt = end
      expect(review(end).status).toBe('complete')
    },
  )
  it('实结、实付和购后余额分别到齐后才计分，原始值误差保留一单位', () => {
    const { execute, review } = sample()
    const { buy, balance } = execute()
    buy.costPowerRaw = String(BigInt(buy.costPowerRaw) - 1n)
    balance.versions[0].powerRaw = String(BigInt(balance.versions[0].powerRaw) + 1n)
    expect(review(end - 1).status).toBe('waiting')
    expect(review(end + 299).status).not.toBe('complete')
    expect(review(end + 300)).toMatchObject({
      status: 'complete',
      panelError: 0n,
      balanceError: 1n,
      etaErrorMs: 0,
      deviations: [{ costError: -1n, settlementError: 0n, levelError: 0n }],
    })
    balance.versions[0].powerRaw = '0'
    expect(review().status).toBe('missing')
  })
  it.each([
    ['晚于购齐的同秒开轮', 6, 'complete'],
    ['早于购齐的同秒开轮', 3, 'deviated'],
  ] as const)('%s', (_, sequence, status) => {
    const { data, execute, review } = sample()
    execute()
    data.events.push({ ...details('later', end, sequence), type: 'rebirth' })
    expect(review().status).toBe(status)
  })
  it('同刻相邻的一笔 1 级只对应一次转生', () => {
    const { data, execute, review } = sample()
    execute()
    data.observations.push({ ...details('one', end, 3), level: '1' })
    expect(review().status).toBe('complete')
  })
  it('同一事件改到未来或晚获知时不借用最后一版，删除后只在原时点计分', () => {
    const { data, execute, review } = sample()
    const { buy } = execute()
    data.events.pop()
    data.deletions.push({
      id: buy.id,
      kind: 'event',
      source: 'manual',
      deletedAt: end + HOUR,
      row: buy,
    })
    expect(review(end + 599).status).toBe('complete')
    expect(review().status).toBe('missing')
  })
  it('改期超过五分钟另列，前后实测只对同档同一玩家有效', () => {
    const { data, execute, review } = sample()
    const { buy } = execute()
    data.observations.push({ ...details('other', end - HOUR), level: '1050000', playerId: '1' })
    expect(review().status).toBe('missing')
    data.observations.pop()
    buy.time.timestamp += 360_000
    expect(review().status).toBe('deviated')
    buy.time.timestamp = end
    buy.firstKnownAt = start
    expect(review().status).toBe('missing')
    buy.firstKnownAt = end + 200
    data.events.push({
      ...details('change', end - HOUR),
      type: 'realm_change',
      realmName: '另一处',
    })
    expect(review().status).not.toBe('complete')
  })
  it('提前一分钟购齐可直接核对，截止目标仍需终点证据', () => {
    const target = sample()
    target.execute(-60_000)
    expect(target.review()).toMatchObject({ status: 'complete', etaErrorMs: -60_000 })
    const { data, execute, review } = sample('deadline')
    const { balance } = execute(-60_000)
    expect(review().status).toBe('missing')
    const proof = {
      ...details('proof', end + DAY),
      level: '100',
      observedPanel: panel(102),
      observedBalanceRaw: balance.versions[0].powerRaw,
    }
    data.observations.push(proof)
    expect(review(end + DAY + 300).status).toBe('complete')
    proof.time.timestamp += 1000
    expect(review(end + DAY + 2000).status).toBe('missing')
    proof.time.timestamp = end + DAY
    data.events.push({
      ...details('extra', end + HOUR),
      type: 'upgrade',
      upgradeName: '额外购买',
      costPowerRaw: '0',
    })
    expect(review(end + DAY + 300).status).toBe('deviated')
  })
  it('购齐后出现的交易不改变已证实的期末', () => {
    const { data, execute, review } = sample('deadline')
    execute()
    data.events.push({
      ...details('extra', end + 60_000),
      type: 'upgrade',
      upgradeName: '额外购买',
      costPowerRaw: '0',
    })
    expect(review().status).toBe('complete')
  })
})

it('只有相同期限的独立执行可参加首转比较，完整候选在联合误差下重排', () => {
  const data: Journal = blank()
  const a = sample('target', start, 101, data)
  a.execute(0, 99n)
  const b = sample('target', start + 10 * DAY, 102, data)
  b.execute()
  const c = sample('target', start + 20 * DAY, 103, data)
  const reviews = reviewPlans(data, start + 20 * DAY, '1')
  expect(reviews).toHaveLength(2)
  const compare = (days: number) =>
    planAdvice(
      data,
      start + 20 * DAY,
      '1',
      { ...c.input, days },
      { ...c.result, offsets: [[0], [DAY], [horizon]] },
      [...reviews, reviews[0]],
      (factors) =>
        [0, DAY].map((offset) => ({
          ...c.chosen,
          offsets: [offset],
          hitAt:
            start +
            20 * DAY +
            (offset === 0 && (factors.payout ?? 1) < 1 ? 3 * DAY : DAY + offset),
        })),
    )
  expect(compare(90).accepted).toHaveLength(0)
  expect(compare(7)).toMatchObject({ status: 'observed', windows: [0, DAY] })
  expect(compare(7).accepted).toHaveLength(2)
})

it('拒绝超出操作窗口的冻结单、伪造的实测余额、缺少的期限步骤', () => {
  const { data, entry, origin } = sample('deadline')
  const window = entry.payload.replace(
    '"zone":"Asia/Shanghai"',
    '"zone":"Asia/Shanghai","window":{"start":"12:00","end":"13:00"}',
  )
  expect(() => validatePlan({ ...entry, payload: window })).toThrow()
  const missing = entry.payload
    .replace('"offsets":[604800000]', '"offsets":[604800000,604801000]')
    .replace('"deadline":' + end, '"deadline":' + (end + DAY))
  expect(() => validatePlan({ ...entry, payload: missing })).toThrow()
  origin.observedBalanceRaw = '9'
  expect(() => validatePlanSource(entry, data)).toThrow()
})

it('时钟回拨不能把已过的首笔交易变成预先选择', () => {
  const { data, input, result, chosen } = sample()
  data.entries = []
  chosen.steps[0].at = start
  chosen.steps[0].end = start
  chosen.offsets = [0]
  chosen.hitAt = start
  expect(() =>
    freezePlan(
      data,
      '1',
      start + 1000,
      input,
      { ...result, offsets: [[0]] },
      chosen,
      start + 2000,
    ),
  ).toThrow()
})

it('旧面板和新面板由分笔回执衔接，核对同一次转生后的总支出', () => {
  const { data, execute, review } = sample()
  const { buy } = execute()
  const midway = { ...panel(101), attack: '102' }
  const advance = budget(panel(101), midway).cost
  buy.sequence = 6
  buy.before = midway
  buy.costPowerRaw = String(BigInt(buy.costPowerRaw) - advance)
  data.events.push({
    ...details('part1', end, 4),
    type: 'upgrade',
    upgradeName: '先升攻击',
    before: panel(101),
    after: midway,
    rebirthId: buy.rebirthId,
    costPowerRaw: String(advance),
  })
  expect(review()).toMatchObject({ status: 'complete', deviations: [{ costError: 0n }] })
})

it('期限结束后才完成的操作与截止前执行分开', () => {
  const { execute, review } = sample()
  execute(60_000)
  expect(review().status).toBe('missed')
})

it('相邻 1 级已明确跳过最终等级时，不可重新采用转生行的旧等级', () => {
  const { data, execute, review } = sample()
  execute()
  data.observations.push({
    ...details('skipped', end, 3),
    level: '1',
    confirmedFinalLevel: null,
  })
  expect(review()).toMatchObject({
    status: 'missing',
    next: { kind: 'observation', edit: 'skipped' },
  })
})

it('改正匿名起点前唯一有身份的记录时，旧号不能继续参与评分', () => {
  const { data, origin, execute, create } = sample()
  const identity = { ...details('identity', start - 2 * HOUR), playerId: '001', level: '1200' }
  data.observations.push(identity)
  delete origin.playerId
  data.entries = []
  const issued = create()
  data.entries = [issued]
  execute()
  expect(followPlan(issued, data, end + HOUR, '1').status).toBe('complete')
  identity.playerId = '1'
  expect(followPlan(issued, data, end + HOUR, '1').status).toBe('missing')
})

it('起点先记 1 级再记同刻转生，关联结算在起点账内，不属于随访操作', () => {
  const { data, origin, input, result, chosen } = sample()
  data.entries = []
  origin.level = '1'
  delete origin.observedBalanceRaw
  data.observations[0].observedBalanceRaw = '0'
  data.events.push({
    ...details('prior-reset', start, 4),
    firstKnownAt: start,
    type: 'rebirth',
    actualSettledPowerRaw: '0',
  })
  const issued = freezePlan(data, '1', start, input, result, chosen, start + 200)
  expect(followPlan(issued, data, start + 1000, '1').status).toBe('waiting')
})

it.each([{ observedBalanceRaw: '12' }, { observedPanel: { attack: '105' } }])(
  '中途实测与收支不符时暂停核对，不能用后来的购后余额忽略冲突 %o',
  (observed) => {
    const { data, execute, review } = sample()
    execute()
    data.observations.push({
      ...details('intermediate', end - HOUR),
      level: '1800000',
      ...observed,
    })
    expect(review()).toMatchObject({
      status: 'missing',
      next: { kind: 'observation', edit: 'intermediate' },
    })
    data.observations.pop()
    data.observations.push({
      ...details('another', end - HOUR),
      level: '1800000',
      observedPanel: { attack: '101' },
    })
    expect(review().status).toBe('complete')
  },
)

it('同刻配对的 1 级也按来源顺序核对结算前、后的实录余额', () => {
  const { data, execute, review } = sample()
  execute()
  const one = { ...details('one', end, 3), level: '1', observedBalanceRaw: '0' }
  data.observations.push(one)
  expect(review().status).toBe('missing')
  one.sequence = 1
  expect(review().status).toBe('complete')
  one.observedBalanceRaw = credit.toString()
  expect(review().status).toBe('missing')
  one.sequence = 3
  expect(review().status).toBe('complete')
})
