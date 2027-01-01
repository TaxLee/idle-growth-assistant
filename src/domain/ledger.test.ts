import { describe, expect, it } from 'vitest'
import original from '../../fixtures/level_history_2026.txt?raw'
import exact from '../../fixtures/power_regression.json'
import { parseText } from './text'
import {
  blank,
  type Balance,
  type GrowthEvent,
  type Observation,
  type Panel,
  type Phase,
} from './model'
import {
  balancesAt,
  ledger,
  purchaseEvidenceValid,
  settlement,
  transactionInput,
} from './ledger'
import { parseInstant, HOUR } from './time'
import { receiptBudget } from './workbook'

const first = parseInstant('2026-12-04T12:00')
const t = first.timestamp
const when = (n: number) => ({ ...first, timestamp: t + n * HOUR })
const record = (id: string, n: number, sequence = 2) => ({
  id,
  time: when(n),
  source: 'manual' as const,
  sequence,
})
const all = { exp: '0', attack: '4', bonus: '5', crit: '6', other: '7' }
const reset: Extract<GrowthEvent, { type: 'rebirth' }> = { ...record('r', 1), type: 'rebirth' }
const item: Extract<GrowthEvent, { type: 'upgrade' }> = {
  ...record('u', 2),
  type: 'upgrade',
  upgradeName: '攻击',
  costPowerRaw: '3',
  before: all,
  after: { ...all, attack: '5' },
}
const obs: Observation = { ...record('o', 0), level: '12000000', observedPanel: all }
const one: Observation = { ...record('one', 1, 4), level: '1', confirmedFinalLevel: '12000000' }
const large = '100000000000000000000000001'
function reading(event: GrowthEvent, phase: Phase, powerRaw: string, knownAt = t): Balance {
  if (event.time.precision === 'date') throw Error('测试需要精确时刻')
  return {
    id: event.id + phase,
    phase,
    eventId: event.id,
    source: 'manual',
    versions: [{ knownAt, time: event.time, powerRaw }],
  }
}

describe('账本回放', () => {
  it('原始神力逐笔精确结转，不把理论立方或购买前的属性带入后续实测', () => {
    const h = blank()
    h.observations = [one, obs]
    h.events = [
      { ...item, rebirthId: 'r', after: { attack: '5' } },
      { ...reset, actualSettledPowerRaw: large },
    ]
    h.balances = [reading(reset, 'beforeSettlement', '0')]
    const view = ledger(h, t + 2 * HOUR)
    expect(view.balance).toBe(BigInt(large) - 3n)
    expect(view.panel).toEqual({ attack: '5' })
    expect(view.panels.get('one')).toEqual(all)
    expect(view.settlements).toMatchObject([
      { id: 'r', level: one.confirmedFinalLevel, amount: BigInt(large), panel: all },
    ])
    expect(view.balanceEvidence.map((p) => p.id)).toEqual(['rbeforeSettlement', 'r', 'u'])
    expect(view.quotes).toEqual([])
    expect(view.warnings.size).toBe(0)
    expect(ledger(h, t + HOUR - 1).balance).toBeUndefined()
    expect(h.events.map((e) => e.id)).toEqual(['u', 'r'])
  })
  it('同刻按顺序、所属事件编号、结算阶段取读数，结算不重复计入', () => {
    const h = blank()
    const same = { ...item, time: reset.time, id: 'a' }
    h.events = [{ ...reset, actualSettledPowerRaw: '2' }, same]
    h.balances = [
      reading(reset, 'afterSettlement', '3'),
      reading(reset, 'beforeSettlement', '1'),
      reading(same, 'afterPurchase', '1'),
    ]
    expect(balancesAt(h, t + HOUR).map((v) => v.phase)).toEqual([
      'afterPurchase',
      'beforeSettlement',
      'afterSettlement',
    ])
    expect(ledger(h, t + HOUR, same).balance).toBe(1n)
    const view = ledger(h, t + HOUR)
    expect(view.balance).toBe(3n)
    expect(view.balanceEvidence).toMatchObject([{ id: 'rafterSettlement', version: 0 }])
    expect(view.quotes).toMatchObject([{ id: 'a', cost: 3n }])
  })
  it('交易、余额、撤回和删除分别按获知时刻回放，包含同毫秒最后一次修改', () => {
    const h = blank()
    const cut = t + 2 * HOUR
    const event = { ...item, firstKnownAt: cut }
    h.observations = [{ ...obs, observedBalanceRaw: '9' }]
    const balance = reading(item, 'afterPurchase', '6', cut)
    for (const [knownAt, powerRaw] of [
      [cut + 1, '5'],
      [cut + 1, '4'],
      [cut + 2, null],
    ] as const)
      balance.versions.push({ time: when(2), knownAt, powerRaw })
    h.balances = [balance]
    h.deletions = [
      {
        id: 'u',
        kind: 'event',
        source: 'manual',
        deletedAt: cut + 3,
        row: {
          ...event,
          editedAt: cut + 1,
          costPowerRaw: '5',
          revisions: [{ row: event, until: cut + 1 }],
        },
      },
    ]
    expect(balancesAt(h, cut - 1)).toEqual([])
    expect(ledger(h, cut).balance).toBe(6n)
    expect(balancesAt(h, cut + 1)).toMatchObject([
      { powerRaw: '4', version: 2, knownAt: cut + 1, firstKnownAt: cut },
    ])
    expect(ledger(h, cut + 1).balance).toBe(4n)
    expect(balancesAt(h, cut + 2)).toEqual([])
    expect(ledger(h, cut + 2).balanceEvidence.map((p) => p.id)).toEqual(['o', 'u'])
    expect(ledger(h, cut + 3).balance).toBe(9n)
    expect(ledger(h, cut + 3).panel).toEqual(all)
  })
  it('遇到未知支出、单独的 1 级或日期购买中止余额链，新的独立读数可恢复', () => {
    const h = blank()
    h.observations = [{ ...obs, observedBalanceRaw: '9' }, one]
    expect(ledger(h, t + HOUR).balance).toBeUndefined()
    h.events = [
      { ...reset, actualSettledPowerRaw: '0' },
      { ...item, costPowerRaw: undefined, after: undefined },
    ]
    expect(ledger(h, t + HOUR).balance).toBe(9n)
    expect(ledger(h, t + 2 * HOUR).balance).toBeUndefined()
    expect(ledger(h, t + 2 * HOUR).panel).toEqual({})
    h.balances = [reading(item, 'afterPurchase', '0', t + 2 * HOUR)]
    expect(ledger(h, t + 2 * HOUR).balance).toBe(0n)
    h.events.push({
      ...item,
      id: 'd',
      time: { date: '2026-12-04', precision: 'date', timeZone: first.timeZone },
    })
    expect(ledger(h, t + 15 * HOUR).balance).toBeUndefined()
    expect(ledger(h, t + 15 * HOUR).panel).toEqual({})
    h.observations.push({
      ...record('fresh', 16),
      level: '2',
      observedPanel: { attack: '22' },
      observedBalanceRaw: '5',
    })
    expect(ledger(h, t + 16 * HOUR)).toMatchObject({ balance: 5n, panel: { attack: '22' } })
  })
  it('保留矛盾双方的精确值和属性，不以冲突交易余额规划', () => {
    const h = blank()
    h.observations = [{ ...obs, observedBalanceRaw: large }]
    h.events = [{ ...item, before: { ...all, attack: '3' } }]
    h.balances = [reading(item, 'afterPurchase', '0')]
    const view = ledger(h, t + 2 * HOUR)
    expect(view.balance).toBeUndefined()
    const warning = view.warnings.get('u')?.join('')
    expect(warning).toContain((BigInt(large) - 3n).toString())
    expect(warning).toContain('攻击力')
    h.observations.push({ ...record('fresh', 3), level: '3', observedBalanceRaw: '0' })
    expect(ledger(h, t + 3 * HOUR).balance).toBe(0n)
  })
  it('两名玩家的面板与余额不可共用', () => {
    const h = blank()
    h.observations = [
      { ...obs, playerId: '01', observedBalanceRaw: '7' },
      { ...one, playerId: '1' },
    ]
    h.events = [item]
    expect(ledger(h, t + 2 * HOUR)).toMatchObject({ balance: undefined, panel: {}, quotes: [] })
  })
})
describe('可用于规划的交易', () => {
  const opening = { ...obs, level: '1', observedBalanceRaw: '10' }
  const paid = { ...reset, confirmedFinalLevel: '2', actualSettledPowerRaw: '0' }
  const after = item.after!
  it('两次余额之间未记收支且读数不同，暂停结转，独立核对后可恢复零', () => {
    const h = blank()
    h.observations = [
      opening,
      { ...record('same', 1), level: '2', observedBalanceRaw: '10' },
      { ...record('different', 2), level: '3', observedBalanceRaw: '11' },
      { ...record('again', 3), level: '4', observedBalanceRaw: '0' },
    ]
    expect(ledger(h, t + HOUR).balance).toBe(10n)
    const issue = ledger(h, t + 2 * HOUR)
    expect(issue.balance).toBeUndefined()
    expect(issue.warnings.get('different')?.join('')).toMatch(/10.*11/)
    expect(issue.balanceIssue?.observationId).toBe('different')
    const recovered = ledger(h, t + 3 * HOUR)
    expect(recovered.balance).toBe(0n)
    expect(recovered.balanceIssue).toBeUndefined()
    expect(recovered.balanceEvidence.map((proof) => proof.id)).toEqual(['again'])
  })
  it('支付超过已有余额，或购买后实录与推算不同，均不能报价，修正后恢复', () => {
    const h = blank()
    h.observations = [opening]
    h.events = [item]
    const cut = t + 2 * HOUR
    const balance = reading(item, 'afterPurchase', '0', cut + 1)
    balance.versions.push({ knownAt: cut + 2, time: when(2), powerRaw: '7' })
    h.balances = [balance]
    expect(receiptBudget(all, after, ledger(h, cut).quotes)?.cost).toBe(3n)
    const conflict = ledger(h, cut + 1)
    expect(conflict.balance).toBeUndefined()
    expect(conflict.warnings.get('u')?.join('')).toMatch(/7.*0/)
    expect(receiptBudget(all, after, conflict.quotes)).toBeUndefined()
    expect(ledger(h, cut + 2)).toMatchObject({ balance: 7n, quotes: [{ cost: 3n }] })
    h.events = [{ ...item, costPowerRaw: '11' }]
    expect(ledger(h, cut)).toMatchObject({ balance: undefined, quotes: [] })
  })
  it('转生前后余额分别核对，矛盾实结不得用于拟合，零到账仍是已记事实', () => {
    const h = blank()
    h.observations = [opening]
    h.events = [paid]
    const at = t + HOUR
    expect(ledger(h, at)).toMatchObject({ balance: 10n, settlements: [{ amount: 0n }] })
    for (const phase of ['beforeSettlement', 'afterSettlement'] as const) {
      h.balances = [reading(paid, phase, '11')]
      expect(ledger(h, at)).toMatchObject({ balance: undefined, settlements: [] })
      expect(paid.actualSettledPowerRaw).toBe('0')
    }
  })
  it('面板冲突只停用争议项，购买后的其他属性和独立收支仍可用', () => {
    const h = blank()
    h.observations = [opening]
    h.events = [{ ...item, before: { ...all, exp: '1' } }]
    const view = ledger(h, t + 2 * HOUR)
    expect(view).toMatchObject({ balance: 7n, quotes: [], panel: { attack: '5' } })
    expect(view.panel.exp).toBeUndefined()
    expect(view.panelEvidence.exp).toBeUndefined()
    expect(view.panelIssues.exp).toMatch(/经验.*0.*1/)
    expect(view.panels.get(opening.id)).toEqual(all)
    h.observations.push({ ...record('fresh', 3), level: '10', observedPanel: { exp: '0' } })
    expect(ledger(h, t + 3 * HOUR)).toMatchObject({ panel: after, panelIssues: {}, quotes: [] })
  })
  it('相同版本名不代表同一段历史，同刻按来源顺序及获知截点取报价和实结', () => {
    const h = blank()
    h.observations = [opening]
    const v1 = { ...record('v1', -1), type: 'version_change' as const, gameVersion: '1' }
    const cut = t + 2 * HOUR
    const change = {
      ...v1,
      ...record('v2', 2, 4),
      gameVersion: '2',
      firstKnownAt: cut + 1,
    }
    h.events = [v1, paid, item, change]
    const usable = { quotes: [{ cost: 3n }], settlements: [{ amount: 0n }] }
    expect(ledger(h, cut)).toMatchObject(usable)
    expect(ledger(h, cut + 1, { ...item, at: cut })).toMatchObject(usable)
    expect(ledger(h, cut + 1)).toMatchObject({ balance: 7n, quotes: [], settlements: [] })
    h.events.push({ ...v1, ...record('back', 3) })
    expect(ledger(h, t + 3 * HOUR)).toMatchObject({ quotes: [], settlements: [] })
    h.events.push({
      ...item,
      ...record('new', 4),
      before: after,
      after: { ...after, attack: '6' },
    })
    expect(ledger(h, t + 4 * HOUR)).toMatchObject({ quotes: [{ id: 'new' }], balance: 4n })
  })
  it('实测沿用秘境可继续报价，实测换境或异能变化均中断旧价', () => {
    const h = blank()
    h.events = [item]
    const realm = '遗忘 IV'
    h.observations = [
      { ...opening, observedRealm: realm },
      { ...record('latest', 3), level: '3', observedRealm: realm },
    ]
    expect(ledger(h, t + 3 * HOUR).quotes).toHaveLength(1)
    h.observations.push({ ...record('changed', 4), level: '4', observedRealm: '遗忘 V' })
    expect(ledger(h, t + 4 * HOUR).quotes).toEqual([])
    h.events.push({ ...record('talent', 3), type: 'talent_change', talentTier: 'IV' })
    expect(ledger(h, t + 3 * HOUR).quotes).toEqual([])
  })
  it('后补的更早变更仍会改变留验前缀，连续的整笔购买不会改变前缀', () => {
    const h = blank()
    h.observations = [{ ...opening, observedRealm: '遗忘 IV' }]
    const cut = t + 2 * HOUR
    h.events = [
      { ...record('v2', -1), type: 'version_change', gameVersion: '2' },
      { ...record('v1', -2), type: 'version_change', gameVersion: '1', firstKnownAt: cut },
      item,
      {
        ...item,
        ...record('second', 3),
        before: after,
        after: { ...after, attack: '6' },
      },
    ]
    const training = ledger(h, cut - 1)
    const selected = ledger(h, cut)
    const next = ledger(h, cut + HOUR)
    expect(training.environment).toBeDefined()
    expect(training.environment).not.toBe(selected.environment)
    expect(selected.environment).toBe(next.environment)
    expect(next.quotes.map((q) => q.id)).toEqual(['u', 'second'])
    h.events.push({ ...record('same', 4), type: 'realm_change', realmName: '遗忘 IV' })
    expect(ledger(h, t + 4 * HOUR).quotes).toEqual([])
  })
  it('只有日期的环境变更从当天起中断旧价，次日也不能采用当天的回执', () => {
    const h = blank()
    h.events = [
      { ...item, ...record('early', -18) },
      {
        ...record('realm', 0),
        type: 'realm_change',
        realmName: '遗忘 IV',
        time: { date: '2026-12-04', precision: 'date', timeZone: first.timeZone },
      },
      { ...item, before: after, after: { ...after, attack: '6' } },
    ]
    expect(ledger(h, t - 13 * HOUR).quotes).toHaveLength(1)
    expect(ledger(h, t + 2 * HOUR)).toMatchObject({ quotes: [], environment: undefined })
    expect(ledger(h, t + 12 * HOUR).quotes).toEqual([])
    expect(ledger(h, t + 12 * HOUR).environment).toBeDefined()
    expect(ledger(h, t + 12 * HOUR, { ...item, at: t + 2 * HOUR }).environment).toBeUndefined()
  })
})
describe('回执面板凭据', () => {
  const calc = {
    ...obs,
    observedPanel: undefined,
    time: when(2),
    calculator: {
      level: obs.level,
      rebirthAt: '2026-12-04T12:00',
      observedAt: '2026-12-04T14:00',
      experiencePerMinute: '1',
      experienceUnit: 'K' as const,
      current: Object.values(all),
      targets: [],
    },
  }
  const purchase = {
    ...item,
    sequence: 4,
    beforeMeasurement: { asOf: t + 2 * HOUR, observationId: obs.id },
  }
  it('同刻同序按编号比较，旧档后置面板保留收支而不采纳报价', () => {
    const h = blank()
    h.observations = [calc]
    const later = { ...purchase, sequence: 2, id: 'p' }
    const earlier = { ...later, id: 'a' }
    expect(purchaseEvidenceValid(h, later)).toBe(true)
    expect(purchaseEvidenceValid(h, earlier)).toBe(false)
    h.events = [earlier]
    h.balances = [reading(earlier, 'afterPurchase', '19')]
    expect(ledger(h, t + 2 * HOUR)).toMatchObject({ quotes: [], balance: 19n })
  })
  it('原记录同毫秒修改又删除后仍能引用当时的实测，回拨改动不得伪造引用', () => {
    const h = blank()
    const at = t + 2 * HOUR
    h.events = [purchase]
    h.deletions = [
      {
        id: 'o',
        source: 'manual',
        kind: 'observation',
        deletedAt: at + 1,
        row: { ...calc, sequence: 6, editedAt: at, revisions: [{ until: at, row: calc }] },
      },
    ]
    expect(purchaseEvidenceValid(h, purchase)).toBe(true)
    expect(ledger(h, at + 1).quotes).toMatchObject([{ id: 'u' }])
    expect(purchaseEvidenceValid(h, { ...purchase, before: { ...all, other: '20' } })).toBe(
      false,
    )
    expect(
      purchaseEvidenceValid(h, {
        ...purchase,
        beforeMeasurement: { asOf: at + 1, observationId: 'o' },
      }),
    ).toBe(false)
  })
  it('同一观测的计算器面板与手填实测冲突，只有矛盾项暂停，独立实测可恢复', () => {
    const h = blank()
    h.events = [{ ...reset, time: when(0) }]
    h.observations = [{ ...calc, observedPanel: { crit: '103' } }]
    const book = ledger(h, t + 2 * HOUR)
    expect(book.panel.crit).toBeUndefined()
    expect(book.panel.attack).toBe('4')
    expect(book.panelEvidence.crit).toBeUndefined()
    expect(book.panelIssues.crit).toContain('不一致')
    h.observations.push({
      ...record('f', 3),
      level: '12000001',
      observedPanel: { crit: '103' },
    })
    expect(ledger(h, t + 3 * HOUR)).toMatchObject({ panel: { crit: '103' }, panelIssues: {} })
  })
  it('计算器快照等级、时间和轮起点均须吻合', () => {
    const h = blank()
    h.observations = [calc]
    expect(ledger(h, t + 2 * HOUR).panel).toEqual({})
    h.events = [{ ...reset, time: when(0) }]
    expect(ledger(h, t + 2 * HOUR).panel).toEqual(all)
    h.observations = [{ ...calc, level: '9' }]
    expect(ledger(h, t + 2 * HOUR).panel).toEqual({})
    h.observations = [
      { ...calc, calculator: { ...calc.calculator, observedAt: '2026-12-04T13:00' } },
    ]
    expect(ledger(h, t + 2 * HOUR).panel).toEqual({})
    h.observations = [
      { ...calc, calculator: { ...calc.calculator, rebirthAt: '2026-12-04T12:05' } },
    ]
    expect(ledger(h, t + 2 * HOUR).panel).toEqual({})
  })
})
describe('转生与交易录入', () => {
  it('快速补记只允许当前明确转生一次，零仍是有值', () => {
    const h = blank()
    h.events = [reset]
    h.observations = [one, { ...one, id: 'next', time: when(2) }]
    expect(settlement(h, 'r', '0', t + HOUR)).toEqual({ ...reset, actualSettledPowerRaw: '0' })
    expect(() => settlement(h, 'r', '12', t + 2 * HOUR)).toThrow(/本轮/)
    h.events = [{ ...reset, actualSettledPowerRaw: '0' }]
    expect(() => settlement(h, 'r', '12', t + HOUR)).toThrow(/已记录/)
  })
  it('修订不更换时刻和编号，金额可撤回，零可独立保留', () => {
    const h = blank()
    h.events = [reset]
    h.balances = [
      reading(reset, 'beforeSettlement', '9'),
      reading(reset, 'afterSettlement', '2'),
    ]
    const { fact, balances } = transactionInput(
      h,
      {
        id: 'r',
        kind: 'rebirth',
        time: '2026-12-04T13:00',
        amount: '1.005',
        amountUnit: 'AA',
        afterSettlement: '0',
        final: '10',
      },
      'r',
    )
    expect(fact).toEqual({
      ...reset,
      actualSettledPowerRaw: '1005000000000000000',
      confirmedFinalLevel: '10',
    })
    expect(balances).toEqual({ beforeSettlement: null, afterSettlement: '0' })
  })
  it('禁止伪造转生关联和日期购买余额，属性不接受小数、科学计数或单位', () => {
    const h = blank()
    h.events = [reset]
    const purchase = {
      kind: 'upgrade',
      id: 'new',
      name: '强化',
      time: '2026-12-04T13:00',
      rebirthId: 'r',
      'before.exp': '0',
      amount: '0',
    }
    expect(transactionInput(h, purchase).fact).toMatchObject({
      type: 'upgrade',
      rebirthId: 'r',
      before: { exp: '0' } satisfies Panel,
      costPowerRaw: '0',
    })
    expect(() => transactionInput(h, { ...purchase, rebirthId: 'bad' })).toThrow(/转生/)
    expect(() => transactionInput(h, { ...purchase, time: '2026-12-04T12:59' })).toThrow(/转生/)
    expect(() =>
      transactionInput(h, {
        ...purchase,
        time: '2026-12-04',
        rebirthId: '',
        afterPurchase: '3',
      }),
    ).toThrow(/时刻/)
    for (const bad of ['1.01', '1e4', '1K', '-1'])
      expect(() => transactionInput(h, { ...purchase, 'after.other': bad })).toThrow(/生命值/)
  })
})

it('同刻购买只影响新轮起步面板，保留原始 1 级、分轮和同刻后续读数的先后', () => {
  const h = blank()
  h.observations = [obs, one]
  const upgrade = { ...item, time: when(1), sequence: 6 }
  h.events = [reset, upgrade]
  const view = ledger(h, t + HOUR)
  expect(view.panels.get(one.id)).toEqual(all)
  expect(view.opening.get(one.id)).toEqual({ panel: upgrade.after, ids: [item.id] })
  expect(view.opening.get(reset.id)).toEqual(view.opening.get(one.id))
  expect(ledger(h, t + HOUR, one).opening.get(one.id)?.ids).not.toContain(item.id)
  h.observations.push({ ...record('new', 1, 5), level: '1' })
  const separate = ledger(h, t + HOUR)
  expect(separate.opening.get(one.id)?.ids).not.toContain(item.id)
  expect(separate.opening.get('new')?.panel).toEqual(upgrade.after)
  h.observations[2].level = '50'
  expect(ledger(h, t + HOUR).opening.get(one.id)?.ids).not.toContain(item.id)
})

it('公开历史的早期、百万级和千万级都没有实际到账，补入实录金额后仅记实际值', async () => {
  const journal = blank()
  const { rows } = await parseText(original, 'txt', journal.settings.timeZone)
  journal.observations = rows
  expect(rows).toHaveLength(341)
  for (const cut of [
    rows[0].time.timestamp,
    parseInstant('2026-11-03T13:50').timestamp,
    parseInstant('2026-12-08T10:02').timestamp,
  ]) {
    const view = ledger(journal, cut)
    expect(view.balance).toBeUndefined()
    expect(view.settlements).toEqual([])
    expect(view.quotes).toEqual([])
  }
  const cut = parseInstant('2026-12-08T10:02').timestamp
  expect(ledger(journal, cut).opening.size).toBe(17)
  for (const { level, powerRaw } of exact.cases) {
    const data = blank()
    const amount = (BigInt(powerRaw) - 1n).toString()
    data.events = [{ ...reset, confirmedFinalLevel: level, actualSettledPowerRaw: amount }]
    data.balances = [reading(reset, 'beforeSettlement', '0')]
    expect(ledger(data, t + HOUR).balance?.toString()).toEqual(amount)
  }
})
