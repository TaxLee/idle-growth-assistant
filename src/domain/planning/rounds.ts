import { flatCurve, measuredCurve, powerAfter, type Curve } from '../abc'
import { estimate, type Estimate } from '../forecast'
import { currentPanelWindow } from '../forecastFits'
import { growthProjection, type GrowthProjection } from '../roundTrend'
import type { Timeline } from '../model'
import { cube, integerCubeRoot, parsePower, parseLevel } from '../power'
import { DAY, HOUR } from '../time'
import {
  atAge,
  fixedCoverage,
  historicalRounds,
  knownEnvironment,
  median,
  type Coverage,
} from './history'
import type { RoundInput, RoundResult, RoundRow } from './types'

function millis(hours: number, zero = false) {
  const ms = Math.round(hours * HOUR)
  if (!Number.isSafeInteger(ms) || hours < 0 || (!ms && !zero))
    throw Error('请检查时长，成长时长须大于零。')
  return ms
}

export function requireLatest(line: Timeline) {
  if (line.mixedPlayers) throw Error('请先核对不同玩家 ID 的记录。')
  if (!line.latest) throw Error('请先记录当前等级。')
  if (line.environmentChanged || line.latest.uncertain)
    throw Error('请在环境变更后补记本轮等级。')
  return line.latest
}

function cadence(
  line: Timeline,
  input: RoundInput,
  projection: GrowthProjection,
  samples: Coverage[],
) {
  const point = requireLatest(line)
  if (input.schedule === 'fixed')
    return {
      first: millis(input.firstHours ?? 12, true),
      repeat: millis(input.roundHours ?? 24),
      pause: millis(input.overheadHours ?? 0, true),
      basis: '自填日程',
    }
  const start = line.current?.declined ? undefined : line.current?.start
  const durations = samples.map((s) => s.end - s.start)
  const age = start === undefined ? undefined : point.at - start
  const remaining =
    age === undefined ? [] : durations.filter((d) => d > age).map((d) => d - age)
  const repeat = durations.length >= 2 ? median(durations) : DAY
  if (input.schedule === 'auto' && input.target) {
    const goal = parseLevel(input.target)
    const hit = projection.predict({ kind: 'level', level: String(goal) })
    if (hit.at !== undefined)
      return {
        first: hit.at - point.at,
        repeat,
        pause: 0,
        basis: '按目标等级首转',
        goal: hit.reached ? point.level : hit.level,
        evidence: hit.ids,
      }
    throw Error(hit.reason ?? '缺少到达目标等级的时间，请补记实测。')
  }
  if (remaining.length >= 2)
    return { first: median(remaining), repeat, pause: 0, basis: '参考历史轮长' }
  if (input.schedule === 'historical') {
    if (line.current?.declined) throw Error('本轮等级曾下降，请核对转生起点后再参考历史轮长。')
    if (!knownEnvironment(point)) throw Error('尚无已记录的环境，请补充秘境或异能。')
    if (age === undefined) throw Error('缺少本轮转生起点，无法按历史轮长安排首转。')
    throw Error(
      '比本轮已用时间更长的完整记录有 ' +
        remaining.length +
        ' 轮，至少需要 2 轮。可选「自填日程」。',
    )
  }
  return { first: 12 * HOUR, repeat, pause: 0, basis: '按首轮等待 12 小时试算' }
}

// Keep a measured ratio as two integers. Reusing the display rate (AA/day)
// can move the cube-root boundary by a level even over a single day.
function carriedCurve(line: Timeline, fit: Estimate): Curve | undefined {
  const base = estimate(line, { mode: 'AUTO_BASELINE' })
  const source = base.eta ?? fit.eta ?? fit.fixed
  if (!source) return
  const current = line.current
  if (base.model === 'segment_average_v1' && current) {
    const first = current.points.find((p) => p.id === base.ids[0]),
      last = line.latest
    if (first && last && last.at > first.at && last.power > first.power)
      return measuredCurve(1n, last.power - first.power, last.at - first.at, base.ids)
  }
  const piece = source.pieces[0]
  return {
    start: '1',
    rate: piece.rate,
    pieces: [{ rate: piece.rate, num: piece.num, den: piece.den }],
    ids: source.ids,
  }
}

function manualCurve(rate: RoundInput['manualRateAaPerDay']) {
  if (
    rate === undefined ||
    (typeof rate === 'string'
      ? !/^\d+(?:\.\d+)?$/.test(rate)
      : !Number.isFinite(rate) || rate < 0)
  )
    throw Error('后续各轮假设速率须为非负数。')
  if (rate === 0 || (typeof rate === 'string' && !/[1-9]/.test(rate))) return
  return flatCurve(1n, rate)
}

export function rounds(line: Timeline, input: RoundInput): RoundResult {
  const point = requireLatest(line)
  const projection = growthProjection(line, input.current)
  const fit = projection.base
  if (fit.invalid) throw Error(fit.reason)
  const samples = historicalRounds(line)
  const plan = cadence(line, input, projection, samples)
  const coverage = fixedCoverage(samples)
  let historyUsed = false
  const requested = millis(input.hours)
  const span =
    input.schedule === 'auto' && input.extend
      ? Math.max(requested, plan.first + plan.repeat)
      : requested
  const horizon = point.at + span
  if (!Number.isSafeInteger(horizon) || horizon >= Date.UTC(10000, 0, 1))
    throw Error('推演终点超出可显示日期范围。')
  const resets =
    span < plan.first ? 0 : 1 + Math.floor((span - plan.first) / (plan.repeat + plan.pause))
  if (resets > 100) throw Error('最多推演 100 次转生，请缩短总时长或延长每轮时长。')
  // The later-round baseline and its fallback must both respect the last
  // panel change, even when the current round uses a manual scenario.
  const { available } = currentPanelWindow(line)
  const ordinary = input.current ? estimate(available) : fit
  const reference = carriedCurve(available, ordinary)
  const fixed = input.growth === 'manual' ? manualCurve(input.manualRateAaPerDay) : undefined
  const rows: RoundRow[] = []
  const warnings = new Set<string>()
  if (line.current?.declined)
    warnings.add('本轮等级曾下降，未按当前轮龄安排首转。请核对转生起点。')
  function append(round: number, at: number, activeMs: number, phase: RoundRow['phase']) {
    const row: RoundRow = { round, at, activeMs, phase, basis: '', evidence: [] }
    rows.push(row)
    function assign(level: string, basis: string, evidence: string[] = []) {
      row.level = level
      row.power = cube(level)
      row.basis = basis
      row.evidence = evidence
    }
    if (phase === 'pause' || phase === 'reset')
      return assign('1', phase === 'reset' ? '转生时刻' : '操作停顿')
    if (!round) {
      if (!activeMs) return assign(point.level, '最后实测', [point.id])
      if (plan.goal && phase === 'before-reset')
        return assign(plan.goal, '本轮到达目标', plan.evidence)
      const projected = projection.at(at)
      if (projected.level) return assign(projected.level, '本轮预计等级', projected.ids)
      if (point.level !== '1' || (input.growth !== 'auto' && input.growth !== 'historical')) {
        row.basis = projected.reason ?? '缺少本轮增长记录。'
        warnings.add(row.basis)
        return
      }
    }
    if (input.growth === 'historical' || input.growth === 'auto') {
      const coveredMs = Math.min(activeMs, coverage.limit)
      const covered = coveredMs ? atAge(coverage.samples, coveredMs) : undefined
      if (covered) {
        historyUsed = true
        if (activeMs === coveredMs)
          return assign(String(integerCubeRoot(covered.raw)), '历史同轮龄', covered.evidence)
        if (input.growth === 'auto' && reference) {
          // Continue from raw power, before display rounding. A new round's
          // initial 1 is already present in the observed median.
          const extra = powerAfter(reference, activeMs - coveredMs) - BigInt(reference.start)
          return assign(
            String(integerCubeRoot(covered.raw + extra)),
            '历史同轮龄，超出部分沿用本轮参考速率',
            [...new Set([...covered.evidence, ...reference.ids])],
          )
        }
      }
      if (input.growth === 'historical') {
        row.basis = '缺少两轮覆盖该轮龄的同环境实测。'
        warnings.add(row.basis)
        return
      }
    }
    if (input.growth === 'manual') {
      const raw = fixed ? powerAfter(fixed, activeMs) : 1n
      return assign(String(integerCubeRoot(raw)), '自填后续增速')
    }
    if (reference) {
      const level = integerCubeRoot(powerAfter(reference, activeMs))
      return assign(
        String(level),
        ordinary.initial ? '沿用本轮初估增速' : '沿用本轮参考速率',
        reference.ids,
      )
    }
    row.basis = '缺少可沿用的增长速度，请补记或自填。'
    warnings.add(row.basis)
  }
  let cursor = point.at
  for (let round = 0; round <= resets; round++) {
    const pause = round ? plan.pause : 0
    const activeMs = Math.min(
      round ? plan.repeat : plan.first,
      Math.max(0, horizon - cursor - pause),
    )
    const stop = round === resets
    const phase = !stop
      ? 'before-reset'
      : cursor === horizon
        ? 'reset'
        : activeMs
          ? 'horizon'
          : 'pause'
    cursor = stop ? horizon : cursor + pause + activeMs
    append(round, cursor, activeMs, phase)
  }
  const result: RoundResult = {
    rows,
    resets,
    horizon,
    warnings: [...warnings],
    basis: plan.basis,
    carriedRate: reference?.rate,
    history: historyUsed
      ? {
          limitMs: coverage.limit,
          rounds: coverage.samples.map((s) => s.round),
        }
      : undefined,
  }
  const budget = input.budgetRaw === undefined ? undefined : parsePower(input.budgetRaw)
  let total = 0n
  if (budget === 0n) result.fundedAt = point.at
  for (const row of rows) {
    if (row.phase === 'reset' || row.phase === 'pause') continue
    if (row.power === undefined) return result
    total += row.power
    if (budget !== undefined && total >= budget) result.fundedAt ??= row.at
  }
  result.total = total
  if (budget !== undefined && total < budget) result.shortfall = budget - total
  result.retained = projection.at(horizon).power
  if (result.retained !== undefined) result.difference = total - result.retained
  return result
}
