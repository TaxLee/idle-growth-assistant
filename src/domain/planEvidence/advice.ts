import { attributes, type Journal, type Slot } from '../model'
import type { Candidate, Factors, ScheduleInput } from '../planner'
import { cube } from '../power'
import { calendar } from '../planning/calendar'
import { quote } from '../workbook'
import { comparablePanels, coverage } from './coverage'
import { DAY } from '../time'
import { historyAt, timeline } from '../timeline'
import type { PlanReview } from './followup'
import { points, type FrozenPlan, type Search } from './model'
import { environment } from './snapshot'

function absolute(value: bigint) {
  return value < 0n ? -value : value
}

/** Keep the numerator in raw units. Formatting and rounding belong to the UI. */
export function errorSummary(reviews: PlanReview[]) {
  const complete = reviews.filter((r) => r.status === 'complete')
  const steps = complete.flatMap((r) => r.deviations)
  function total(values: (number | bigint | undefined)[]) {
    let sum = 0n,
      count = 0
    for (const value of values)
      if (value !== undefined) {
        sum += absolute(BigInt(value))
        count++
      }
    return { sum, count }
  }
  return {
    complete: complete.length,
    level: total(steps.map((d) => d.levelError)),
    payout: total(steps.map((d) => d.settlementError)),
    cost: total(steps.map((d) => d.costError)),
    balance: total(complete.map((r) => r.balanceError)),
    panel: total(complete.map((r) => r.panelError)),
    eta: total(complete.map((r) => r.etaErrorMs)),
  }
}

export type Advice = {
  status: 'projection' | 'observed' | 'qualified'
  accepted: string[]
  windows: number[]
  reason: string
  unit: '点' | '毫秒'
  gap?: bigint
  checked: number
}

function compatible(plan: FrozenPlan, input: ScheduleInput) {
  const scope = input.scope ?? attributes
  if (
    !comparablePanels(plan.panel, input.panel) ||
    plan.mode !== input.mode ||
    plan.deadline - plan.anchor !== Math.round(input.days * DAY) ||
    plan.overhead !== (input.overheadMinutes ?? 0) * 60_000 ||
    plan.zone !== input.zone ||
    plan.window?.start !== input.window?.start ||
    plan.window?.end !== input.window?.end ||
    plan.fallbackRaw !== input.fallbackRaw?.replace(/^0+(?=\d)/, '') ||
    plan.carry !== (input.carry !== false) ||
    plan.cost !== (input.cost ?? 'workbook') ||
    plan.payout !== (input.payout ?? 'cube') ||
    plan.scope.length !== scope.length ||
    plan.scope.some((k) => !scope.includes(k))
  )
    return false
  for (const k of attributes) {
    const from = plan.panel[k],
      now = input.panel[k]
    if (from === undefined || now === undefined) {
      if (from !== now) return false
      continue
    }
    if (!scope.includes(k)) {
      if (points(from) !== points(now)) return false
    } else if (input.mode === 'target' || k === 'exp' || k === 'other') {
      const past = points(plan.targets[k] ?? from) - points(from)
      const next = points(input.targets[k] ?? now) - points(now)
      if ((past > 0n ? past : 0n) !== (next > 0n ? next : 0n)) return false
    }
  }
  return true
}

function sensitivity(r: PlanReview): Factors {
  let forecastGrowth = 0n,
    observedGrowth = 0n,
    forecastPayment = 0n,
    observedPayment = 0n
  let forecastCost = 0n,
    observedCost = 0n
  let start = r.plan.level
  for (const deviation of r.deviations) {
    const step = r.plan.steps[deviation.step]
    if (step.level && deviation.actualLevel && deviation.actualPayout) {
      const actual = cube(deviation.actualLevel)
      observedGrowth += actual - cube(start)
      forecastGrowth += cube(deviation.referenceLevel ?? step.level) - cube(start)
      // Use the actual level for the settlement factor, otherwise the
      // growth error would be charged a second time.
      observedPayment += BigInt(deviation.actualPayout)
      forecastPayment += actual
      start = '1'
    }
    if (deviation.actualCost) {
      observedCost += BigInt(deviation.actualCost)
      // Price the actual panel change. Fewer points bought is not evidence
      // that the same number of points would have been cheaper.
      if (deviation.before && deviation.after) {
        for (const key of attributes) {
          const from = deviation.before[key],
            to = deviation.after[key]
          if (from !== undefined && to !== undefined && from !== to)
            forecastCost += quote(key, from, to).cost
        }
      } else forecastCost += BigInt(step.spent)
    }
  }
  const factor = (a: bigint, b: bigint) => (b === 0n ? 1 : Number(a) / Number(b))
  return {
    growth: factor(observedGrowth, forecastGrowth),
    payout: factor(observedPayment, forecastPayment),
    cost: factor(observedCost, forecastCost),
  }
}

// Work in a common “smaller is better” space without converting panel counts
// or millisecond scores to floating point. Same first action counts once.
function ranking(candidates: Candidate[], mode: ScheduleInput['mode'], direct: number) {
  const scores = new Map<number, bigint>()
  for (const choice of candidates) {
    if (choice.issue) continue
    const score =
      mode === 'target'
        ? choice.hitAt === undefined
          ? undefined
          : BigInt(choice.hitAt)
        : choice.score === undefined
          ? undefined
          : -BigInt(choice.score)
    if (score === undefined) continue
    const first = choice.steps.some((step) => step.kind === 'reset') ? choice.offsets[0] : -1
    const old = scores.get(first)
    if (old === undefined || score < old) scores.set(first, score)
  }
  const ranked = [...scores].sort(([a, x], [b, y]) => (x === y ? a - b : x < y ? -1 : 1))
  const best = ranked[0]?.[1]
  return {
    both: scores.has(direct) && ranked.some(([at]) => at > direct),
    wins: ranked.filter(([, score]) => score === best).map(([at]) => at),
    gap: ranked.length > 1 ? ranked[1][1] - ranked[0][1] : undefined,
  }
}

export function planAdvice(
  data: Journal,
  asOf: number,
  slot: Slot,
  input: ScheduleInput,
  result: Search,
  reviews: PlanReview[],
  replay: (factors: Factors) => Candidate[],
): Advice {
  const accepted: PlanReview[] = []
  const advice: Advice = {
    status: 'projection',
    accepted: [],
    windows: [],
    unit: input.mode === 'target' ? '毫秒' : '点',
    reason: '还没有相同条件下的独立随访。',
    checked: 0,
  }
  if (result.cancelled) return { ...advice, reason: '已停止搜索，当前结果只供比较。' }
  if (!result.best || !reviews.length || result.deadline <= asOf) return advice
  const visible = { ...data, ...historyAt(data, asOf) }
  const line = timeline(visible, asOf)
  if (
    line.latest?.at !== result.origin ||
    line.current?.declined ||
    line.environmentChanged ||
    line.mixedPlayers ||
    line.latest.uncertain
  )
    return advice
  const context = environment(visible, line)
  const player = line.points.find((p) => p.observation?.playerId)?.observation?.playerId
  const rounds = new Set<string>()
  let previous = -Infinity
  for (const r of [...reviews].sort(
    (a, b) =>
      (a.finishedAt ?? Infinity) - (b.finishedAt ?? Infinity) ||
      a.plan.frozenAt - b.plan.frozenAt ||
      (a.plan.id < b.plan.id ? -1 : a.plan.id === b.plan.id ? 0 : 1),
  )) {
    const p = r.plan
    if (
      r.status !== 'complete' ||
      r.finishedAt === undefined ||
      r.finishedAt > result.origin ||
      p.anchor <= previous ||
      p.slot !== slot ||
      p.frozenAt > asOf ||
      r.links.some((l) => l.knownAt > asOf || l.at > asOf) ||
      p.environment !== context ||
      p.playerId !== player ||
      rounds.has(p.roundId) ||
      !compatible(p, input) ||
      !r.deviations.some((d) => d.actualLevel)
    )
      continue
    accepted.push(r)
    previous = r.finishedAt
    rounds.add(p.roundId)
    advice.accepted.push(p.id)
  }
  if (!accepted.length) return advice
  advice.status = 'observed'
  if (accepted.length < 2) return { ...advice, reason: '已有一次独立随访，还需要另一轮验证。' }
  if (input.cost === 'receipt' || (input.payout ?? 'cube') !== 'cube')
    return { ...advice, reason: '实付报价或配对结算只用于记录对照。' }
  const budget =
    result.offsets.reduce((n, row) => n + row.length + 2, 0) * (accepted.length + 1)
  if (budget > 150000) return { ...advice, reason: '误差重放超过 15 万步，保留条件推演。' }
  try {
    const { spans, overhead } = calendar(result.origin, input)
    const direct = spans.find((s) => s.end - s.start >= overhead)?.start
    if (direct === undefined) return { ...advice, reason: '没有可完成转生的操作时段。' }
    const check = coverage(accepted, input)
    const candidates = replay({})
    let unsupported = check(candidates)
    const base = ranking(candidates, input.mode, direct)
    let both = base.both
    let margin = base.gap
    let error = 0n
    const winners = new Set(base.wins)
    advice.gap = base.gap
    let switched = false
    for (const r of accepted) {
      const rerun = replay(sensitivity(r))
      unsupported ??= check(rerun)
      const scenario = ranking(rerun, input.mode, direct)
      both &&= scenario.both
      if (scenario.gap !== undefined && (margin === undefined || scenario.gap < margin))
        margin = scenario.gap
      const endpoint = input.mode === 'target' ? r.etaErrorMs : r.panelError
      if (endpoint === undefined) unsupported ??= '部分随访缺少终点误差。'
      else {
        const difference = absolute(BigInt(endpoint))
        if (difference > error) error = difference
      }
      advice.checked++
      if (!scenario.wins.length)
        return { ...advice, reason: '按实测偏差重算后，部分情景无法比较。' }
      if (scenario.wins.some((k) => !winners.has(k))) switched = true
      for (const offset of scenario.wins) winners.add(offset)
    }
    advice.windows = [...winners].filter((k) => k >= 0).sort((a, b) => a - b)
    if (switched) return { ...advice, reason: '按实际增长、到账和花费重算，首转排序发生变化。' }
    if (winners.size !== 1 || base.gap === 0n)
      return { ...advice, reason: '多个首转时刻并列，暂时分不出先后。' }
    if (!advice.windows.length || base.gap === undefined)
      return { ...advice, reason: '可比较的首转时刻不足。' }
    if (result.origin + advice.windows[0] < asOf)
      return { ...advice, reason: '操作时刻已过，补记当前等级后再看。' }
    if (!both) return { ...advice, reason: '最早可操作时刻和延后转生都需要可比较的结果。' }
    if (unsupported) return { ...advice, reason: unsupported }
    if (margin === undefined || margin <= 2n * error)
      return { ...advice, reason: '首转领先幅度仍在实测误差范围内。' }
    if (!line.latest.realm || !line.latest.version)
      return { ...advice, reason: '还需确认相同的秘境和版本。' }
    return {
      ...advice,
      status: 'qualified',
      reason: '按已执行日程的实际偏差重算后，首转时刻仍然领先。',
    }
  } catch {
    return { ...advice, reason: '实录不足以重算全部候选，暂不建议首转时刻。' }
  }
}
