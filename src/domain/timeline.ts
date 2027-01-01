import { attributes } from './model'
import type {
  Fact,
  GrowthEvent,
  History,
  Interval,
  Observation,
  Origin,
  Point,
  Round,
  Timeline,
} from './model'
import { cube } from './power'
import { HOUR, nextDay, startOfDay, ZONE } from './time'

/** Only the explicitly selected author history carries this date-only fact. */
export function confirmedRealm(): GrowthEvent {
  return {
    id: 'confirmed-history:2026-10-19:realm',
    source: 'confirmed_history',
    sequence: 0,
    type: 'realm_change',
    time: { date: '2026-10-19', timeZone: ZONE, precision: 'date' },
    realmName: '遗忘 IV',
    note: '玩家确认的历史说明（PRD 第 1.5 节），具体时刻待补充。',
  }
}

function versionAt(record: Fact, knownAt: number): Fact | undefined {
  if (record.firstKnownAt !== undefined && record.firstKnownAt > knownAt) return
  const prior = record.revisions
  const index = prior?.findIndex((v) => v.until > knownAt) ?? -1
  const visible = prior && index >= 0 ? prior[index].row : record
  if (visible.editedAt !== undefined && visible.editedAt > knownAt) return
  if (visible.firstKnownAt !== undefined && visible.firstKnownAt > knownAt) return
  if (!prior || index < 1) return visible
  return { ...visible, revisions: prior.slice(0, index) }
}

// Infinity is used by edit previews that need to check every stored fact.
function checkCutoff(value: number) {
  if (typeof value !== 'number' || Number.isNaN(value)) throw new Error('请核对历史截点。')
}

/** Resolve the knowledge clock first. The occurrence cutoff belongs to timeline(). */
export function historyAt(history: History, knownAt: number): History {
  checkCutoff(knownAt)
  const result: History = {
    observations: [],
    events: [],
    deletions: [],
    settings: { ...history.settings },
  }
  function restore(record: Fact) {
    const fact = versionAt(record, knownAt)
    if (!fact) return
    if ('level' in fact) result.observations.push(fact)
    else result.events.push(fact)
  }
  history.observations.forEach(restore)
  history.events.forEach(restore)
  for (const deletion of history.deletions) {
    if (deletion.deletedAt === undefined || deletion.deletedAt <= knownAt)
      result.deletions.push(deletion)
    else if (deletion.row) restore(deletion.row)
  }
  return result
}

/** Viewing a journal uses the same cutoff for what was known and what had occurred. */
export function visibleTimeline(history: History, asOf: number): Timeline {
  return timelineSnapshot(history, asOf).line
}

export type TimelineSnapshot = { history: History; line: Timeline; nextChangeAt: number }

/** Reuse derived points only while the caller's immutable inputs and both clocks allow it. */
export function timelineSnapshot(
  history: History,
  asOf: number,
  previous?: TimelineSnapshot,
): TimelineSnapshot {
  checkCutoff(asOf)
  if (
    previous &&
    previous.history.observations === history.observations &&
    previous.history.events === history.events &&
    previous.history.deletions === history.deletions &&
    previous.history.settings === history.settings &&
    previous.line.asOf <= asOf &&
    asOf < previous.nextChangeAt
  ) {
    if (previous.line.asOf === asOf) return previous
    return { ...previous, line: { ...previous.line, asOf } }
  }

  let nextChangeAt = Infinity
  function boundary(at?: number) {
    if (at !== undefined && at > asOf && at < nextChangeAt) nextChangeAt = at
  }
  function knowledge(row: Fact) {
    boundary(row.firstKnownAt)
    boundary(row.editedAt)
    // The current version may be several edits ahead, or missing an older image.
    if (row.revisions) {
      for (const version of row.revisions) {
        if (version.until <= asOf) continue
        boundary(version.row.editedAt)
        boundary(version.until)
        break
      }
    }
  }
  history.observations.forEach(knowledge)
  history.events.forEach(knowledge)
  for (const deletion of history.deletions) {
    if (deletion.deletedAt === undefined || deletion.deletedAt <= asOf) continue
    boundary(deletion.deletedAt)
    if (deletion.row) knowledge(deletion.row)
  }

  const known = historyAt(history, asOf)
  const line = timeline(known, asOf)
  const future: Step[] = []
  function occurrence(fact: Fact) {
    if ('timestamp' in fact.time) {
      const at = fact.time.timestamp
      if (at > asOf) {
        boundary(at)
        future.push({ at, phase: 'exact', fact })
      }
    } else {
      boundary(startOfDay(fact.time))
      boundary(nextDay(fact.time))
    }
  }
  known.observations.forEach(occurrence)
  known.events.forEach(occurrence)
  if (future.length) {
    // Include intervening events for adjacency, but count only readings and unpaired resets.
    future.sort((a, b) => a.at - b.at || compareOrder(a.fact, b.fact))
    const resets = new Set(Array.from(paired(future).values(), (event) => event.id))
    for (const { fact } of future) {
      if ('type' in fact && (fact.type !== 'rebirth' || resets.has(fact.id))) continue
      if (line.futureObservations) line.futureObservations.count++
      else line.futureObservations = { count: 1, firstId: fact.id }
    }
  }
  return { history, line, nextChangeAt }
}

/** Only compare fields with evidence at both ends. A partial panel overrides individual cells. */
export function differentPanel(left: Point, right: Point) {
  const a = left.observation
  const b = right.observation
  if ((!a?.observedPanel && !a?.calculator) || (!b?.observedPanel && !b?.calculator))
    return false
  return attributes.some((field, index) => {
    const before = a.observedPanel?.[field] ?? a.calculator?.current[index]
    const after = b.observedPanel?.[field] ?? b.calculator?.current[index]
    return before !== undefined && after !== undefined && BigInt(before) !== BigInt(after)
  })
}

/** A first realm label starts a new evidence segment, even where charts stay continuous. */
export function sameEvidenceSegment(left: Point, right: Point) {
  return (
    left.round === right.round &&
    left.segment === right.segment &&
    (left.evidenceSegment ?? left.segment) === (right.evidenceSegment ?? right.segment) &&
    !left.uncertain &&
    !right.uncertain
  )
}

type Ordered = Pick<Origin, 'id' | 'sequence'>
export function compareOrder(a: Ordered, b: Ordered) {
  return a.sequence - b.sequence || (a.id === b.id ? 0 : a.id < b.id ? -1 : 1)
}

type Reset = Extract<GrowthEvent, { type: 'rebirth' }>
type Change = Exclude<GrowthEvent, Reset>
type Phase = 'close' | 'skip' | 'open' | 'exact'
type Step = { at: number; phase: Phase; fact: Fact }
const rank = { close: 0, skip: 1, open: 2, exact: 3 }

function schedule(h: History, asOf: number, includeDays = true) {
  const steps: Step[] = []
  for (const fact of h.observations) {
    if (fact.time.timestamp <= asOf)
      steps.push({ at: fact.time.timestamp, phase: 'exact', fact })
  }
  for (const fact of h.events) {
    if ('timestamp' in fact.time) {
      if (fact.time.timestamp <= asOf)
        steps.push({ at: fact.time.timestamp, phase: 'exact', fact })
    } else if (includeDays) {
      const start = startOfDay(fact.time)
      if (start > asOf) continue
      const end = nextDay(fact.time)
      if (start === end) steps.push({ at: start, phase: 'skip', fact })
      else {
        steps.push({ at: start, phase: 'open', fact })
        if (end <= asOf) steps.push({ at: end, phase: 'close', fact })
      }
    }
  }
  return steps.sort(
    (a, b) => a.at - b.at || rank[a.phase] - rank[b.phase] || compareOrder(a.fact, b.fact),
  )
}

function marker(f: Fact) {
  if ('level' in f) return f.level === '1' ? 'one' : undefined
  return f.type === 'rebirth' ? 'reset' : undefined
}

// Each alternating run has floor(n/2) pairs. An odd run can leave either end
// unmatched. Leave out the end that makes every pair a reset followed by level 1.
function paired(steps: Step[]) {
  const pairs = new Map<string, Reset>()
  let i = 0
  while (i < steps.length) {
    const first = steps[i]
    let kind = marker(first.fact)
    if (!kind) {
      i++
      continue
    }
    let end = i + 1
    while (end < steps.length && steps[end].at === first.at) {
      const next = marker(steps[end].fact)
      if (!next || next === kind) break
      kind = next
      end++
    }
    if ((end - i) % 2 && 'level' in first.fact) i++
    for (; i + 1 < end; i += 2) {
      const a = steps[i].fact,
        b = steps[i + 1].fact
      const reset = 'level' in a ? b : a
      const one = 'level' in a ? a : b
      if ('type' in reset && reset.type === 'rebirth') pairs.set(one.id, reset)
    }
    i = end
  }
  return pairs
}

export function rebirthPairs(history: History): Map<string, string> {
  const result = new Map<string, string>()
  for (const [one, reset] of paired(schedule(history, Infinity, false)))
    result.set(one, reset.id)
  return result
}

// An open calendar day may take effect before or after any exact observation
// inside it. On closing, all possible last changes must agree before fitting.
class Field {
  private pending = 0
  private conflict = false
  private candidate?: { key: string; value?: string; display?: string }

  get uncertain() {
    return this.pending > 0 || this.conflict
  }
  get value() {
    return this.uncertain ? undefined : this.candidate?.value
  }
  get key() {
    return this.uncertain ? undefined : this.candidate?.key
  }
  get display() {
    return this.uncertain ? undefined : this.candidate?.display
  }

  apply(phase: Phase, key: string, value?: string, display?: string) {
    if (phase === 'close') {
      this.pending--
      if (this.candidate && this.candidate.key !== key) this.conflict = true
      this.candidate = { key, value, display }
      return
    }
    // A fresh change supersedes all completed candidates. Other still open
    // days will add their own candidates when they close, in source time zones.
    this.conflict = phase === 'skip'
    if (phase === 'open') this.pending++
    this.candidate = phase === 'exact' ? { key, value, display } : undefined
  }
}

function canonical(name?: string) {
  return name === '未知次元' ? '湮灭次元' : name
}

class Environment {
  private readonly realm = new Field()
  private readonly talent = new Field()
  private readonly version = new Field()
  private hasRealm = false
  private upgradesOpen = 0
  private upgrade?: string
  private upgradeUnknown = false
  // The last effective source identifies a shared history prefix across resets.
  // Explicit changes to the same text remain distinct from repeated observations.
  private contextId?: string
  private shapeBoundary?: string
  private realmChangeId?: string

  change(event: Change, phase: Phase) {
    // A later realm observation replaces contextId. Keep other changes as
    // independent barriers, including ambiguous or same-name realm resets.
    if (
      phase !== 'close' &&
      (event.type !== 'realm_change' ||
        !event.realmName ||
        // While a date-only event is open, its realm can precede this
        // explicit change. Missing order cannot rule out a same-name reset.
        this.realm.uncertain ||
        canonical(event.realmName) === this.realm.value)
    )
      this.shapeBoundary = event.id
    if (phase !== 'open') this.contextId = event.id
    switch (event.type) {
      case 'realm_change': {
        if (phase !== 'open') this.realmChangeId = event.id
        this.hasRealm = true
        const name = canonical(event.realmName)
        this.realm.apply(phase, JSON.stringify(name ? [name] : [null, event.id]), name)
        break
      }
      case 'talent_change':
        this.talent.apply(
          phase,
          JSON.stringify([event.talentTier, event.expBonusDisplay]),
          event.talentTier,
          event.expBonusDisplay,
        )
        break
      case 'version_change':
        this.version.apply(phase, event.gameVersion, event.gameVersion)
        break
      case 'upgrade':
        if (phase === 'open') this.upgradesOpen++
        else {
          if (phase === 'close') this.upgradesOpen--
          this.upgradeUnknown = phase === 'skip'
          this.upgrade = event.id
        }
    }
  }

  observe(name: string, id: string) {
    const label = canonical(name)
    if (label === this.realm.value) return false
    // The first label confirms the current realm without asserting a switch.
    const split = this.hasRealm
    if (split) this.realmChangeId = id
    this.hasRealm = true
    this.contextId = id
    this.realm.apply('exact', JSON.stringify([label]), label)
    return split
  }

  snapshot() {
    const uncertain =
      this.realm.uncertain ||
      this.talent.uncertain ||
      this.version.uncertain ||
      this.upgradesOpen > 0 ||
      this.upgradeUnknown
    return {
      contextId: this.contextId,
      shapeBoundary: this.shapeBoundary,
      realmChangeId: this.realmChangeId,
      realm: this.realm.value,
      talent: this.talent.value,
      talentDisplay: this.talent.display,
      upgradeId: this.upgradesOpen || this.upgradeUnknown ? undefined : this.upgrade,
      version: this.version.value,
      uncertain,
      environment: uncertain
        ? undefined
        : JSON.stringify([this.realm.key, this.talent.key, this.version.key, this.upgrade]),
    }
  }
}

// Replay only external changes and transaction positions. A price or payout
// cannot cross a change, even when the game later displays the same labels.
// Purchases change the panel, which the ledger checks separately.
export function transactionEnvironment(history: History, asOf: number) {
  const external = new Environment()
  const ids: string[] = []
  const matching = new Set<string>()
  const observations = history.observations.filter((o) => o.observedRealm)
  for (const { fact, phase } of schedule({ ...history, observations }, asOf)) {
    if ('level' in fact) {
      if (!fact.observedRealm) continue
      external.observe(fact.observedRealm, fact.id)
      if (external.snapshot().contextId !== fact.id) continue
    } else if (fact.type === 'upgrade' || fact.type === 'rebirth') {
      if (phase === 'exact') matching.add(fact.id)
      continue
    } else {
      external.change(fact, phase)
      if (phase === 'open') continue
    }
    // Closing a date also excludes transactions recorded during that day.
    ids.push(fact.id)
    matching.clear()
  }
  const environment = external.snapshot().uncertain ? undefined : JSON.stringify(ids)
  if (environment === undefined) matching.clear()
  return { environment, matching }
}

function closeRound(round: Round, at: number, observed?: Observation, reset?: Reset) {
  round.end = at
  if (reset) round.rebirth = reset
  const answer =
    observed?.confirmedFinalLevel === undefined
      ? reset?.confirmedFinalLevel
      : observed.confirmedFinalLevel
  const last = round.points.at(-1)
  if (answer) {
    round.finalLevel = answer
    round.confirmed = true
  } else if (last && last.level !== '1') {
    round.finalLevel = last.level
    round.confirmed = last.at === at
  }
}

/** A short observation can also be the final slow span excluded from curve fitting. */
export function shortGrowth({ delta, elapsed }: Pick<Interval, 'delta' | 'elapsed'>) {
  return delta > 0n && elapsed > 0 && elapsed < 10 * 60_000
}

function interval(from: Point, to: Point, mixed: boolean): Interval {
  const elapsed = to.at - from.at
  const delta = to.power - from.power
  const span: Interval = { from, to, elapsed, delta }
  if (delta < 0n) span.issue = 'decline'
  else if (elapsed === 0) span.issue = 'zero'
  else if (mixed || from.uncertain || to.uncertain || from.segment !== to.segment)
    span.issue = 'environment'
  else {
    // Convert after dividing the raw numerator. The full difference may
    // exceed Number.MAX_VALUE while the per-hour result still fits.
    const scaled = delta * BigInt(HOUR)
    const duration = BigInt(elapsed)
    const rate = Number(scaled / duration) + Number(scaled % duration) / elapsed
    if (Number.isFinite(rate)) span.perHour = rate
    if (shortGrowth(span)) span.issue = 'short'
  }
  return span
}

function comparable({ issue }: Interval) {
  return issue === undefined || issue === 'short'
}

function markSlowdown(spans: Interval[], last?: Point) {
  const current = spans.at(-1)
  const prior = spans.at(-2)
  if (
    !prior ||
    !current ||
    current.to !== last ||
    current.from !== prior.to ||
    !comparable(current) ||
    !comparable(prior) ||
    prior.delta <= 0n
  )
    return
  if (10n * current.delta * BigInt(prior.elapsed) <= 7n * prior.delta * BigInt(current.elapsed))
    current.issue = 'slowdown'
}

/** Occurrence cutoff only. Replay and planning may already have selected another knowledge clock. */
export function timeline(history: History, asOf: number): Timeline {
  checkCutoff(asOf)
  const steps = schedule(history, asOf)
  const pairs = paired(steps)
  const used = new Set(Array.from(pairs.values(), (reset) => reset.id))
  const players = new Set<string>()
  for (const { fact } of steps) if ('level' in fact && fact.playerId) players.add(fact.playerId)
  const result: Timeline = {
    asOf,
    points: [],
    rounds: [],
    intervals: [],
    mistakes: [],
    mixedPlayers: players.size > 1,
  }
  const environment = new Environment()
  let state = environment.snapshot()
  let changed = false
  let segment = 0
  let evidenceSegment = 0
  for (const { fact, phase, at } of steps) {
    if ('type' in fact && fact.type !== 'rebirth') {
      environment.change(fact, phase)
      changed = true
      continue
    }
    if (used.has(fact.id)) continue
    const observation = 'level' in fact ? fact : undefined
    const event = 'type' in fact ? fact : pairs.get(fact.id)
    const level = observation?.level ?? '1'
    const previous = result.latest
    const starts = level === '1'
    const power = cube(level)
    if (observation?.observedRealm) {
      if (environment.observe(observation.observedRealm, observation.id)) changed = true
    }
    if (changed || observation?.observedRealm) state = environment.snapshot()
    if (!result.current || starts) {
      if (result.current) {
        markSlowdown(result.intervals, previous)
        closeRound(result.current, at, observation, event)
      }
      result.current = { number: result.rounds.length + 1, points: [], declined: false }
      if (starts) result.current.start = at
      result.rounds.push(result.current)
    }
    const current = result.current
    const boundary = !previous || starts || changed || power < previous.power
    if (boundary) segment++
    // A first observation label preserves the trend for charts and local fits.
    // Evidence restricted to a known environment starts at that label.
    if (boundary || state.realm !== previous?.realm) evidenceSegment++
    changed = false
    const point: Point = {
      id: fact.id,
      sequence: fact.sequence,
      at,
      level,
      power,
      synthetic: !observation,
      observation,
      event,
      round: current.number,
      segment,
      evidenceSegment,
      ...state,
    }
    if (previous && !starts) {
      const span = interval(previous, point, result.mixedPlayers)
      result.intervals.push(span)
      if (span.issue === 'decline') {
        current.declined = true
        result.mistakes.push(span)
      }
    }
    result.points.push(point)
    current.points.push(point)
    result.latest = point
  }
  markSlowdown(result.intervals, result.latest)
  result.environmentChanged = changed && result.latest !== undefined
  if (changed) state = environment.snapshot()
  result.currentRealm = state.realm
  result.currentTalent = state.talent
  result.currentTalentDisplay = state.talentDisplay
  result.currentUncertain = state.uncertain
  return result
}
