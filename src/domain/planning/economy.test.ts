import { expect, test } from 'vitest'
import { blank, type GrowthEvent, type Panel } from '../model'
import { ZONE, HOUR } from '../time'
import { timeline } from '../timeline'
import { ledger } from '../ledger'
import { economy } from './economy'

const zero: Panel = { exp: '0', other: '0', attack: '0', bonus: '0', crit: '0' }
const one = { ...zero, attack: '1', bonus: '1', crit: '1' }
const two = { ...zero, attack: '2', bonus: '2', crit: '2' }
test('仅买已知整笔报价，按同一配点保留余款，遇冲突弃答', () => {
  const quotes = [
    { id: 'one', before: zero, after: one, cost: 200n },
    { id: 'two', before: one, after: two, cost: 400n },
  ]
  const rules = economy(timeline(blank(), 0), {
    panel: zero,
    targets: two,
    cost: 'receipt',
    quotes,
  })
  expect(rules.need(zero, 1n)).toMatchObject({ required: '599', minimum: '9' })
  expect(rules.buy(zero, 599n)).toMatchObject({ panel: one, balance: 399n, spent: 200n })
  expect(rules.buy(zero, 600n)).toMatchObject({
    panel: two,
    balance: 0n,
    spent: 600n,
    evidence: ['one', 'two'],
  })
  const bad = economy(timeline(blank(), 0), {
    panel: zero,
    targets: two,
    cost: 'receipt',
    quotes: [...quotes, { ...quotes[0], id: 'other', cost: 123n }],
  })
  expect(bad.buy(zero, 600n)).toBeUndefined()
})
test('联合重放对货币应用有理倍率，购买支出从实际可用余额扣除', () => {
  const rules = economy(timeline(blank(), 0), { panel: zero, targets: one }, 'target', {
    cost: 1.01,
    payout: 0.99,
  })
  expect(rules.need(zero, 100n).required).toBe('9089999900')
  expect(rules.payout(zero, 100n)).toMatchObject({ raw: 990000n })
  expect(rules.buy(zero, 9090000001n)).toMatchObject({
    panel: one,
    balance: 1n,
    spent: 9090000000n,
  })
  expect(rules.buy(zero, 9089999999n)?.panel).toEqual(zero)
})
test('只用同面板、同版本及秘境的已知配对，留后档前未知的修订不混入', () => {
  const history = blank()
  const time = (n: number) => ({
    timestamp: n * HOUR,
    timeZone: ZONE,
    precision: 'second' as const,
  })
  history.observations = [
    {
      id: 'sample',
      sequence: 2,
      source: 'manual',
      time: time(0),
      level: '2',
      observedPanel: zero,
      observedRealm: '遗忘 IV',
    },
  ]
  history.events = [
    {
      id: 'version',
      sequence: 1,
      source: 'manual',
      time: time(0),
      type: 'version_change',
      gameVersion: '1',
    },
  ]
  function reset(level: number, n: number): GrowthEvent {
    return {
      id: 'r' + n,
      sequence: 1,
      source: 'manual',
      time: time(n),
      type: 'rebirth',
      actualSettledPowerRaw: String(2 * level ** 3),
      confirmedFinalLevel: String(level),
    }
  }
  const a = reset(8, 1)
  history.events.push(a, reset(10, 2), reset(9, 3))
  const build = () =>
    economy(timeline(history, 5 * HOUR), {
      panel: zero,
      targets: one,
      payout: 'paired',
      archive: history,
      settlements: ledger(history, 5 * HOUR).settlements,
    })
  expect(build().payout(zero, 9n)?.raw).toBe(1458n)
  expect(build().payout(zero, 11n)).toBeUndefined()
  expect(build().payout(one, 9n)).toBeUndefined()
  // A backfilled change may keep the same labels, but it was not part of
  // the environment known before the independent check observation.
  history.events.push({
    id: 'late-version',
    sequence: 1,
    source: 'manual',
    time: time(0.5),
    type: 'version_change',
    gameVersion: '1',
    firstKnownAt: 4 * HOUR,
  })
  expect(build().payout(zero, 9n)).toBeUndefined()
  history.events.pop()
  a.firstKnownAt = 4 * HOUR
  expect(build().payout(zero, 9n)).toBeUndefined()
})
