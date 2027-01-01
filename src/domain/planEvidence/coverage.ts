import { attributes, type Panel } from '../model'
import type { Candidate, ScheduleInput } from '../planner'
import { combat } from '../workbook'
import type { PlanReview } from './followup'
import { includesPurchase, points, tolerance } from './model'

function band(panel: Panel) {
  return attributes
    .map((k) => (panel[k] === undefined ? '-' : points(panel[k]) / 1000n))
    .join('/')
}

// Keep support local as permanent attributes increase. Two percent is relative
// to the smaller measurement, so this check is symmetric between archives.
export function comparablePanels(past: Panel, current: Panel) {
  if (band(past) !== band(current)) return false
  return combat.every((k) => {
    if (past[k] === undefined || current[k] === undefined) return past[k] === current[k]
    const a = points(past[k]),
      b = points(current[k])
    return a <= b ? (b - a) * 50n <= a : (a - b) * 50n <= b
  })
}

function support(review: PlanReview) {
  const growth = new Map<string, number>()
  const payout = new Map<string, bigint[]>()
  const purchases = new Set<string>()
  for (const d of review.deviations) {
    if (!d.before) continue
    const before = band(d.before)
    if (d.actualLevel && d.actualPayout !== undefined) {
      const levels = payout.get(before) ?? []
      levels.push(BigInt(d.actualLevel))
      payout.set(before, levels)
      const step = review.plan.steps[d.step]
      if (
        step.basis &&
        d.activeMs &&
        step.at > (review.plan.steps[d.step - 1]?.end ?? review.plan.anchor)
      ) {
        const key = before + '|' + step.basis
        growth.set(key, Math.max(d.activeMs, growth.get(key) ?? 0))
      }
    }
    if (d.actualCost !== undefined && d.after) purchases.add(before + '|' + band(d.after))
  }
  return { growth, payout, purchases }
}

// Each independent execution casts at most one vote, even if it contains many
// matching actions. A terminal growth segment without a payout never scores.
export function coverage(reviews: PlanReview[], input: ScheduleInput) {
  const observations = reviews.map(support)
  function twice(test: (record: ReturnType<typeof support>) => boolean) {
    let count = 0
    for (const observation of observations) if (test(observation) && ++count === 2) return true
    return false
  }
  return (candidates: Candidate[]) => {
    for (const candidate of candidates) {
      if (candidate.issue) return '部分日程缺少资料，暂时只能比较情景。'
      if (input.mode === 'target' && candidate.hitAt === undefined) continue
      let panel = input.panel
      let before = band(panel)
      for (const step of candidate.steps) {
        if (step.kind === 'tail') continue
        if (step.kind === 'reset') {
          const level = BigInt(step.level!)
          if (
            !twice(
              (row) =>
                row.payout
                  .get(before)
                  ?.some(
                    (observed) => level * 5n >= observed * 4n && level * 5n <= observed * 6n,
                  ) ?? false,
            )
          )
            return '这个等级和面板还缺少两次独立的转生到账。'
          if (step.activeMs > 0) {
            const key = before + '|' + step.basis
            if (
              !twice((row) => (row.growth.get(key) ?? -Infinity) + tolerance >= step.activeMs)
            )
              return '相同增长条件下，还缺少两次覆盖该时长的独立随访。'
          }
        }
        const after = band(step.panel)
        if (
          includesPurchase(panel, step) &&
          !twice((row) => row.purchases.has(before + '|' + after))
        )
          return '这组购买前后面板还缺少两次独立的实付记录。'
        panel = step.panel
        before = after
      }
    }
  }
}
