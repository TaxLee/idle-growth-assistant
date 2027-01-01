import type { Panel } from '../model'
import { cube } from '../power'
import { legal, type Span } from './calendar'
import { floorScore, type Bought } from './economy'
import type { Candidate, ScheduleInput, Step } from './types'

export interface Segment {
  ms: number
  level: bigint
  panel: Panel
  observed: boolean
  age?: number
}
export interface Growth {
  level?: bigint
  basis: string
  evidence: string[]
}
export interface Program {
  origin: number
  horizon: number
  spans: Span[]
  custom?: number[]
  overhead: number
  age?: number
  level: bigint
  panel: Panel
  balance: bigint
  canBuyAtZero?: boolean
  mode: ScheduleInput['mode']
  grow: (segment: Segment) => Growth
  payout: (panel: Panel, level: bigint) => { raw: bigint; evidence: string[] } | undefined
  buy: (panel: Panel, cash: bigint) => Bought | undefined
  reached: (panel: Panel) => boolean
  need: (panel: Panel, cash: bigint) => Pick<Candidate, 'required' | 'minimum'>
}

export function simulate(
  model: Program,
  offsets: number[],
  title = '指定日程',
  complete = false,
): Candidate {
  const { origin, horizon, overhead, spans } = model
  if (!legal(offsets, spans, overhead)) throw Error('请检查可操作时段、间隔与日程截止时间。')
  let { panel, balance, level, age } = model
  let observed = true
  let offset = 0
  let hitAt = model.reached(panel) ? origin : undefined
  const steps: Step[] = []
  function result(issue?: string): Candidate {
    const candidate: Candidate = {
      offsets,
      title,
      steps,
      panel,
      balance: String(balance),
      hitAt,
      score: floorScore(panel)?.toString(),
    }
    if (issue) return { ...candidate, issue, ...model.need(panel, balance) }
    if (model.mode === 'target' && hitAt === undefined)
      Object.assign(candidate, model.need(panel, balance))
    return candidate
  }
  function apply(bought: Bought, at: number) {
    panel = bought.panel
    balance = bought.balance
    if (hitAt === undefined && model.reached(panel)) hitAt = at
  }
  function advance(until: number): Growth {
    if (until === offset)
      return { level, basis: observed ? '实测等级' : '重新起算', evidence: [] }
    return model.grow({ panel, level, age, observed, ms: until - offset })
  }
  if (hitAt !== undefined && !complete) return result()
  const direct = spans[0]?.start
  if (direct !== undefined && (balance > 0n || model.canBuyAtZero) && hitAt === undefined) {
    const bought = model.buy(panel, balance)
    if (!bought) return result('请核对期初购买报价。')
    // Receipt IDs only appear for complete trades. An explicit zero price is
    // still a purchase, but a missing or unaffordable quote leaves no IDs.
    const purchased = bought.spent > 0n || bought.evidence.length > 0
    // If a reset occurs at this instant, combine funds. An already affordable
    // goal can be bought without paying the operation delay.
    if (purchased && (offsets[0] !== direct || model.reached(bought.panel))) {
      const before = advance(direct)
      const at = origin + direct
      apply(bought, at)
      steps.push({
        kind: 'purchase',
        at,
        end: at,
        activeMs: direct,
        spent: String(bought.spent),
        balance: String(balance),
        panel,
        evidence: [...before.evidence, ...bought.evidence],
        basis: '现有余额直接购买',
      })
      if (hitAt !== undefined && !complete) return result()
      if (before.level === undefined) {
        if (offsets.length) return result(before.basis)
        steps.push({
          kind: 'tail',
          at: origin + horizon,
          end: origin + horizon,
          activeMs: horizon - direct,
          panel,
          spent: '0',
          balance: String(balance),
          basis: before.basis,
          evidence: [],
        })
        return result()
      }
      level = before.level
      if (age !== undefined) age += direct
      observed = false
      offset = direct
    }
  }
  for (const reset of offsets) {
    const projected = advance(reset)
    const at = origin + reset
    const row: Step = {
      kind: 'reset',
      at,
      end: at + overhead,
      activeMs: reset - offset,
      panel,
      balance: String(balance),
      spent: '0',
      basis: projected.basis,
      evidence: projected.evidence,
    }
    steps.push(row)
    if (projected.level === undefined) return result(projected.basis)
    row.level = String(projected.level)
    row.power = String(cube(projected.level))
    const incoming = model.payout(panel, projected.level)
    if (!incoming) return result('缺少覆盖此面板与等级的结算依据。')
    row.payout = String(incoming.raw)
    balance += incoming.raw
    const bought = model.buy(panel, balance)
    if (!bought) {
      // The settlement has happened in the scenario even though a price
      // conflict prevents the purchase that would follow it.
      row.balance = String(balance)
      row.evidence = [...new Set([...projected.evidence, ...incoming.evidence])]
      return result('请核对这次购买的整笔报价。')
    }
    apply(bought, row.end)
    row.panel = panel
    row.balance = String(balance)
    row.spent = String(bought.spent)
    if (incoming.evidence.length || bought.evidence.length)
      row.evidence = [
        ...new Set([...projected.evidence, ...incoming.evidence, ...bought.evidence]),
      ]
    if (bought.warning) row.basis += '。' + bought.warning
    if (hitAt !== undefined && !complete) return result()
    offset = reset + overhead
    observed = false
    level = 1n
    age = 0
  }
  // No settlement or purchase at the end of an unfinished round. Its unknown
  // level does not invalidate a panel that was already funded by earlier steps.
  if (offset < horizon) {
    const remaining = advance(horizon)
    const row: Step = {
      kind: 'tail',
      at: origin + horizon,
      end: origin + horizon,
      activeMs: horizon - offset,
      panel,
      spent: '0',
      balance: String(balance),
      basis: remaining.basis,
      evidence: remaining.evidence,
    }
    if (remaining.level !== undefined) {
      row.level = String(remaining.level)
      row.power = String(cube(remaining.level))
    }
    steps.push(row)
  }
  return result()
}
