import { experienceOverride } from '../../app/goals'
import { attributes, type Attribute, type Panel } from '../../domain/model'
import type { PlanInput, RoundInput, ScheduleInput } from '../../domain/planner'
import { budget, combat, fields, linkedExperience, quote } from '../../domain/workbook'

export type Draft = Record<string, string>
export type View = 'attributes' | 'schedule' | 'rounds'
type Policy = 'all' | 'stats' | 'priority'
export const scopes: Record<Policy, string> = {
  all: '五维',
  stats: '只升三维',
  priority: '自定优先项',
}
const pair = (key: Attribute) => key === 'exp' || key === 'other'
const normalize = (value: string) =>
  value.trim().replace(/[０-９，．]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))

// Validate the editor text first. A damaged draft must not silently turn into
// a free target, or a value that can no longer be written back to a receipt.
function points(key: Attribute, value: string, target: boolean) {
  const raw = normalize(value)
  const label = fields[key] + (target ? '目标' : '原值')
  const fractional = key === 'exp' && target
  const valid = fractional
    ? /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/
    : /^(?:\d+|\d{1,3}(?:,\d{3})+)$/
  if (!valid.test(raw))
    throw new Error(label + (fractional ? '须为非负数，最多保留两位小数。' : '须为非负整数。'))
  return raw.replaceAll(',', '').replace(/^0+(?=\d)/, '')
}

export function goalsFor(
  draft: Draft,
  calculator: Draft,
  confirmed: Panel,
  conflicts: Panel = {},
) {
  const policy: Policy =
    draft.policy === 'stats' || draft.policy === 'priority' ? draft.policy : 'all'
  const scope: readonly Attribute[] = policy === 'stats' ? combat : attributes
  const common =
    draft.individual === '0' || (draft.individual !== '1' && draft.common !== undefined)
  const values: Panel = {},
    originals: Panel = {},
    panel: Panel = {},
    targets: Panel = {},
    deltas: Panel = {}
  const errors: Panel = {},
    baseErrors: Panel = {}
  // A saved priority pair stays available when returning to that scope.
  // Early native drafts also stored the edited pair without a policy.
  const localPair = policy === 'priority' || draft.policy === undefined
  const manuallyEdited =
    draft.common !== undefined ||
    common ||
    scope.some((k) => (!pair(k) || localPair) && draft[k] !== undefined)
  const calcExp = experienceOverride(calculator)
  let exp = calcExp ?? ''
  if (calcExp === undefined && calculator['target.crit']?.trim()) {
    try {
      exp = linkedExperience(calculator['target.crit'])
    } catch {
      /* The source field retains its error on the calculator. */
    }
  }
  for (const key of attributes) {
    if (conflicts[key]) baseErrors[key] = conflicts[key]
    const original = conflicts[key]
      ? undefined
      : (confirmed[key] ?? calculator['current.' + key])
    if (original?.trim()) {
      originals[key] = original
      try {
        panel[key] = points(key, original, false)
      } catch (error) {
        if (error instanceof Error) baseErrors[key] = error.message
      }
    }
    const fallback = key === 'exp' ? exp : calculator['target.' + key]
    let value = fallback
    if (!pair(key)) value = common ? draft.common : (draft[key] ?? draft.common ?? fallback)
    else if (policy === 'priority') value = draft[key]
    else if (localPair) value = draft[key] ?? fallback
    values[key] = value ?? ''
    if (!scope.includes(key) || !value?.trim()) continue
    try {
      targets[key] = points(key, value, true)
    } catch (error) {
      if (error instanceof Error) errors[key] = error.message
    }
  }
  const explicit = scope.some((key) => values[key]?.trim())
  // The next combat point is a labelled comparison until the player supplies
  // any target. It must never fabricate extra goals for an exp-only purchase.
  const preview = !explicit && !manuallyEdited && combat.every((k) => panel[k] !== undefined)
  if (preview) {
    const floor = combat.map((k) => BigInt(panel[k]!)).reduce((a, b) => (a < b ? a : b))
    for (const key of combat) targets[key] = String(floor + 1n)
  }
  for (const key of scope) {
    if (!targets[key]) continue
    if (!panel[key]) {
      errors[key] = baseErrors[key] ?? '缺' + fields[key] + '原值。'
      continue
    }
    const effective = budget(panel, targets, [key]).targets[key]!
    deltas[key] = quote(key, panel[key]!, effective).delta
  }
  const mode: ScheduleInput['mode'] =
    draft.objective === 'deadline' || draft.objective === 'target'
      ? draft.objective
      : explicit
        ? 'target'
        : 'deadline'
  return {
    policy,
    scope,
    mode,
    common,
    panel,
    originals,
    values,
    targets,
    manual: manuallyEdited,
    errors,
    baseErrors,
    deltas,
    preview,
    conflicts,
  }
}
export type Goals = ReturnType<typeof goalsFor>

export function editTarget(goals: Goals, key: Attribute, value: string): Draft {
  if (pair(key))
    return {
      policy: 'priority',
      exp: goals.values.exp ?? '',
      other: goals.values.other ?? '',
      [key]: value,
    }
  return { [key]: value, individual: '1' }
}
export function restoreTargets(draft: Draft): Draft {
  const next = { ...draft }
  for (const key of [...attributes, 'individual', 'common']) delete next[key]
  if (next.policy === 'priority') delete next.policy
  return next
}
export function planInput(
  goals: Goals,
  balance?: bigint,
  mode: ScheduleInput['mode'] = 'target',
): PlanInput {
  const { panel, targets, scope, errors, baseErrors } = goals
  if (mode === 'deadline') {
    for (const key of combat)
      if (!panel[key]) throw new Error(baseErrors[key] ?? '缺' + fields[key] + '原值。')
  }
  for (const key of scope) if (errors[key]) throw new Error(errors[key])
  if (mode === 'target' && !Object.keys(targets).length) throw new Error('请填写至少一项目标。')
  return { panel, scope, targets, ...(balance !== undefined && { balance: String(balance) }) }
}

function numberField(value: string, label: string, allowZero = false, integer = false) {
  const text = normalize(value)
  const n = Number(text)
  if (
    !/^\d+(?:\.\d+)?$/.test(text) ||
    !Number.isFinite(n) ||
    (!allowZero && n === 0) ||
    (integer && !Number.isSafeInteger(n))
  )
    throw new Error(
      label + '请填写' + (allowZero ? '非负' : '大于零的') + (integer ? '整数。' : '数值。'),
    )
  return n
}

function manualRate(value: string) {
  const text = normalize(value)
  const rate = numberField(text, '后续各轮假设速率', true)
  // Keep the number form only when its decimal serialization is lossless.
  return String(rate) === text ? rate : text
}

export function scheduleInput(
  goals: Goals,
  draft: Draft,
  zone: string,
  balance?: bigint,
): ScheduleInput {
  const input = planInput(goals, balance, goals.mode)
  const customDays = normalize(
    draft.horizonPreset === 'custom' ? (draft.customDays ?? '7') : (draft.horizonPreset ?? '7'),
  )
  if (!/^\d+(?:\.\d{1,6})?$/.test(customDays))
    throw new Error('搜索天数请填写正数，最多保留六位小数。')
  const days = numberField(customDays, '搜索天数')
  if (days > 366) throw new Error('搜索期限最多 366 天。')
  const overheadMinutes = numberField(draft.overhead ?? '0', '每次转生额外操作耗时', true, true)
  const fallbackRaw = normalize(draft.fallback ?? '').replace(/^0+(?=\d)/, '')
  if (fallbackRaw && !/^\d+$/.test(fallbackRaw))
    throw new Error('假设日增量请填写非负的原始神力整数。')
  const window =
    draft.limited === '1'
      ? { start: draft.windowStart ?? '08:00', end: draft.windowEnd ?? '22:00' }
      : undefined
  if (window && (!window.start || !window.end)) throw new Error('请补齐可操作时段。')
  return {
    ...input,
    mode: goals.mode,
    days,
    zone,
    overheadMinutes,
    ...(window && { window }),
    ...(draft.intervals?.trim() && { intervals: draft.intervals.trim() }),
    ...(fallbackRaw && { fallbackRaw }),
  }
}

export function roundInput(draft: Draft, target?: string, gap?: bigint): RoundInput {
  const when = draft['rounds.schedule'],
    how = draft['rounds.growth']
  const schedule = when === 'historical' || when === 'fixed' ? when : 'auto'
  const growth =
    how === 'manual' || how === 'historical' || how === 'current_rate' ? how : 'auto'
  const hours = numberField(draft['rounds.horizon'] ?? '72', '推演小时数')
  const overheadHours =
    schedule === 'fixed'
      ? numberField(draft['rounds.pause'] ?? '0', '转生后停顿小时数', true)
      : 0
  return {
    hours,
    schedule,
    growth,
    overheadHours,
    extend: draft['rounds.horizon'] === undefined,
    ...(target && { target }),
    ...(gap !== undefined && { budgetRaw: String(gap) }),
    ...(schedule === 'fixed' && {
      firstHours: numberField(draft['rounds.wait'] ?? '12', '距首次转生的小时数', true),
      roundHours: numberField(draft['rounds.duration'] ?? '24', '后续每轮成长小时数'),
    }),
    ...(growth === 'manual' && {
      manualRateAaPerDay: manualRate(draft['rounds.rate'] ?? ''),
    }),
  }
}
