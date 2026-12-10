import { samePanel } from '../domain/attributeBudget'
import {
  panelFields,
  type AttributePanel,
  type Observation,
} from '../domain/history'
import { dateBounds } from '../domain/historyTime'
import { integerCubeRoot } from '../domain/power'
import { bracketedPower } from './multiRound'
import type { PlanningFacts } from './planningFacts'
import type { Growth, SamplePoint } from './schedule'
import { dayMs } from './rates'

const panelKey = (p: AttributePanel) =>
  JSON.stringify(panelFields.map((k) => p[k]))
type Curve = {
  id: string
  start: number
  first: number
  last: number
  points: Observation[]
  refs: Set<string>
  sinceReset: boolean
}
type MeasuredGrowth = Growth & { raw?: bigint }

// Adjacent readings in one continuous environment and panel. Unknown early
// attributes can support bracketed ages only. Later paid transitions can
// support increments over their own measured interval.
export function sameAgeCurves(facts: PlanningFacts) {
  const groups = new Map<string, Curve[]>()
  const { cycles, segments, suggestions } = facts.timeline.grouping
  const declines = new Set(suggestions.map((s) => s.afterId))
  const events = new Map(facts.timeline.known.map((e) => [e.id, e]))
  for (const c of cycles) {
    if (
      c.status !== 'completed' ||
      c.startTime === undefined ||
      c.observations.some((o) => declines.has(o.id))
    )
      continue
    const start = c.startTime,
      birth = c.observations[0],
      atBirth = facts.measured.get(birth.id)
    let previous: AttributePanel | undefined,
      changed = false
    for (const segment of segments.filter((s) => s.cycleId === c.id)) {
      let curve: Curve | undefined
      const laterUpgrade = segment.eventIds.some((id) => {
        const e = events.get(id)
        return (
          e?.type === 'upgrade' &&
          (e.time.precision === 'date'
            ? dateBounds(e.time.date, e.time.timeZone).end > start
            : e.time.timestamp > start)
        )
      })
      for (const row of segment.observations) {
        const p = facts.measured.get(row.id)
        const age = row.time.timestamp - start
        if (
          p &&
          previous &&
          age > 0 &&
          panelFields.some(
            (k) =>
              previous![k] !== undefined &&
              p.panel[k] !== undefined &&
              previous![k] !== p.panel[k],
          ) &&
          p.panelSources.some((ref) => ref.time > start)
        )
          changed = true
        if (p) previous = p.panel
        if (
          !p ||
          segment.uncertain ||
          !segment.state.realmName ||
          p.environment === undefined ||
          p.environment !== facts.environment ||
          !samePanel(p.panel, p.panel)
        ) {
          curve = undefined
          continue
        }
        const key = panelKey(p.panel)
        if (
          !curve ||
          !samePanel(
            facts.measured.get(curve.points.at(-1)!.id)!.panel,
            p.panel,
          )
        ) {
          const sinceReset =
            !laterUpgrade && !changed && atBirth?.environment === p.environment
          const includeBirth =
            sinceReset &&
            age > 0 &&
            p.panelSources.every((ref) => ref.time <= start)
          curve = {
            id: c.id,
            start,
            first: includeBirth ? 0 : age,
            last: age,
            points: includeBirth ? [birth] : [],
            refs: new Set(segment.eventIds),
            sinceReset,
          }
          const group = groups.get(key) ?? []
          group.push(curve)
          groups.set(key, group)
        }
        if (curve.points.at(-1)?.time.timestamp === row.time.timestamp)
          curve.points.pop()
        curve.points.push(row)
        curve.last = age
        p.panelSources.forEach((e) => curve!.refs.add(e.id))
      }
    }
  }
  function power(
    c: Curve,
    age: number,
    ids: Set<string>,
    samples: NonNullable<Growth['samples']>,
  ) {
    const at = c.start + age
    const left = c.points.findLast((p) => p.time.timestamp <= at)!
    const right =
      left.time.timestamp === at
        ? left
        : c.points.find((p) => p.time.timestamp > at)!
    ids.add(left.id)
    ids.add(right.id)
    const point = (o: Observation): SamplePoint => ({
      id: o.id,
      time: o.time.timestamp,
      level: o.level,
    })
    samples.push({
      label: c.id + ' · ' + (left === right ? '同龄实测' : '按理论神力插值'),
      points: left === right ? [point(left)] : [point(left), point(right)],
    })
    return bracketedPower(left, right, at)
  }
  return (
    panel: AttributePanel,
    age: number,
    fromAge?: number,
  ): MeasuredGrowth => {
    const group = (groups.get(panelKey(panel)) ?? []).filter(
      (c) => c.last > 0 && (fromAge !== undefined || c.sinceReset),
    )
    // For a given purchase age fix one cohort over its longest common interval.
    // When modeling a fresh reset, begin at the earliest age covered by two
    // cycles, and never interpolate backwards before that coverage.
    const distinctAt = (at: number) => {
      const byRound = new Map<string, Curve>()
      for (const c of group)
        if (
          c.first <= at &&
          c.last >= at &&
          c.last > (byRound.get(c.id)?.last ?? -1)
        )
          byRound.set(c.id, c)
      return [...byRound.values()].sort((a, b) => b.last - a.last)
    }
    const begin =
      fromAge ??
      [...new Set(group.map((c) => c.first))]
        .sort((a, b) => a - b)
        .find((t) => distinctAt(t).length >= 2)
    const candidates = begin === undefined ? [] : distinctAt(begin)
    const limit = candidates[1]?.last
    if (
      limit === undefined ||
      begin === undefined ||
      age < begin ||
      age > limit
    ) {
      const at = distinctAt(age)
      return {
        basis: '同面板轮龄随访',
        ids: at.map((c) => c.id),
        warning:
          '该轮龄有 ' +
          at.length +
          ' 个独立轮读数。' +
          (limit === undefined
            ? '尚缺两轮覆盖同一成长区间的随访。'
            : '固定轮组从 ' +
              (begin! / dayMs).toFixed(2) +
              ' 天共同覆盖至 ' +
              (limit / dayMs).toFixed(2) +
              ' 天，请补记所需轮龄的等级。'),
      }
    }
    const cohort = candidates.filter((c) => c.last >= limit)
    const ids = new Set<string>()
    const samples: NonNullable<Growth['samples']> = []
    const values = cohort
      .map((c) => {
        for (const id of [c.id, ...c.refs]) ids.add(id)
        return (
          power(c, age, ids, samples) -
          (fromAge === undefined ? 0n : power(c, fromAge, ids, samples))
        )
      })
      .sort((a, b) => (a < b ? -1 : Number(a > b)))
    const raw =
      (values[Math.floor((values.length - 1) / 2)] +
        values[Math.floor(values.length / 2)]) /
      2n
    return {
      level: fromAge === undefined ? integerCubeRoot(raw) : undefined,
      raw,
      samples,
      ids: [...ids],
      basis:
        (fromAge === undefined
          ? '同龄理论神力中位数'
          : '同面板轮龄区间的理论神力增量中位数') +
        ' · ' +
        cohort.length +
        ' 个独立轮，共同覆盖至 ' +
        (limit / dayMs).toFixed(2) +
        ' 天',
      warning: '观察性对照，仍受未记录的停顿与环境因素影响。',
    }
  }
}
