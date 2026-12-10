import { dayMs } from './rates'
import {
  equalGoals,
  floorStat,
  legalReset,
  simulateSchedule,
  type ScheduleModel,
  type Simulation,
} from './schedule'

export interface SearchOptions {
  grid?: readonly number[]
  maxPlans?: number
  incumbent?: readonly number[]
  onCandidate?: (plan: Simulation) => void
  custom?: readonly number[]
}
export interface SearchResult {
  evaluated: number
  feasible: number
  unsupported: number
  illegal: number
  ties: number
  grid: number[]
  step: number
  refinement: number
  limit: number
  exhaustive: boolean
  cancelled: boolean
  stop: 'running' | 'exhaustive' | 'candidates' | 'budget' | 'cancelled'
  best?: Simulation
  runnerUp?: Simulation
  tied: Simulation[]
  comparisons: { label: string; plan: Simulation }[]
}
export function defaultGrid(m: ScheduleModel) {
  const step =
    m.horizon < 7 * dayMs
      ? Math.max(1, Math.round(m.horizon / 7))
      : Math.ceil(m.horizon / (14 * dayMs)) * dayMs
  const grid = new Set<number>()
  for (let t = 0; t <= m.horizon; t += step) if (legalReset(m, t)) grid.add(t)
  for (const w of m.windows)
    if (w.start <= w.end - m.overhead) {
      grid.add(w.start)
      grid.add(w.end - m.overhead)
    }
  return { grid: [...grid].sort((a, b) => a - b), step }
}
function score(m: ScheduleModel, p: Simulation) {
  if (p.status !== 'complete') return
  if (m.objective.kind === 'deadline') return floorStat(p.panel)
  if (p.reachedAt !== undefined) return -BigInt(p.reachedAt - m.anchor)
}
function* subsets(
  grid: number[],
  prefix: number[] = [],
  from = 0,
): Generator<number[]> {
  yield prefix
  for (let i = from; i < grid.length; i++)
    yield* subsets(grid, [...prefix, grid[i]], i + 1)
}

// All candidates replay the same complete contract. No dominance assumptions.
// The generator yields after each replay so a caller can stop with its incumbent.
export function* searchSchedules(
  m: ScheduleModel,
  options: SearchOptions = {},
  cancelled = () => false,
): Generator<SearchResult, SearchResult> {
  const auto = defaultGrid(m)
  const grid = options.grid
    ? [...new Set(options.grid)]
        .filter((t) => legalReset(m, t))
        .sort((a, b) => a - b)
    : auto.grid
  const limit = options.maxPlans ?? 768
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 65536)
    throw Error('搜索预算须为 1 至 65536 个日程。')
  const fine = Math.max(1, Math.round(auto.step / 4))
  const small = grid.length <= 16 && 2 ** grid.length <= limit
  const out: SearchResult = {
    grid,
    step: options.grid ? 0 : auto.step,
    refinement: small ? 0 : fine,
    limit,
    evaluated: 0,
    feasible: 0,
    unsupported: 0,
    illegal: 0,
    ties: 0,
    exhaustive: false,
    cancelled: false,
    stop: 'running',
    tied: [],
    comparisons: [],
  }
  const seen = new Set<string>()
  let bestScore: bigint | undefined, secondScore: bigint | undefined
  const last = grid.at(-1)
  function evaluate(offsets: readonly number[], label?: string) {
    const key = offsets.join(',')
    if (seen.has(key)) {
      if (label && !out.comparisons.some((c) => c.label === label))
        out.comparisons.push({
          label,
          plan: simulateSchedule(m, offsets, 'firstHit'),
        })
      return false
    }
    seen.add(key)
    const p = simulateSchedule(m, offsets, 'firstHit')
    options.onCandidate?.(p)
    out.evaluated++
    if (p.status === 'complete') out.feasible++
    else if (p.status === 'unsupported') out.unsupported++
    else out.illegal++
    if (label)
      out.comparisons.push({
        label,
        plan:
          label === '自定日程' && p.reachedAt !== undefined
            ? simulateSchedule(m, offsets)
            : p,
      })
    const value = score(m, p)
    if (value === undefined) return true
    if (bestScore === undefined || value > bestScore) {
      secondScore = bestScore
      out.runnerUp = out.best
      out.best = p
      bestScore = value
      out.ties = 1
      out.tied = []
    } else if (value === bestScore) {
      out.ties++
      if (out.tied.length < 3) out.tied.push(p)
    } else if (secondScore === undefined || value > secondScore) {
      secondScore = value
      out.runnerUp = p
    }
    return true
  }
  function closest(t: number) {
    return grid.reduce(
      (best, v) => (Math.abs(v - t) < Math.abs(best - t) ? v : best),
      grid[0],
    )
  }
  function snapped(times: number[]) {
    return [...new Set(times.map(closest))].sort((a, b) => a - b)
  }
  function* candidates(): Generator<[readonly number[], string?]> {
    if (options.incumbent) yield [options.incumbent, '上轮网格的可行方案']
    if (options.custom) yield [options.custom, '自定日程']
    if (last !== undefined) {
      yield [[last], '等到最后可操作时刻']
      yield [snapped([0, last]), '首个可操作时刻转生，再等到末次']
      yield [[grid[0]], '只在首个可操作时刻转生']
      yield [snapped([last / 2, last]), '两段等长']
      yield [snapped([(last * 3) / 14, (last * 8) / 14, last]), '三段不等长']
    }
    yield [[], '全程保留本轮']
    if (small) {
      for (const p of subsets(grid)) yield [p]
      return
    }
    if (last === undefined) return
    // Regular schedules and every single reset (including residual rounds).
    for (const days of [1, 3, 5, 7, 14, 30]) {
      const times: number[] = []
      for (let t = days * dayMs; t < last; t += days * dayMs) times.push(t)
      // On the ordinary grid include actual legal day multiples, even between coarse ticks.
      const actual = (t: number) =>
        !options.grid && legalReset(m, t) ? t : closest(t)
      yield [[...new Set([...times.map(actual), last])].sort((a, b) => a - b)]
    }
    // Spread coarse samples across the entire absolute-time range, even with
    // hundreds of daily windows. Reserve budget for uneven and refined plans.
    const width = Math.min(16, grid.length)
    const coarse = Array.from(
      { length: width },
      (_, i) =>
        grid[Math.round((i * (grid.length - 1)) / Math.max(1, width - 1))],
    )
    for (const t of coarse) {
      yield [[t]]
      yield [snapped([t, last])]
    }
    for (let i = 0; i < coarse.length; i++)
      for (let j = i + 1; j < coarse.length; j++) {
        if (out.evaluated >= limit * 0.45) break
        yield [[coarse[i], coarse[j]]]
        yield [[...new Set([coarse[i], coarse[j], last])]]
      }
    // Cover short unequal schedules systematically. For a deadline compare
    // reinvestment followed by a terminal settlement. For a target try early
    // purchase instants first, including paths ending well before the horizon.
    for (
      let end = 2;
      end < coarse.length && out.evaluated < limit * 0.66;
      end++
    ) {
      for (let j = 1; j < end; j++)
        for (let i = 0; i < j; i++) {
          const times = [coarse[i], coarse[j], coarse[end]]
          if (m.objective.kind === 'deadline' && coarse[end] !== last)
            times.push(last)
          yield [times]
        }
    }
    let seed = 94731
    for (let i = 0; i < limit && out.evaluated < limit * 0.76; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      yield [coarse.filter((_, j) => Boolean(seed & (1 << (j + 8))))]
    }
    // Refine the executed prefix, including the purchase that reached the
    // goal. Trailing scheduled actions beyond that purchase have no effect.
    // Never remove an incumbent from the ranked results.
    for (let pass = 0; pass < 2; pass++) {
      const leaders = [out.best, ...out.tied, out.runnerUp].filter(
        (p): p is Simulation => !!p && p.offsets.length > 0,
      )
      for (const p of leaders) {
        const executed =
          p.reachedAt === undefined
            ? p.offsets
            : p.offsets.filter((t) => m.anchor + t + m.overhead <= p.reachedAt!)
        for (let i = executed.length - 1; i >= 0; i--) {
          for (const delta of [-4, -3, -2, -1, 1, 2, 3, 4]) {
            const proposed = executed[i] + delta * fine
            const t = options.grid ? closest(proposed) : proposed
            if (
              !legalReset(m, t) ||
              t <= (executed[i - 1] ?? -1) ||
              t >= (executed[i + 1] ?? Infinity)
            )
              continue
            yield [executed.with(i, t)]
          }
          yield [executed.filter((_, j) => j !== i)]
        }
        for (const t of coarse)
          if (!executed.includes(t))
            yield [[...executed, t].sort((a, b) => a - b)]
      }
    }
  }
  let finished = true
  for (const [offsets, label] of candidates()) {
    const stop = cancelled()
    if (stop || (out.evaluated >= limit && !seen.has(offsets.join(',')))) {
      out.cancelled = stop
      finished = false
      break
    }
    if (evaluate(offsets, label)) yield out
  }
  out.exhaustive = small && finished
  out.stop = out.cancelled
    ? 'cancelled'
    : !finished
      ? 'budget'
      : out.exhaustive
        ? 'exhaustive'
        : 'candidates'
  // Supply an actionable last-settlement gate for each incomplete comparison.
  const baseline = out.comparisons.find(
    (c) => c.label === '等到最后可操作时刻',
  )?.plan
  if (m.objective.kind === 'deadline' && baseline?.status === 'complete') {
    const goals = equalGoals(floorStat(baseline.panel))
    for (const { plan } of out.comparisons)
      if (
        plan.status === 'unsupported' &&
        floorStat(plan.panel) < floorStat(baseline.panel)
      ) {
        plan.threshold = m.threshold(plan.panel, plan.balance, goals)
        plan.threshold.label = '追平只在末次转生的期末最低项'
      }
  }
  return out
}
