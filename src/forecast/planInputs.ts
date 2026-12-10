import {
  combatFields,
  points,
  requiredPayout,
  type Goals,
} from '../domain/attributeBudget'
import { panelFields, type AttributePanel } from '../domain/history'
import { workbookAttributeCost } from '../domain/workbookScenario'
import type { WorkspaceData } from '../storage/workspace'
import type { PlanningFacts } from './planningFacts'

/** A calculator draft and an uncounted opening balance are scenario inputs only. */
export function planningScenario(facts: PlanningFacts, values: WorkspaceData) {
  const panel = { ...facts.panel }
  const calculatorFields = panelFields.filter((key) => {
    const input = values[`current.${key}`]?.trim()
    if (
      panel[key] !== undefined ||
      facts.panelIssues[key] ||
      !input ||
      !/^\d{1,256}$/.test(input)
    )
      return false
    panel[key] = String(BigInt(input))
    return true
  })
  return {
    facts: { ...facts, panel, balance: facts.balance ?? 0n },
    calculatorFields,
    excludesBalance: facts.balance === undefined,
  }
}

export function planTargets(values: WorkspaceData, panel: AttributePanel = {}) {
  const calculator = combatFields.map(
    (k) => values[`target.${k}`]?.trim() ?? '',
  )
  const hasCalculator = calculator.some(Boolean)
  const manual =
    values['plan.common'] !== undefined ||
    values['plan.individual'] !== undefined ||
    combatFields.some((k) => values[`plan.${k}`] !== undefined)
  // With no explicit target, show the next attainable increase to the lowest stat.
  const lowest =
    !hasCalculator && combatFields.every((k) => panel[k] !== undefined)
      ? combatFields
          .map((k) => BigInt(panel[k]!))
          .reduce((a, b) => (a < b ? a : b)) + 1n
      : undefined
  const automatic = combatFields.map((_, i) =>
    hasCalculator ? calculator[i] : (lowest?.toString() ?? ''),
  )
  const individual =
    values['plan.individual'] === '1' ||
    (!manual && new Set(automatic).size > 1)
  const common =
    values['plan.common'] ?? (new Set(automatic).size === 1 ? automatic[0] : '')
  const fields = combatFields.map((k, i) =>
    individual
      ? (values[`plan.${k}`] ?? values['plan.common'] ?? automatic[i])
      : common,
  )
  let goals: Goals | undefined
  let error: string | undefined
  if (fields.some((v) => v.trim())) {
    try {
      const target = (i: number) =>
        fields[i].trim()
          ? points(fields[i])
          : BigInt(panel[combatFields[i]] ?? 0)
      goals = { attack: target(0), crit: target(1), bonus: target(2) }
    } catch (e) {
      error = e instanceof Error ? e.message : '请核对目标。'
    }
  }
  return {
    fields,
    common,
    individual,
    goals,
    manual,
    hasCalculator,
    lowest,
    error,
  }
}

// A missing origin for an untouched stat does not affect the cost of the requested basket.
export function planFunding(
  values: WorkspaceData,
  panel: AttributePanel,
  balance: bigint,
) {
  const { goals, fields } = planTargets(values, panel)
  if (!goals) return
  let budget = 0n
  const costOf = (
    from: string | undefined,
    to: bigint,
    fractional: boolean,
  ) => {
    if (from === undefined) return
    const origin = points(from, fractional)
    const scale = fractional ? 1n : 100n
    return to <= origin ? 0n : workbookAttributeCost(origin * scale, to * scale)
  }
  try {
    for (const [i, key] of combatFields.entries()) {
      if (!fields[i].trim()) continue
      const cost = costOf(panel[key], goals[key], false)
      if (cost === undefined) return
      budget += cost
    }
    if (budget > 0n && values['plan.policy'] === 'priority') {
      const priorities = ['exp', 'other'] as const
      if (!priorities.some((key) => values[`plan.${key}`]?.trim())) return
      for (const key of priorities) {
        const target = values[`plan.${key}`]?.trim()
        if (!target) continue
        const cost = costOf(
          panel[key],
          points(target, key === 'exp'),
          key === 'exp',
        )
        if (cost === undefined) return
        budget += cost
      }
    }
  } catch {
    return
  }
  return { budget, needed: requiredPayout(budget, balance) }
}
