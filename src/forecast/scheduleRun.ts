import {
  candidate,
  trialContext,
  trialDraft,
  type Candidate,
  type TrialDraft,
  type PlanTrial,
} from './planTrial'
import { firstActionAdvice, type Advice } from './planAdvice'
import { followPlan, type Followup } from './planFollowup'
import { atGoals, points } from '../domain/attributeBudget'
import { planningFacts, type Evidence } from './planningFacts'
import { currentRoundRate, projectForecast } from './predict'
import { planFunding, planTargets, planningScenario } from './planInputs'
import { dayMs } from './rates'
import { prepareSchedule, type PlanOptions } from './scheduleModel'
import { searchSchedules, type SearchResult } from './scheduleSearch'
import { simulateSchedule, type Threshold } from './schedule'
import type { WorkspaceData } from '../storage/workspace'

export interface ScheduleForm {
  mode: 'deadline' | 'target'
  days: string
  overhead: string
  limited: boolean
  open: string
  close: string
  fallback: string
  custom: string
}
export interface ScheduleRequest {
  /** Interactive estimates may fill uncovered future ages with this slot's current trend. */
  carryCurrentRate?: boolean
  trials?: PlanTrial[]
  history: Parameters<typeof planningFacts>[0]
  asOf: number
  zone: string
  slot: string
  revision: number
  form: ScheduleForm
  values: WorkspaceData
}
export interface ScheduleReply {
  capability?: Advice['status']
  advice?: Advice
  followups?: Followup[]
  drafts?: { label: string; draft: TrialDraft }[]
  anchor?: number
  age?: number
  scenarioNote?: string
  level?: string
  context?: string
  daily?: string
  warnings: string[]
  panel?: ScheduleRequest['history']['observations'][number]['observedPanel']
  balance?: bigint
  purchaseBudget?: bigint
  observedCube?: bigint
  refs: Evidence[]
  anchorId?: string
  historyIds: string[]
  threshold?: Threshold
  error?: string
  already?: boolean
  search?: SearchResult
  done: boolean
  elapsedMs?: number
}
export function dayOffset(v: string) {
  if (!/^\d+(\.\d{1,6})?$/.test(v.trim()) || Number(v) > 366)
    throw Error('天数可填 0 至 366，最多六位小数。')
  return Math.round(Number(v) * dayMs)
}
export function* runSchedule(
  request: ScheduleRequest,
  cancelled: () => boolean,
): Generator<ScheduleReply, ScheduleReply> {
  const { form, values, zone, asOf } = request
  const recorded = planningFacts(request.history, asOf)
  const scenario = planningScenario(recorded, values)
  const facts = scenario.facts
  const rate = currentRoundRate(facts.timeline)
  const daily = projectForecast(rate, { kind: 'hours', hours: 24 })
  const reviews = (request.trials ?? [])
    .filter((t) => t.frozenAt <= asOf)
    .map((trial) => ({
      trial,
      follow: followPlan(trial, request.history, asOf, request.slot),
    }))
  const summary: ScheduleReply = {
    capability: 'insufficient',
    followups: reviews.map((r) => r.follow),
    done: true,
    anchor: rate.lastObservedAt,
    anchorId: rate.lastObservationId,
    level: rate.lastObservedLevel,
    observedCube: rate.lastObservedLevel
      ? BigInt(rate.lastObservedLevel) ** 3n
      : undefined,
    warnings: rate.warnings,
    daily: daily.estimatedLevel,
    historyIds: [...daily.observationIds, ...daily.eventIds],
    panel: facts.panel,
    balance: recorded.balance,
    scenarioNote: [
      scenario.excludesBalance && '只计新增神力',
      scenario.calculatorFields.length > 0 && '缺少实测的面板取计算器原值',
    ]
      .filter(Boolean)
      .join('，'),
    refs: [...Object.values(facts.sources), ...facts.balanceEvidence],
  }
  try {
    const target = planTargets(values, facts.panel)
    if (form.mode === 'target')
      summary.purchaseBudget = planFunding(
        values,
        facts.panel,
        facts.balance,
      )?.budget
    if (form.mode === 'target' && !target.goals)
      throw Error(target.error ?? '请在计算器或此处设置三维目标。')
    const objective: PlanOptions['objective'] =
      form.mode === 'deadline'
        ? { kind: 'deadline' }
        : { kind: 'target', goals: target.goals! }
    if (
      !form.custom.trim() &&
      objective.kind === 'target' &&
      atGoals(facts.panel, objective.goals)
    )
      return { ...summary, already: true, capability: 'observed' }
    const priority: PlanOptions['priority'] = {}
    if (values['plan.policy'] === 'priority') {
      if (values['plan.exp']) priority.exp = points(values['plan.exp'], true)
      if (values['plan.other']) priority.other = points(values['plan.other'])
      if (priority.exp === undefined && priority.other === undefined)
        throw Error('请填写经验或其他项的优先目标。')
    }
    if (!/^\d+$/.test(form.overhead) || Number(form.overhead) > 366 * 1440)
      throw Error('操作耗时请填非负整数分钟，最多 366 天。')
    const horizon = dayOffset(form.days)
    const currentCycle = facts.timeline.grouping.cycles.at(-1)?.id
    const timed = daily
    const carry =
      request.carryCurrentRate &&
      !form.fallback.trim() &&
      timed.estimatedPowerRaw !== undefined &&
      rate.lastObservedLevel &&
      currentCycle &&
      timed.sourceCycleIds.includes(currentCycle)
        ? BigInt(timed.estimatedPowerRaw) - BigInt(rate.lastObservedLevel) ** 3n
        : undefined
    const autoIncrement = carry !== undefined && carry >= 0n ? carry : undefined
    if (autoIncrement !== undefined)
      summary.scenarioNote = [
        summary.scenarioNote,
        '缺少同龄对照时沿用本轮预计日增量',
      ]
        .filter(Boolean)
        .join('，')
    const options: PlanOptions = {
      horizon,
      objective,
      priority,
      zone,
      overhead: Number(form.overhead) * 60000,
      daily: form.limited ? [form.open, form.close] : undefined,
      cost: 'workbook',
      payout: values['plan.payout'] === 'unknown' ? 'unknown' : 'cube',
      fallbackRawPerDay: form.fallback.trim()
        ? points(form.fallback)
        : autoIncrement,
      carriedFallback: autoIncrement !== undefined,
    }
    const model = prepareSchedule(facts, options, rate)
    summary.age = model.age
    summary.context = model.context
    summary.threshold = model.threshold(
      model.panel,
      model.balance,
      objective.kind === 'target' ? objective.goals : undefined,
    )
    let custom: number[] | undefined
    if (form.custom.trim()) {
      const parts = form.custom.trim().split(/[+＋,，]/)
      if (parts.length > 366) throw Error('自定日程最多 366 次转生。')
      let t = 0
      custom = parts.map((v) => (t += dayOffset(v)))
    }
    const paths: Candidate[] = []
    const provenance = new Set(summary.historyIds)
    const search = searchSchedules(
      model,
      {
        custom,
        onCandidate(p) {
          if (p.status === 'illegal') return
          paths.push(candidate(p, model.anchor))
          for (const r of p.rows)
            for (const id of [
              ...r.growth.ids,
              ...(r.settlement?.ids ?? []),
              ...(r.purchase?.ids ?? []),
            ])
              provenance.add(id)
        },
      },
      cancelled,
    )
    for (;;) {
      const next = search.next()
      const reply = { ...summary, search: next.value, done: !!next.done }
      if (next.done) {
        const s = next.value
        // Scenario assumptions cannot become an observed frozen baseline.
        if (scenario.excludesBalance || scenario.calculatorFields.length)
          return { ...reply, capability: 'projection' }
        const context = trialContext(model, options, facts, {
          slot: request.slot,
          revision: request.revision,
          cutoff: asOf,
          anchorId: rate.lastObservationId!,
        })
        const choices = [
          ...(s.best ? [{ label: '领先日程', plan: s.best }] : []),
          ...s.comparisons,
        ]
        const seen = new Set<string>()
        const drafts = choices.flatMap(({ label, plan }) => {
          const key = plan.offsets.join()
          if (
            s.cancelled ||
            seen.has(key) ||
            plan.status !== 'complete' ||
            !plan.rows.some((r) => !r.residual)
          )
            return []
          seen.add(key)
          // The custom comparison may continue after reaching its objective.
          const executed =
            objective.kind === 'target'
              ? simulateSchedule(model, plan.offsets, 'firstHit')
              : plan
          if (!executed.rows.some((r) => !r.residual)) return []
          const carried = rate.sourceCycleIds.includes(
            facts.timeline.grouping.cycles.at(-1)!.id,
          )
            ? rate.rateAaPerDay
            : undefined
          return [
            {
              label,
              draft: trialDraft(
                context,
                paths,
                executed,
                facts,
                [...provenance, ...rate.observationIds],
                carried,
              ),
            },
          ]
        })
        const advice = firstActionAdvice(
          context,
          model,
          paths,
          reviews,
          s.cancelled,
        )
        return { ...reply, drafts, advice, capability: advice.status }
      }
      yield reply
    }
  } catch (e) {
    return {
      ...summary,
      error: e instanceof Error ? e.message : '请核对本档记录与规划输入。',
    }
  }
}
