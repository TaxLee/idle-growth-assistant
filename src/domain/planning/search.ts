import type { Timeline } from '../model'
import { DAY } from '../time'
import { legal } from './calendar'
import { program } from './program'
import { simulate, type Program } from './run'
import type { Candidate, Factors, ScheduleInput, SearchResult } from './types'

interface SearchOptions {
  grid?: number[]
  limit?: number
  incumbent?: number[]
  cancelled?: () => boolean
}

function gridStep(horizon: number) {
  return Math.min(DAY, Math.ceil(horizon / 7))
}

function gridFor(model: Program) {
  const slots = new Set<number>()
  const step = gridStep(model.horizon)
  for (const { start, end } of model.spans) {
    const last = end - model.overhead
    for (let t = start; t <= last; t += step) slots.add(t)
    if (last >= start) slots.add(last)
  }
  return [...slots].sort((a, b) => a - b)
}

// A one-reset purchase can fall between two grid points. Search in the same
// level model used by simulate(), after any opening purchase. A finite settlement
// rule may expire later, so the predicate is level, not terminal affordability.
function singleReset(model: Program, first: number) {
  // At the opening instant simulate() can combine the balance with the
  // payout, before a direct partial purchase changes the panel.
  const immediate = simulate(model, [first])
  if (immediate.hitAt !== undefined && immediate.steps[0]?.kind === 'reset') return first
  const opening = simulate(model, [])
  if (opening.issue || !opening.minimum) return
  const minimum = BigInt(opening.minimum)
  const purchased = opening.steps[0]?.kind === 'purchase'
  const start = purchased ? opening.steps[0].at - model.origin : 0
  const level =
    start === 0
      ? model.level
      : model.grow({
          ms: start,
          level: model.level,
          panel: model.panel,
          age: model.age,
          observed: true,
        }).level
  if (level === undefined) return
  const age = model.age === undefined ? undefined : model.age + start
  let lo = start + Number(purchased),
    hi = model.horizon - model.overhead
  while (lo < hi) {
    const mid = lo + Math.floor((hi - lo) / 2)
    const next =
      mid === start
        ? level
        : model.grow({
            ms: mid - start,
            level,
            panel: opening.panel,
            age,
            observed: !purchased,
          }).level
    if (next !== undefined && next < minimum) lo = mid + 1
    else hi = mid
  }
  for (const span of model.spans) {
    const at = Math.max(span.start, lo)
    if (at + model.overhead > span.end) continue
    const candidate = simulate(model, [at])
    if (!candidate.issue && candidate.hitAt !== undefined) return at
    return
  }
}

function rating(model: Program, run: Candidate): bigint | undefined {
  if (run.issue) return
  if (model.mode === 'target') return run.hitAt === undefined ? undefined : -BigInt(run.hitAt)
  return run.score === undefined ? undefined : BigInt(run.score)
}

type Ranked = { score: bigint; run: Candidate }
function compare(a: Ranked, b: Ranked) {
  if (a.score !== b.score) return a.score > b.score ? -1 : 1
  const left = a.run.offsets,
    right = b.run.offsets
  return left.length - right.length || (left[0] ?? 0) - (right[0] ?? 0)
}

// A deterministic, bounded design for large grids. Sample across the entire
// horizon before refining short and uneven paths near high-scoring prefixes.
function* candidates(grid: number[]): Generator<number[]> {
  const n = grid.length
  const last = grid[n - 1]
  const count = Math.min(24, n - 1)
  for (let split = 2; split <= count; split++) {
    const regular = Array.from(
      { length: split },
      (_, i) => grid[Math.round(((i + 1) * (n - 1)) / split)],
    )
    yield regular
    yield [grid[0], ...regular]
  }
  const points = Array.from({ length: Math.min(96, n) }, (_, i) =>
    Math.round((i * (n - 1)) / (Math.min(96, n) - 1)),
  )
  for (const i of points) {
    yield [grid[i]]
    if (i < n - 1) yield [grid[i], last]
  }
  // Exhaust all three-operation terminal partitions on small grids.
  const partitions = Array.from(
    { length: Math.min(22, n) },
    (_, i) => grid[Math.round((i * (n - 1)) / (Math.min(22, n) - 1))],
  )
  for (const b of partitions)
    for (const a of partitions) if (a < b && b < last) yield [a, b, last]
  // Vary the first wait independently of the recurring interval.
  for (let spacing = 1; spacing <= Math.min(n, 24); spacing++) {
    for (let first = 0; first < Math.min(n, 14); first++) {
      const seq: number[] = []
      for (let i = first; i < n - 1; i += spacing) seq.push(grid[i])
      yield [...seq, last]
    }
  }
}

export function search(model: Program, options: SearchOptions = {}): SearchResult {
  const { origin, horizon, spans, overhead, custom } = model
  const limit = options.limit ?? 768
  const grid = options.grid ?? gridFor(model)
  const exact = grid.length < 30 && 2 ** grid.length <= limit
  // Keep every comparison for follow-up, but only send full steps for displayed candidates.
  const summaries: NonNullable<SearchResult['summaries']> = []
  const result: SearchResult = {
    summaries,
    origin,
    deadline: origin + horizon,
    evaluated: 0,
    scored: 0,
    ties: 0,
    exhaustive: exact,
    gridStepMs: options.grid ? undefined : gridStep(horizon),
    warnings: [],
    offsets: [],
    alternatives: [],
  }
  const ranked: Ranked[] = []
  // Keep all requested offsets for frozen sensitivity replays. Count and rank
  // only distinct actions through the actual purchase, ignoring unused suffixes.
  const completed = new Map<string, Ranked>()
  const featured = new Map<string, Candidate>()
  const seen = new Set<string>()
  let truncated = false
  function consider(times: number[], title?: string) {
    if (options.cancelled?.()) {
      result.cancelled = true
      return false
    }
    const key = times.join(',')
    if (seen.has(key) || !legal(times, spans, overhead)) return true
    if (result.evaluated >= limit) {
      truncated = true
      return false
    }
    seen.add(key)
    result.offsets.push(times)
    result.evaluated++
    const name = title ?? '候选日程 ' + result.evaluated
    const run = simulate(model, times, name)
    summaries.push({ score: run.score, hitAt: run.hitAt, issue: run.issue })
    if (!run.issue) result.scored++
    const score = rating(model, run)
    if (score !== undefined) {
      if (run.hitAt !== undefined) {
        const prefix = times
          .slice(0, run.steps.filter((s) => s.kind === 'reset').length)
          .join(',')
        const previous = completed.get(prefix)
        if (!previous) {
          const item = { score, run }
          completed.set(prefix, item)
          ranked.push(item)
        } else if (previous.run.offsets.length > times.length) {
          previous.run = run
        }
        if (prefix !== key && title !== '自定日程') return true
      } else ranked.push({ score, run })
    }
    if (title)
      featured.set(key, title === '自定日程' ? simulate(model, times, name, true) : run)
    return true
  }
  function evaluate() {
    if (custom && !consider(custom, '自定日程')) return
    if (options.incumbent && !consider(options.incumbent, '上一次日程')) return
    if (!consider([], '不转生')) return
    if (!grid.length) return
    const first = grid[0],
      last = grid[grid.length - 1]
    if (!consider([last], '只在末次转生')) return
    if (!consider([first, last], '首个可操作时刻转生，再等到末次')) return
    if (!consider([first], '在首个可操作时刻转生')) return
    if (model.mode === 'target' && options.grid === undefined) {
      const at = singleReset(model, first)
      if (at !== undefined) {
        if (!consider([at], '按单次购齐门槛转生')) return
        result.singleResetAt = origin + at
      }
    }
    if (horizon >= 14 * DAY && options.grid === undefined)
      for (const days of [[14], [7, 14], [3, 8, 14]]) {
        if (
          !consider(
            days.map((d) => d * DAY),
            '按 ' + days.map((d, i) => d - (days[i - 1] ?? 0)).join('+') + ' 天转生',
          )
        )
          return
      }
    if (exact) {
      for (let mask = 0; mask < 2 ** grid.length; mask++) {
        if (!consider(grid.filter((_, index) => (mask & (1 << index)) !== 0))) return
      }
      return
    }
    if (grid.length < 2) return
    const coarse = Math.ceil(limit * 0.72)
    for (const times of candidates(grid)) {
      if (!consider(times)) return
      if (result.evaluated >= coarse) break
    }
    const visited = new Set<string>()
    for (let pass = 0; pass < 3; pass++) {
      const leaders = [...ranked].sort(compare).slice(0, 32)
      for (const { run } of leaders) {
        const slots =
          run.hitAt === undefined
            ? run.offsets
            : run.offsets.filter((t) => origin + t + overhead <= run.hitAt!)
        const id = slots.join(',')
        if (visited.has(id)) continue
        visited.add(id)
        if (!consider(slots)) return
        for (let i = slots.length - 1; i >= 0; i--) {
          const index = grid.indexOf(slots[i])
          if (index < 0) continue
          if (!consider(slots.toSpliced(i, 1))) return
          for (const shift of [-1, 1, -2, 2]) {
            const next = grid[index + shift]
            if (next !== undefined && !consider(slots.with(i, next))) return
          }
          const previous = slots[i - 1] ?? 0
          const middle = grid[Math.round((index + Math.max(0, grid.indexOf(previous))) / 2)]
          if (!consider(slots.toSpliced(i, 0, middle))) return
        }
      }
    }
  }
  evaluate()
  ranked.sort(compare)
  result.best = ranked[0]?.run
  result.ties = ranked.filter((r) => r.score === ranked[0]?.score).length
  const runnerUp = ranked[result.ties]
  if (runnerUp) {
    result.runnerUpGap = String(ranked[0].score - runnerUp.score)
    const id = runnerUp.run.offsets.join(',')
    if (!featured.has(id)) featured.set(id, runnerUp.run)
  }
  result.exhaustive = exact && !truncated && !result.cancelled
  if (!grid.length) result.warnings.push('在所选窗口内无法完成转生，请调整时段或操作耗时。')
  if (result.scored < result.evaluated)
    result.warnings.push('部分日程缺少成长、费用或结算依据。')
  if (!result.best && model.mode === 'target')
    result.warnings.push('已评估日程中没有可确认按时购齐的方案。')
  const key = result.best?.offsets.join(',')
  for (const { run } of ranked) {
    if (featured.size >= 12) break
    const id = run.offsets.join(',')
    if (!featured.has(id) && key !== id) featured.set(id, run)
  }
  result.alternatives = [...featured].flatMap(([id, run]) =>
    id !== key || run.title === '自定日程' ? [run] : [],
  )
  return result
}

export function schedule(line: Timeline, input: ScheduleInput, options: SearchOptions = {}) {
  const result = search(program(line, input), options)
  if (input.balance === undefined) result.warnings.unshift('余额未知，只按新增神力推演。')
  if (input.cost === 'receipt')
    result.warnings.push('只采用已记录的整笔报价，没有后续报价时保留余款。')
  if (input.payout === 'unknown')
    result.warnings.push('结算未知，只能比较现有余额可支付的项目。')
  return result
}

export function replay(
  line: Timeline,
  input: ScheduleInput,
  offsets: number[][],
  factors: Factors = {},
) {
  const model = program(line, input, factors)
  return offsets.map((times) => simulate(model, times))
}
