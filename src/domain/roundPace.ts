import { abc, growthFloor, type Curve } from './abc'
import type { Estimate } from './forecast'
import { adjacent, intervals } from './forecastFits'
import { attributes, type Attribute, type Point, type Round, type Timeline } from './model'
import { differentPanel, sameEvidenceSegment } from './timeline'

/** Same-age level observations remain informative even when the two environments differ. */
export function roundConditions(line: Timeline, previous: Point) {
  const current = line.latest
  if (!current || !previous) return []
  const notes: string[] = []
  for (const [name, point] of [
    ['本轮', current],
    ['上轮', previous],
  ] as const) {
    const first = line.rounds[point.round - 1].points[0]
    if (point.uncertain) notes.push(name + '环境时刻待核对')
    if (point.upgradeId && point.upgradeId !== first.upgradeId) notes.push(name + '有强化记录')
    if (point.realm && point.realm !== first.realm) notes.push(name + '有秘境更新')
  }
  if (current.realm && previous.realm && current.realm !== previous.realm)
    notes.push('两轮秘境不同')
  if (
    current.talent &&
    previous.talent &&
    (current.talent !== previous.talent || current.talentDisplay !== previous.talentDisplay)
  )
    notes.push('两轮异能记录不同')
  if (current.upgradeId !== previous.upgradeId && !notes.some((note) => note.includes('强化')))
    notes.push('两轮强化记录不同')
  if (differentPanel(current, previous)) notes.push('两轮属性面板不同')
  return notes
}

type Rate = Pick<Curve, 'rate' | 'ids'>
interface Window {
  start: number
  end: number
  rate: number
}
type Comparison = { reason: string } | { current: Window; previous: Window; percent: number }

// Refit the previous round with the same fixed-time method. A fresh AUTO selection
// could instead choose a different family or borrow evidence from another round.
function priorRate(points: Point[], model: string): Rate | undefined {
  if (model === 'personal_abc_v1') return abc(points)
  if (model === 'last_positive_power_v1') return growthFloor(points)
  if (model === 'latest_interval_v1' || model === 'short_interval_median_v1') {
    const fit = adjacent(intervals(points, 3), true)
    if (fit?.model === model) return { rate: fit.rate, ids: fit.points.map((p) => p.id) }
  }
}

// A missing cell between two measurements is not evidence that the attribute
// stayed constant. Retain one witness per cell across both sampled windows.
type Panels = Partial<Record<Attribute, Point>>
function addPanel(known: Panels, point: Point) {
  const row = point.observation
  if (!row?.observedPanel && !row?.calculator) return true
  for (const key of attributes) {
    if (!row.calculator && row.observedPanel?.[key] === undefined) continue
    const previous = known[key]
    if (!previous) known[key] = point
    else if (differentPanel(previous, point)) return false
  }
  return true
}

function windowFor(round: Round, fit: Rate, known: Panels): Window | undefined {
  if (fit.ids.length < 2 || !Number.isFinite(fit.rate) || fit.rate <= 0) return
  const endIndex = round.points.findLastIndex((p) => p.id === fit.ids.at(-1))
  const end = round.points[endIndex]
  const latest = round.points.at(-1)
  if (!end || !latest || !sameEvidenceSegment(end, latest)) return
  // A positive-growth floor can end before a final run of same-level readings.
  // Those readings can rule out the comparison without extending the rate window.
  for (let i = round.points.length - 1; i >= 0; i--) {
    const p = round.points[i]
    if (!sameEvidenceSegment(p, end) || !addPanel(known, p)) return
    if (p.id === fit.ids[0]) {
      if (p.at < end.at) return { start: p.at, end: end.at, rate: fit.rate }
      return
    }
  }
}

/** Compare theoretical power per day, independently of the same-age level ratio. */
export function roundPace(line: Timeline, fit: Estimate): Comparison | undefined {
  const prior = line.rounds.at(-2)
  const last = line.latest
  const current = line.current
  const previous = prior?.points.at(-1)
  if (!prior || !last || !current || !previous) return
  if (line.mixedPlayers) return { reason: '本档有不同的玩家 ID' }
  if (prior.declined || current.declined) return { reason: '有等级下降待核对' }
  if (line.environmentChanged || last.uncertain || previous.uncertain)
    return { reason: '游戏环境变化或变更时刻待核对' }
  if (!last.realm || !last.talent || !previous.realm || !previous.talent)
    return { reason: '缺少已确认的秘境或异能' }
  if (
    !last.environment ||
    last.environment !== previous.environment ||
    last.contextId !== previous.contextId ||
    differentPanel(last, previous)
  )
    return { reason: '两轮的游戏环境或属性不同' }
  const unavailable = { reason: '两轮缺少可按相同条件估算的实测' }
  if (!fit.fixed || !fit.fixedModel) return unavailable
  const known: Panels = {}
  const a = windowFor(current, fit.fixed, known)
  if (!a) return unavailable
  const segment = prior.points.filter((p) => sameEvidenceSegment(p, previous))
  const baseline = priorRate(segment, fit.fixedModel)
  const b = baseline && windowFor(prior, baseline, known)
  if (!b) return unavailable
  const percent = (a.rate / b.rate - 1) * 100
  return Number.isFinite(percent) ? { current: a, previous: b, percent } : unavailable
}
