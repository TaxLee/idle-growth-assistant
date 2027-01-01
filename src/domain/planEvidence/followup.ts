import { balancesAt, ledger, purchaseEvidenceValid } from '../ledger'
import { legacyPlan } from '../legacyPlans'
import {
  attributes,
  type Entry,
  type Fact,
  type Journal,
  type Observation,
  type Panel,
  type Slot,
  type Timeline,
} from '../model'
import { DAY, nextDay, startOfDay } from '../time'
import { compareOrder, historyAt, rebirthPairs, timeline } from '../timeline'
import { windows } from '../planning/calendar'
import { budget, maximize, purchase } from '../workbook'
import {
  floor,
  includesPurchase,
  meets,
  panelMatches,
  points,
  tolerance,
  type FrozenPlan,
} from './model'
import { environment, priorPlan } from './snapshot'
import { timedLevel } from './curve'
import { readPlan } from './validate'

type Action = {
  kind: 'rebirth' | 'upgrade' | 'observation'
  finalLevel?: boolean
  captureNow?: boolean
  edit?: string
  rebirthId?: string
  at?: number
}
type Link = { id: string; label: string; at: number; knownAt: number }
export interface Deviation {
  step: number
  timingMs: number
  levelError?: bigint
  settlementError?: bigint
  costError?: bigint
  referenceLevel?: string
  growthError?: bigint
  predictedGain?: bigint
  purchaseTimingMs?: number
  actualLevel?: string
  actualPayout?: string
  actualCost?: string
  before?: Panel
  after?: Panel
  activeMs?: number
}
export interface PlanReview {
  plan: FrozenPlan
  status: 'waiting' | 'missing' | 'deviated' | 'missed' | 'complete'
  reason: string
  links: Link[]
  deviations: Deviation[]
  next?: Action
  finishedAt?: number
  balanceError?: bigint
  panelError?: bigint
  etaErrorMs?: number
  actualPanel?: Panel
  actualBalance?: string
}
type Task = { kind: 'rebirth' | 'upgrade'; expectedAt: number; step: number }

function expectedActions(plan: FrozenPlan) {
  const actions: Task[] = []
  plan.steps.forEach((step, index) => {
    if (step.kind === 'reset')
      actions.push({ kind: 'rebirth', expectedAt: step.at, step: index })
    if (includesPurchase(plan.steps[index - 1]?.panel ?? plan.panel, step))
      actions.push({ kind: 'upgrade', expectedAt: step.end, step: index })
  })
  return actions
}

function changed(plan: FrozenPlan, data: Journal, asOf: number, current: Timeline) {
  const p = current.points.find((row) => row.id === plan.anchorId)
  if (
    !p ||
    p.at !== plan.anchor ||
    p.sequence !== plan.sequence ||
    p.level !== plan.level ||
    current.current?.points[0]?.id !== plan.roundId ||
    current.mixedPlayers
  )
    return true
  if (environment(data, current) !== plan.environment) return true
  const player = current.points.find((row) => row.observation?.playerId)?.observation?.playerId
  if (plan.playerId !== undefined && player !== plan.playerId) return true
  const facts = new Map<string, Fact>(
    [...data.events, ...data.observations].map((f) => [f.id, f]),
  )
  // A backfilled fact can change the round or the training prefix without
  // modifying any ID in the original evidence set.
  for (const row of facts.values()) {
    if ((row.firstKnownAt ?? -Infinity) <= plan.frozenAt) continue
    const at = row.time.precision === 'date' ? startOfDay(row.time) : row.time.timestamp
    if (at <= plan.anchor) return true
  }
  const balances = new Map(data.balances.map((b) => [b.id, b.versions]))
  for (const source of plan.sources) {
    const f = facts.get(source.id)
    if (f) {
      if (
        (f.editedAt ?? f.firstKnownAt) !== source.knownAt ||
        (!plan.legacy && source.version !== (f.revisions?.length ?? 0))
      )
        return true
    } else {
      const versions = balances.get(source.id)
      const index = versions?.findLastIndex((v) => v.knownAt <= asOf)
      if (
        !versions ||
        index === undefined ||
        index < 0 ||
        versions[index].knownAt !== source.knownAt ||
        (!plan.legacy && source.version !== index)
      )
        return true
    }
  }
  // Either order of a paired reset and level 1 represents one round boundary.
  // Its settlement belongs to the starting wallet even when the reset was entered last.
  if (p.event && !plan.legacy && !plan.sources.some((s) => s.id === p.event?.id)) return true
  const boundary = p.event && compareOrder(p.event, p) > 0 ? p.event : p
  const ledgerAtStart = ledger(data, asOf, {
    id: boundary.id,
    sequence: boundary.sequence,
    at: plan.anchor,
  })
  return (
    ledgerAtStart.balance?.toString() !== plan.balance ||
    !panelMatches(plan.panel, ledgerAtStart.panel)
  )
}

function actualEvents(data: Journal, plan: FrozenPlan, asOf: number) {
  const through = Math.min(plan.deadline + DAY, asOf)
  const pairs = rebirthPairs(data)
  const paired = new Map([...pairs].map(([one, reset]) => [reset, one]))
  const ones = new Map(data.observations.filter((o) => o.level === '1').map((o) => [o.id, o]))
  const records: { at: number; row: Fact }[] = []
  for (const row of [...data.events, ...data.observations]) {
    if (row.time.precision === 'date') {
      if (nextDay(row.time) > plan.anchor && startOfDay(row.time) <= through)
        records.push({ at: startOfDay(row.time), row })
      continue
    }
    const at = row.time.timestamp
    if (
      at > through ||
      at < plan.anchor ||
      (at === plan.anchor &&
        compareOrder(row, { id: plan.anchorId, sequence: plan.sequence }) <= 0)
    )
      continue
    if (pairs.has(row.id) || pairs.get(plan.anchorId) === row.id) continue
    records.push({ at, row })
  }
  records.sort((a, b) => a.at - b.at || compareOrder(a.row, b.row))
  return { records, partner: (id: string) => ones.get(paired.get(id) ?? '') }
}

// Compare the allocation once all parts of a purchase have arrived. Use
// the workbook price of that basket so a price difference can still be measured.
function followsAllocation(
  plan: FrozenPlan,
  before: Panel,
  after: Panel,
  paid: bigint,
  step: number,
) {
  if (plan.cost === 'receipt') return panelMatches(plan.steps[step].panel, after)
  const amount = budget(before, after, plan.scope).cost
  if (!amount || !paid) return false
  const allocate = plan.mode === 'deadline' ? maximize : purchase
  return panelMatches(allocate(before, plan.targets, amount, plan.scope).panel, after)
}

function review(plan: FrozenPlan, journal: Journal, asOf: number, slot: Slot): PlanReview {
  const links: Link[] = [],
    deviations: Deviation[] = []
  const result = (status: PlanReview['status'], reason: string, next?: Action): PlanReview => ({
    plan,
    links,
    deviations,
    status,
    reason,
    next,
  })
  if (slot !== plan.slot) return result('missing', '日程来自其他档位，仅供回看。')
  if (asOf < plan.frozenAt) return result('waiting', '尚未到保存时刻。')
  const data = { ...journal, ...historyAt(journal, asOf) }
  const anchorLine = timeline(data, plan.anchor)
  if (changed(plan, data, asOf, anchorLine))
    return result('missing', '起点或依据有修订，已暂停核对。')
  const { records, partner } = actualEvents(data, plan, asOf)
  const actions = expectedActions(plan)
  const spans =
    plan.window && windows(plan.anchor, plan.deadline - plan.anchor, plan.zone, plan.window)
  const money = new Map(balancesAt(journal, asOf).map((b) => [b.eventId + '|' + b.phase, b]))
  const priorIds = new Set(plan.sources.map((s) => s.id))
  let player = plan.playerId
  let lastReset: string | undefined
  let index = 0
  let funds = BigInt(plan.balance),
    actual = plan.panel
  let hitAt: number | undefined
  let lastAction = plan.anchor
  let previousLevel = BigInt(plan.level)
  let declined = anchorLine.current?.declined

  function complete(at: number): PlanReview {
    const final = plan.steps.at(-1)!
    const expected = floor(final.panel),
      observed = floor(actual)
    const eta = plan.choices[plan.selected].hitAt
    if (plan.mode === 'target' && (hitAt === undefined || hitAt > plan.deadline)) {
      return result('missed', '按记录执行，未在期限内购齐目标。')
    }
    return {
      ...result('complete', '已按实际收支和面板核对。'),
      finishedAt: at,
      actualPanel: actual,
      actualBalance: String(funds),
      panelError:
        observed === undefined || expected === undefined ? undefined : observed - expected,
      balanceError: funds - BigInt(final.balance),
      etaErrorMs: hitAt === undefined || eta === undefined ? undefined : hitAt - eta,
    }
  }
  function link(f: Fact, at: number, label: string) {
    if (
      f.firstKnownAt === undefined ||
      f.firstKnownAt <= plan.frozenAt ||
      f.firstKnownAt < at ||
      at <= plan.frozenAt ||
      priorIds.has(f.id)
    )
      return false
    links.push({ id: f.id, label, at, knownAt: f.firstKnownAt })
    return true
  }
  function receipt(
    eventId: string,
    phase: 'beforeSettlement' | 'afterSettlement' | 'afterPurchase',
  ) {
    const row = money.get(eventId + '|' + phase)
    if (!row) return
    if (
      row.firstKnownAt <= plan.frozenAt ||
      row.firstKnownAt < row.at ||
      row.at <= plan.frozenAt ||
      BigInt(row.powerRaw) !== funds
    )
      return false
    links.push({
      id: row.id,
      label:
        phase === 'beforeSettlement'
          ? '结算前余额'
          : phase === 'afterSettlement'
            ? '结算后余额'
            : '购后余额',
      at: row.at,
      knownAt: row.knownAt ?? row.firstKnownAt,
    })
    return true
  }
  const anchorRealm = anchorLine.latest?.realm
  // A later matching receipt cannot explain an earlier discrepancy. A partial
  // panel is still evidence for its stated fields, not proof of the final state.
  function conflict(row: Observation, balance: bigint) {
    if (row.observedRealm && anchorRealm && row.observedRealm !== anchorRealm)
      return result('deviated', '实测秘境已变，原日程仅供回看。')
    if (
      (row.observedBalanceRaw !== undefined && BigInt(row.observedBalanceRaw) !== balance) ||
      attributes.some((k) => {
        const seen = row.observedPanel?.[k]
        return (
          seen !== undefined && actual[k] !== undefined && points(seen) !== points(actual[k])
        )
      })
    )
      return result('missing', '实测与收支或面板不符，请核对漏记的交易。', {
        kind: 'observation',
        edit: row.id,
      })
  }
  for (const [position, { row, at }] of records.entries()) {
    const task = actions[index]
    if (row.time.precision === 'date')
      return result('missing', '有只记到日期的变更，需核对实际时刻。')
    if ('level' in row) {
      if (row.playerId && player && row.playerId !== player)
        return result('missing', '玩家 ID 不同，不能合并核对。')
      player ??= row.playerId
      if (row.level === '1') {
        if (task?.kind === 'rebirth')
          return result('missing', '已记到 1 级，还需要转生前等级和实际到账。', {
            kind: 'rebirth',
            at,
          })
        return result('deviated', '有计划外的新一轮，原日程仅供回看。')
      }
      const discrepancy = conflict(row, funds)
      if (discrepancy) return discrepancy
      if (BigInt(row.level) < previousLevel) declined = true
      previousLevel = BigInt(row.level)
      if (task || at < (plan.mode === 'target' ? lastAction : plan.deadline)) continue
      if (row.observedBalanceRaw === undefined || !row.observedPanel) continue
      if (!link(row, at, '终点实测'))
        return result('missing', '请核对终点实测的发生与首次获知时刻。')
      if (!panelMatches(actual, row.observedPanel))
        return result('missing', '终点面板缺少数值，请补齐实测。', {
          kind: 'observation',
          edit: row.id,
        })
      actual = row.observedPanel
      return complete(at)
    }
    if (row.type !== 'rebirth' && row.type !== 'upgrade')
      return result('deviated', '环境已变，原日程仅供回看。')
    if (at > plan.deadline && plan.mode === 'deadline')
      return result('deviated', '核对截止面板前发生了其他交易。')
    if (!task || task.kind !== row.type)
      return result('deviated', '实际操作顺序与选定日程不同。')
    const timingMs = at - task.expectedAt
    if (Math.abs(timingMs) > tolerance)
      return result('deviated', '实际操作与日程相差超过五分钟。')
    if (
      spans &&
      !spans.some((span) => span.start <= at - plan.anchor && at - plan.anchor <= span.end)
    )
      return result('deviated', '实际操作超出冻结日程的可操作时段。')
    const edit: Action = { kind: row.type, edit: row.id }
    if (!link(row, at, row.type === 'rebirth' ? '转生' : '购买'))
      return result('missing', '实际操作须晚于冻结，首次获知不能早于操作。', edit)
    const step = plan.steps[task.step]
    const delta = deviations[task.step] ?? { step: task.step, timingMs }
    deviations[task.step] = delta
    delta.before ??= actual
    let verified: boolean | undefined
    if (row.type === 'rebirth') {
      const one = partner(row.id)
      if (one?.playerId && player && one.playerId !== player)
        return result('missing', '同刻 1 级来自不同玩家。')
      player ??= one?.playerId
      if (one?.confirmedFinalLevel === null)
        return result('missing', '同刻 1 级记录跳过了转生前等级，请先核对。', {
          kind: 'observation',
          edit: one.id,
          finalLevel: true,
        })
      const level = one?.confirmedFinalLevel ?? row.confirmedFinalLevel
      if (!level || row.actualSettledPowerRaw === undefined)
        return result('missing', '请补记转生前等级和实际到账。', edit)
      if (declined || BigInt(level) < previousLevel)
        return result(
          'deviated',
          '本轮等级曾下降，或确认的转生前等级低于实测。请核对轮次和等级。',
          edit,
        )
      previousLevel = 1n
      if (one?.confirmedFinalLevel && !link(one, at, '转生前等级'))
        return result('missing', '请核对转生前等级的发生与首次获知时刻。', edit)
      if (receipt(row.id, 'beforeSettlement') === false)
        return result('missing', '请核对结算前余额的收支与首次获知时刻。', edit)
      if (one) {
        const amount =
          compareOrder(one, row) < 0 ? funds : funds + BigInt(row.actualSettledPowerRaw)
        const discrepancy = conflict(one, amount)
        if (discrepancy) return discrepancy
      }
      delta.activeMs = at - lastAction
      funds += BigInt(row.actualSettledPowerRaw)
      verified = receipt(row.id, 'afterSettlement')
      delta.levelError = BigInt(level) - BigInt(step.level!)
      if (task.step === 0 && plan.curve) {
        try {
          const reference = timedLevel(plan.curve, at - plan.anchor)
          delta.referenceLevel = String(reference)
          delta.predictedGain = reference - BigInt(plan.level)
          delta.growthError = BigInt(level) - reference
        } catch {
          // A late action may exceed a finite curve. Keep the scheduled
          // comparison but leave the time-adjusted comparison empty.
        }
      }
      delta.settlementError = BigInt(row.actualSettledPowerRaw) - BigInt(step.payout!)
      delta.actualLevel = level
      delta.actualPayout = row.actualSettledPowerRaw
      lastReset = row.id
    } else {
      if (row.rebirthId !== lastReset) return result('missing', '请核对购买关联的转生。', edit)
      if (
        !row.before ||
        (row.beforeMeasurement?.asOf ?? 0) > asOf ||
        !purchaseEvidenceValid(journal, row) ||
        !panelMatches(actual, row.before)
      )
        return result('missing', '请核对购买前面板和来源顺序。', edit)
      if (
        !row.after ||
        !attributes.every((k) => step.panel[k] === undefined || row.after?.[k] !== undefined) ||
        row.costPowerRaw === undefined
      )
        return result('missing', '请补记购买后面板和实付神力。', edit)
      if (attributes.some((k) => row.after?.[k] !== undefined && row.before?.[k] === undefined))
        return result('missing', '请补齐购买后所列属性的购买前原值。', edit)
      // A receipt may fill in untouched attributes that were unknown at
      // planning time. Never replace the start of an existing split purchase.
      delta.before = { ...row.before, ...delta.before }
      if (
        attributes.some(
          (k) =>
            row.before?.[k] !== undefined &&
            row.after?.[k] !== undefined &&
            points(row.before[k]) > points(row.after[k]),
        )
      )
        return result('missing', '购买后面板低于购买前，请核对。', edit)
      if (
        attributes.some(
          (k) =>
            !plan.scope.includes(k) &&
            row.before?.[k] !== undefined &&
            row.after?.[k] !== undefined &&
            points(row.before[k]) !== points(row.after[k]),
        )
      )
        return result('deviated', '实际购买超出所选属性范围。')
      actual = row.after
      delta.after = actual
      funds -= BigInt(row.costPowerRaw)
      if (funds < 0n) return result('missing', '实付超过可用余额，请核对收支。', edit)
      verified = receipt(row.id, 'afterPurchase')
      delta.actualCost = String(BigInt(delta.actualCost ?? 0) + BigInt(row.costPowerRaw))
      delta.costError = BigInt(delta.actualCost) - BigInt(step.spent)
      delta.purchaseTimingMs = timingMs
      if (plan.mode === 'target' && meets(actual, plan.targets, plan.scope)) hitAt ??= at
    }
    if (verified === false)
      return result('missing', '请核对确认余额的收支与首次获知时刻。', edit)
    lastAction = at
    // Look ahead to the next transaction without consuming intervening
    // observations. The main loop still checks each against this partial state.
    if (
      row.type === 'upgrade' &&
      hitAt === undefined &&
      !meets(actual, step.panel, attributes)
    ) {
      let cursor = position + 1
      while (cursor < records.length && 'level' in records[cursor].row) cursor++
      const next = records[cursor]
      // The player may still be entering the last purchase in separate parts.
      if (
        !next &&
        plan.mode === 'target' &&
        index === actions.length - 1 &&
        asOf <= Math.min(plan.deadline, task.expectedAt + tolerance)
      )
        continue
      if (
        next &&
        'type' in next.row &&
        next.row.type === 'upgrade' &&
        next.row.rebirthId === lastReset &&
        Math.abs(next.at - task.expectedAt) <= tolerance
      )
        continue
    }
    if (row.type === 'upgrade') {
      if (step.kind === 'reset') {
        const resetAt = step.at + delta.timingMs
        if (Math.abs(at - resetAt - plan.overhead) > tolerance)
          return result('deviated', '实际操作耗时与约定相差超过五分钟。')
        if (
          spans &&
          !spans.some(
            (span) => span.start <= resetAt - plan.anchor && at - plan.anchor <= span.end,
          )
        )
          return result('deviated', '转生与购买未在同一个可操作时段内完成。')
      }
      const unfinished =
        plan.mode === 'target' && hitAt === undefined && index === actions.length - 1
      if (
        !unfinished &&
        !followsAllocation(plan, delta.before, actual, BigInt(delta.actualCost!), task.step)
      )
        return result('deviated', '实际加点、实付或目标范围与所选方案不符。')
    }
    index++
    if (
      index === actions.length &&
      row.type === 'upgrade' &&
      verified &&
      (plan.mode === 'target' || at === plan.deadline)
    )
      return complete(at)
  }
  const next = actions[index]
  if (next) {
    const pending = asOf < next.expectedAt
    const name = next.kind === 'rebirth' ? '转生' : '购买'
    return result(
      pending ? 'waiting' : 'missing',
      pending ? '等待下一次' + name + '。' : '尚缺' + name + '回执，请按实际操作补记。',
      {
        kind: next.kind,
        rebirthId: next.kind === 'upgrade' ? lastReset : undefined,
        captureNow:
          Math.floor(asOf / 1000) * 1000 > plan.frozenAt &&
          Math.abs(asOf - next.expectedAt) <= tolerance &&
          asOf <= plan.deadline,
      },
    )
  }
  if (plan.mode === 'deadline' && asOf < plan.deadline)
    return result('waiting', '等待截止时刻的面板和余额。')
  if (plan.mode === 'target' && links.some((l) => l.label === '购买'))
    return result('missing', '请确认购后余额或补记终点实测。', {
      kind: 'upgrade',
      edit: links.findLast((l) => l.label === '购买')?.id,
    })
  return result('missing', '请补记截止后 24 小时内的实测面板与余额。', { kind: 'observation' })
}

export function followPlan(entry: Entry, data: Journal, asOf: number, slot: Slot): PlanReview {
  return review(readPlan(entry), data, asOf, slot)
}
export function reviewPlans(data: Journal, asOf: number, slot: Slot): PlanReview[] {
  const plans = data.entries
    .filter((e) => e.kind === 'plan' && e.createdAt <= asOf)
    .map(readPlan)
  for (const raw of data.planTrials) {
    const old = legacyPlan(raw)
    if (old.frozenAt <= asOf) plans.push(priorPlan(old, data))
  }
  return plans
    .sort((a, b) => b.frozenAt - a.frozenAt)
    .map((plan) => review(plan, data, asOf, slot))
}
