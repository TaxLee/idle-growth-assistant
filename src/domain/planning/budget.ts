import { growthProjection } from '../roundTrend'
import type { Timeline } from '../model'
import { cube, integerCubeRoot } from '../power'
import { budget, requiredPayout } from '../workbook'
import { economy, floorScore } from './economy'
import { historyCurves } from './history'
import type { BudgetPlan, Candidate, PlanInput, Step } from './types'

export function planBudget(line: Timeline, input: PlanInput): BudgetPlan {
  if (line.mixedPlayers) throw Error('请先核对本档不同玩家 ID 的记录。')
  const { panel, targets } = input
  const rules = economy(line, input)
  if (!rules.scope.some((k) => targets[k]?.trim())) throw Error('请填写至少一项目标。')
  const verified = budget(panel, targets, rules.scope)
  const quote = rules.quote(panel)
  if (!quote) throw Error('缺少覆盖目标的整笔报价，请核对购买回执。')
  const gap = requiredPayout(quote.cost, rules.balance)
  const level = rules.need(panel, rules.balance).minimum
  const current = line.latest
  const result: BudgetPlan = {
    cost: quote.cost,
    costs: quote.costs,
    targets: quote.targets,
    gap,
    level: level ? BigInt(level) : undefined,
    reached: verified.cost === 0n,
    affordable: gap === 0n,
    warnings: [],
    early: [],
  }
  if (input.balance === undefined && gap)
    result.warnings.push('未计入现有余额，只按新增神力估算。')
  if (!current) return result
  if (!gap) {
    result.at = current.at
    return result
  }
  if (line.environmentChanged || current.uncertain) {
    result.warnings.push('请在环境变更后补记本轮等级。')
    return result
  }
  const range = rules.payoutRange(panel)
  if (range) {
    result.payoutRange = { ...range, threshold: result.level }
    if (BigInt(current.level) > range.last) {
      result.level = undefined
      result.warnings.push('实测等级超出历史结算区间，当前到账待核实。')
      return result
    }
    if (BigInt(current.level) < range.first)
      result.warnings.push('实测等级低于历史结算区间，当前到账待核实。')
  }
  if (!level) {
    result.warnings.push('当前结算条件不足，只能核对资金缺口。')
    return result
  }
  const fit = growthProjection(line)
  const projection = fit.predict({ kind: 'level', level })
  result.at = projection.at
  if (projection.reason) result.warnings.push(projection.reason)
  if (projection.reached) return result
  const curves = historyCurves(line, input.panels, input.opening)
  function trade(
    source: Candidate,
    at: number,
    activeMs: number,
    level: string,
    basis: string,
    ids: string[],
  ): Step | undefined {
    const payment = rules.payout(source.panel, BigInt(level))
    if (!payment) return
    const bought = rules.buy(source.panel, BigInt(source.balance) + payment.raw)
    if (!bought) return
    return {
      kind: 'reset',
      at,
      end: at,
      activeMs,
      panel: bought.panel,
      balance: String(bought.balance),
      spent: String(bought.spent),
      payout: String(payment.raw),
      level,
      power: String(cube(level)),
      basis,
      evidence: [...new Set([...ids, ...payment.evidence, ...bought.evidence])],
    }
  }
  function compare(wait: number, level: string, ids: string[]) {
    const anchor = current!.at
    const candidate: Candidate = {
      title: wait ? '稍后转生' : '立即转生',
      offsets: [wait],
      steps: [],
      panel,
      balance: String(rules.balance),
    }
    const first = trade(
      candidate,
      anchor + wait,
      wait,
      level,
      wait ? '本轮等待后转生' : '按实测等级转生',
      ids,
    )
    if (!first) return
    candidate.steps.push(first)
    candidate.panel = first.panel
    candidate.balance = first.balance
    candidate.score = floorScore(first.panel)?.toString()
    Object.assign(candidate, rules.need(candidate.panel, BigInt(candidate.balance)))
    if (candidate.required === '0') candidate.hitAt = first.at
    if (result.at !== undefined) {
      const age = result.at - first.end
      if (age > 0) {
        candidate.ageMs = age
        const matched = curves.at(first.panel, age)
        if (matched) candidate.reference = String(integerCubeRoot(matched.raw))
        if (candidate.minimum)
          candidate.catchUp = trade(
            candidate,
            result.at,
            age,
            candidate.minimum,
            '按末轮门槛试算',
            [],
          )
      }
    }
    result.early.push(candidate)
  }
  compare(0, current.level, [current.id])
  const immediate = result.early[0]
  if (result.at !== undefined && immediate) {
    const { limit } = curves.support(immediate.panel)
    const wait = result.at - current.at - limit
    if (limit && wait > 0) {
      const later = fit.predict({ kind: 'time', timestamp: current.at + wait })
      if (later.level) compare(wait, later.level, later.ids)
    }
  }
  return result
}
