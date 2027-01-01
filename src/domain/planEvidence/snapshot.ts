import { firstCurve } from './curve'
import { ledger } from '../ledger'
import { legacyPlan, type LegacyPlan } from '../legacyPlans'
import {
  attributes,
  type Attribute,
  type Entry,
  type Journal,
  type Panel,
  type Slot,
  type Timeline,
} from '../model'
import type { Candidate, ScheduleInput } from '../planner'
import { startOfDay } from '../time'
import { historyAt, timeline } from '../timeline'
import { check } from '../validateFields'
import { combat } from '../workbook'
import {
  includesPurchase,
  key,
  panelMatches,
  type FrozenPlan,
  type PlanStep,
  type Search,
  type Source,
  type Ticket,
} from './model'
import { validatePlanSource } from './validate'

function changesThrough(data: Journal, line: Timeline) {
  return data.events.filter(
    (e) =>
      e.type !== 'rebirth' &&
      e.type !== 'upgrade' &&
      (e.time.precision === 'date' ? startOfDay(e.time) : e.time.timestamp) <= line.asOf,
  )
}

export function environment(data: Journal, line: Timeline) {
  const p = line.latest
  return JSON.stringify([
    p?.realm,
    p?.talent,
    p?.version,
    changesThrough(data, line)
      .map((e) => e.id)
      .sort(),
  ])
}

function refs(
  data: Journal,
  line: Timeline,
  steps: PlanStep[],
  input: ScheduleInput,
): Source[] {
  const latest = line.latest!
  const view = ledger(data, line.asOf)
  check(
    view.balance !== undefined &&
      view.balance.toString() === input.balance &&
      panelMatches(input.panel, view.panel),
    '请先补记当前面板和余额，再冻结日程。',
  )
  const wanted = new Set([latest.id, line.current!.points[0].id])
  if (latest.event) wanted.add(latest.event.id)
  const identity = line.points.find((p) => p.observation?.playerId)
  if (identity) wanted.add(identity.id)
  for (const step of steps) for (const id of step.evidence) wanted.add(id)
  for (const proof of view.balanceEvidence) wanted.add(proof.id)
  for (const proof of Object.values(view.panelEvidence)) wanted.add(proof.id)
  const sources: Source[] = []
  const visible = { ...data, ...historyAt(data, line.asOf) }
  for (const event of changesThrough(visible, line)) wanted.add(event.id)
  for (const fact of [...visible.observations, ...visible.events]) {
    if (!wanted.delete(fact.id)) continue
    sources.push({
      id: fact.id,
      version: fact.revisions?.length ?? 0,
      knownAt: fact.editedAt ?? fact.firstKnownAt,
    })
  }
  for (const b of data.balances) {
    if (!wanted.delete(b.id)) continue
    const version = b.versions.findLastIndex((v) => v.knownAt <= line.asOf)
    check(version >= 0, '余额版本不可用。')
    sources.push({ id: b.id, version, knownAt: b.versions[version].knownAt })
  }
  check(wanted.size === 0, '日程依据有变，请重新计算。')
  return sources
}

function actionSteps(candidate: Candidate, input: ScheduleInput): PlanStep[] {
  const steps: PlanStep[] = []
  for (const step of candidate.steps) {
    if (step.kind === 'tail') continue
    if (step.kind === 'purchase' && !includesPurchase(steps.at(-1)?.panel ?? input.panel, step))
      continue
    const { kind, at, end, spent, balance, panel, evidence, basis } = step
    steps.push({
      kind,
      at,
      end,
      spent,
      balance,
      panel,
      evidence,
      basis,
      ...(kind === 'reset' ? { level: step.level, payout: step.payout } : {}),
    })
    if (input.mode === 'target' && step.end === candidate.hitAt) break
  }
  return steps
}

export function freezePlan(
  data: Journal,
  slot: Slot,
  cutoff: number,
  input: ScheduleInput,
  result: Search,
  chosen: Candidate,
  createdAt: number,
): Entry {
  const visible = { ...data, ...historyAt(data, cutoff) }
  const line = timeline(visible, cutoff)
  const latest = line.latest
  check(
    latest &&
      !line.mixedPlayers &&
      !latest.uncertain &&
      !line.environmentChanged &&
      latest.at === result.origin,
    '实测起点或环境有变，请补记当前等级再重算。',
  )
  check(!chosen.issue && input.balance !== undefined, '请先核对日程和余额。')
  const steps = actionSteps(chosen, input)
  const selected = result.offsets.findIndex(
    (offsets) => offsets.join() === chosen.offsets.join(),
  )
  check(selected >= 0 && steps.length > 0, '请选一条可以执行的日程。')
  const details = new Map<string, Candidate>()
  for (const c of [result.best, ...result.alternatives, chosen])
    if (c) details.set(c.offsets.join(), c)
  const choices = result.offsets.map((offsets, i) => {
    const c = details.get(offsets.join())
    const summary = result.summaries?.[i] ?? c
    return {
      offsets,
      title: c?.title,
      score: summary?.score,
      hitAt: summary?.hitAt,
      issue: summary?.issue,
    }
  })
  const ticket: Ticket = {
    version: 1,
    slot,
    cutoff,
    anchorId: latest.id,
    anchor: latest.at,
    sequence: latest.sequence,
    level: latest.level,
    roundId: line.current!.points[0].id,
    playerId: line.points.find((p) => p.observation?.playerId)?.observation?.playerId,
    environment: environment(visible, line),
    deadline: result.deadline,
    zone: input.zone,
    mode: input.mode,
    scope: [...(input.scope ?? attributes)],
    panel: input.panel,
    balance: input.balance,
    targets: input.targets,
    overhead: Math.round((input.overheadMinutes ?? 0) * 60_000),
    window: input.window,
    fallbackRaw: input.fallbackRaw ? BigInt(input.fallbackRaw).toString() : undefined,
    carry: input.carry !== false,
    cost: input.cost ?? 'workbook',
    payout: input.payout ?? 'cube',
    choices,
    selected,
    steps,
    curve: firstCurve(line, steps[0]),
    sources: refs(data, line, steps, input),
  }
  const entry: Entry = {
    id: key(slot, latest.at),
    kind: 'plan',
    createdAt,
    payload: JSON.stringify(ticket),
  }
  const existing = data.entries.find((e) => e.id === entry.id)
  if (existing?.payload === entry.payload) return existing
  check(
    !existing &&
      !data.planTrials.some((raw) => {
        const p = legacyPlan(raw)
        return p.slot === slot && p.anchor === latest.at
      }),
    '这个实测起点已冻结日程。',
  )
  validatePlanSource(entry, data)
  return entry
}

// Legacy goals and hit times were stored in a different scale. Translate
// for the view only. The original backup and its identifiers stay intact.
export function priorPlan(saved: LegacyPlan, data: Journal): FrozenPlan {
  const visible = historyAt(data, saved.cutoff)
  const line = timeline(visible, saved.cutoff)
  const origin = line.points.find((p) => p.id === saved.anchorId)
  const scope: Attribute[] = [...combat]
  const targets: Panel = { ...saved.goals }
  if (saved.priority.exp !== undefined) {
    const amount = BigInt(saved.priority.exp)
    targets.exp = String(amount / 100n) + '.' + String(amount % 100n).padStart(2, '0')
    scope.push('exp')
  }
  if (saved.priority.other !== undefined) {
    targets.other = saved.priority.other
    scope.push('other')
  }
  const steps: PlanStep[] = []
  if (saved.initialSpend !== undefined && saved.initialAt !== undefined)
    steps.push({
      kind: 'purchase',
      at: saved.initialAt,
      end: saved.initialAt,
      spent: saved.initialSpend,
      panel: saved.steps[0].before,
      balance: String(BigInt(saved.balance) - BigInt(saved.initialSpend)),
      evidence: [],
    })
  for (const s of saved.steps)
    steps.push({
      kind: 'reset',
      at: saved.anchor + s.offset,
      end: saved.anchor + s.offset + saved.overhead,
      level: s.level,
      payout: s.settled,
      spent: s.spent,
      balance: s.balance,
      panel: s.after,
      basis: s.basis,
      evidence: s.ids,
    })
  const {
    id,
    slot,
    cutoff,
    frozenAt,
    anchorId,
    anchor,
    level,
    zone,
    panel,
    balance,
    overhead,
    cost,
    payout,
    selected,
  } = saved
  return {
    version: 1,
    legacy: true,
    id,
    slot,
    cutoff,
    anchorId,
    anchor,
    level,
    zone,
    scope,
    panel,
    balance,
    overhead,
    cost,
    payout,
    selected,
    frozenAt,
    steps,
    targets,
    mode: saved.goals ? 'target' : 'deadline',
    deadline: anchor + saved.horizon,
    carry: false,
    fallbackRaw: saved.fallback,
    window: saved.daily ? { start: saved.daily[0], end: saved.daily[1] } : undefined,
    environment: environment({ ...data, ...visible }, line),
    sequence: origin?.sequence ?? 0,
    roundId: line.current?.points[0].id ?? anchorId,
    playerId: line.points.find((p) => p.observation?.playerId)?.observation?.playerId,
    choices: saved.candidates.map((c) => ({
      offsets: c.offsets,
      score: c.floor,
      issue: c.complete ? undefined : '原方案资料不足。',
      hitAt: c.hit === undefined ? undefined : anchor + c.hit,
    })),
    sources: saved.sources.map((s) => ({
      id: s.id,
      knownAt: s.known ?? undefined,
      version: 0,
    })),
  }
}
