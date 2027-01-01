import { attributes, type Panel, type Point, type Round, type Timeline } from '../model'
import type { PlanInput } from './types'

export interface Coverage {
  start: number
  end: number
  points: Point[]
  evidence?: string[]
  round: number
}
export type Reading = { raw: bigint; evidence: string[] }
export function median(values: number[]) {
  if (!values.length) throw Error('缺少可比轮次。')
  values.sort((a, b) => a - b)
  const i = values.length >> 1
  return values.length % 2 ? values[i] : Math.round((values[i - 1] + values[i]) / 2)
}

export function panelKey(panel?: Panel) {
  if (!panel || !attributes.every((k) => panel[k]?.length)) return
  return attributes
    .map((key) => panel[key]?.replace(/\.0+$/, '').replace(/(\.\d)0$/, '$1'))
    .join('|')
}

export function knownEnvironment(point: Point) {
  return !!(point.realm || point.talent || point.version || point.upgradeId)
}

// Same realm, talent and game version. Upgrades are checked separately by the
// schedule's full panel. General multi-round samples must also match upgrades.
export function comparable(p: Point, q: Point) {
  return Boolean(
    !p.uncertain &&
    !q.uncertain &&
    p.realm &&
    p.realm === q.realm &&
    p.talent === q.talent &&
    p.talentDisplay === q.talentDisplay &&
    p.version === q.version,
  )
}

function closed(round: Round): round is Round & { start: number; end: number } {
  return (
    round.start !== undefined &&
    round.end !== undefined &&
    round.end > round.start &&
    !round.declined
  )
}

export function historicalRounds(line: Timeline): Coverage[] {
  const latest = line.latest
  if (
    !latest ||
    latest.uncertain ||
    line.environmentChanged ||
    line.mixedPlayers ||
    !knownEnvironment(latest)
  )
    return []
  return line.rounds
    .filter(closed)
    .flatMap(({ number, start, end, points }) =>
      points.every(
        (p) =>
          p.segment === points[0].segment &&
          p.environment === latest.environment &&
          !p.uncertain,
      )
        ? [{ round: number, start, end, points }]
        : [],
    )
}

// Last recorded point wins at an exact duplicate instant. Never use a later
// reset as an observed final level, and never divide by a zero-length gap.
export function interpolate(group: Coverage, age: number): Reading | undefined {
  const at = group.start + age,
    points = group.points
  let lo = 0,
    hi = points.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (points[mid].at <= at) lo = mid + 1
    else hi = mid
  }
  const left = points[lo - 1],
    right = points[lo]
  if (!left) return
  if (left.at === at) return { raw: left.power, evidence: [left.id] }
  if (!right || right.power < left.power) return
  const increment =
    ((right.power - left.power) * BigInt(at - left.at)) / BigInt(right.at - left.at)
  return { raw: left.power + increment, evidence: [left.id, right.id] }
}

export function atAge(groups: Coverage[], to: number, from = 0): Reading | undefined {
  const raw: bigint[] = [],
    evidence = new Set<string>()
  const seen = new Set<number>()
  for (const group of groups) {
    if (seen.has(group.round)) continue
    const last = interpolate(group, to)
    if (!last) continue
    const first = from ? interpolate(group, from) : undefined
    if (from && !first) continue
    raw.push(last.raw - (first?.raw ?? 0n))
    for (const id of [...last.evidence, ...(first?.evidence ?? []), ...(group.evidence ?? [])])
      evidence.add(id)
    seen.add(group.round)
  }
  if (raw.length < 2) return
  raw.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  const mid = raw.length >> 1
  return {
    raw: raw.length % 2 ? raw[mid] : (raw[mid] + raw[mid - 1]) / 2n,
    evidence: [...evidence],
  }
}

// Pick the longest age with two independent readings, once per comparison.
// Never change the median's population when the requested duration changes.
export function fixedCoverage(groups: Coverage[], from = 0) {
  const covering = groups.filter(
    (s) => s.points[0].at <= s.start + from && s.points.at(-1)!.at >= s.start + from,
  )
  const ends = new Map<number, number>()
  for (const s of covering) {
    const end = s.points.at(-1)!.at - s.start
    ends.set(s.round, Math.max(ends.get(s.round) ?? 0, end))
  }
  const limit = [...ends.values()].sort((a, b) => b - a)[1] ?? 0
  return {
    limit,
    samples: limit > from ? covering.filter((s) => s.points.at(-1)!.at - s.start >= limit) : [],
  }
}

export function historyCurves(
  line: Timeline,
  panels?: PlanInput['panels'],
  opening?: PlanInput['opening'],
) {
  const groups = new Map<string, Coverage[]>()
  const latest = line.latest
  if (latest && !line.environmentChanged && !line.mixedPlayers)
    for (const r of line.rounds) {
      if (!closed(r)) continue
      let current: Coverage | undefined
      let prior: string | undefined
      let value: Panel | undefined
      let segment: number | undefined
      const initial = opening?.[r.points[0].id]
      for (const p of r.points) {
        if (segment !== p.segment) value = undefined
        value =
          (p === r.points[0] ? initial?.panel : undefined) ??
          panels?.[p.id] ??
          (panels ? undefined : (p.observation?.observedPanel ?? value))
        const key = comparable(p, latest) ? panelKey(value) : undefined
        // An upgrade immediately following the opening reset starts growth
        // at the same instant. Later purchases always start a fresh segment.
        const openingChange =
          p === r.points[1] &&
          p.upgradeId !== undefined &&
          p.upgradeId !== r.points[0].upgradeId &&
          initial?.ids.includes(p.upgradeId)
        if (!key || key !== prior || (segment !== p.segment && !openingChange))
          current = undefined
        prior = key
        segment = p.segment
        if (!key) continue
        if (!current) {
          current = {
            round: r.number,
            start: r.start,
            end: r.end,
            points: [],
            evidence:
              p === r.points[0] && initial
                ? initial.ids
                : p.upgradeId
                  ? [p.id, p.upgradeId]
                  : [p.id],
          }
          const bucket = groups.get(key) ?? []
          bucket.push(current)
          groups.set(key, bucket)
        }
        current.points.push(p)
      }
    }
  // Freeze membership through the second-longest observed age: no switches of
  // cohort midway through a comparison, even if only one long round remains.
  type Support = {
    limit: number
    samples: Coverage[]
    readings: Map<number, Reading | undefined>
  }
  const cohorts = new Map<string, Support>()
  const empty: Support = { limit: 0, samples: [], readings: new Map() }
  function support(panel: Panel, from = 0): Support {
    const key = panelKey(panel)
    const all = key ? groups.get(key) : undefined
    if (!all || all.length < 2) return empty
    const id = key + '/' + from
    const prior = cohorts.get(id)
    if (prior) return prior
    const cohort: Support = { ...fixedCoverage(all, from), readings: new Map() }
    cohorts.set(id, cohort)
    return cohort
  }
  return {
    support,
    at(panel: Panel, to: number, from = 0) {
      const s = support(panel, from)
      if (!s.limit || to < from || to > s.limit) return
      if (s.readings.has(to)) return s.readings.get(to)
      const reading = atAge(s.samples, to, from)
      // Repeated intervals are common in long schedules. Bound the memoized
      // evidence to avoid duplicating every support id for every unique age.
      if (s.readings.size >= 32) s.readings.clear()
      s.readings.set(to, reading)
      return reading
    },
  }
}
