import { arrival, weights } from './validation/models'
import { models } from './validation/types'
import { DAY } from './time'
import { requireField, sameDecoded } from './legacyFields'
import { fittedPiece, flatCurve, measuredCurve, type Curve, type Piece } from './abc'
import type { LegacyCurve, LegacyRun } from './legacyRuns'

// Keep exact raw-power intervals alongside display rates. A rounded floor in
// an ABC segment must never replace the original gain/time fraction.
export function legacyCurve(value: LegacyCurve | null, start: bigint): Curve | undefined {
  if (!value || value.slopeAaPerDaySquared) return
  const exact = value.intervalRate ?? value.personalRound?.floor
  const minimum = exact && measuredCurve(start, BigInt(exact.gainRaw), exact.elapsedMs)
  if (value.intervalRate) return minimum
  const abc = value.personalRound
  if (!abc) return flatCurve(start, value.rateAaPerDay)
  const segment = (rate: number) => fittedPiece(rate, minimum?.pieces[0])
  const pieces: Piece[] = []
  for (const { endLevel, rateAaPerDay } of abc.bands) {
    const limit = BigInt(endLevel) ** 3n
    if (limit > start) pieces.push({ ...segment(rateAaPerDay), end: String(limit) })
  }
  const extension = abc.tailRate ? segment(abc.tailRate) : minimum?.pieces[0]
  if (extension) pieces.push(extension)
  if (pieces.length)
    return { start: String(start), pieces, rate: pieces[0].rate, ids: [...abc.sampleIds] }
}

function near(left: number, right: number) {
  // Platforms can differ in the final bit of a logarithm.
  return (
    Number.isFinite(left) &&
    Number.isFinite(right) &&
    Math.abs(left - right) <= Number.EPSILON * 32 * Math.max(Math.abs(left), Math.abs(right))
  )
}

function calibration(run: LegacyRun) {
  const { samples, factor } = run.calibration
  const { M0, M1, M2, adjusted } = run.curves
  requireField(new Set(samples.map((x) => x.cycle)).size === samples.length, '校准轮次重复')
  if (factor !== null) {
    const ratios = samples.map((sample) => sample.ratio).sort((a, b) => a - b)
    const n = ratios.length
    const median = (ratios[Math.floor(n / 2)] + ratios[Math.floor((n - 1) / 2)]) / 2
    requireField(n >= 3 && near(Math.max(1, median), factor), '首段倍率与样本不符')
  }
  requireField(adjusted === (factor !== null), '校准状态与倍率不符')
  if (factor === 1) {
    // v14 kept the exact last interval when the median was clamped to one.
    requireField(M0 && sameDecoded(M2, M0), '校准区间不符')
  } else if (adjusted)
    requireField(
      factor !== null &&
        M0 &&
        M2 &&
        M2.modelId === 'manual_scenario_v1' &&
        near(M0.rateAaPerDay * factor, M2.rateAaPerDay),
      '校准速率不符',
    )
  else requireField(sameDecoded(M2, M1), '未校准时的回退曲线不符')
}

const knownModels = new Set([
  'last_positive_power_v1',
  'personal_abc_v1',
  'author_adaptive_v1',
  'latest_interval_v1',
  'short_interval_median_v1',
  'recent_theil_sen_v1',
  'unimodal_tail_v1',
  'latest_adjacent_median_v1',
  'segment_average_v1',
  'historical_same_context_v1',
  'manual_scenario_v1',
])
function inspectCurve(curve: LegacyCurve | null) {
  if (!curve) return
  const { modelId, rateAaPerDay, personalRound, intervalRate } = curve
  requireField(modelId && knownModels.has(modelId), '模型标识无效')
  requireField((modelId === 'personal_abc_v1') === !!personalRound, '个人曲线参数不符')
  if (intervalRate) {
    const daily = (Number(intervalRate.gainRaw) / 1e18) * (DAY / intervalRate.elapsedMs)
    requireField(
      !personalRound && Number.isFinite(daily) && near(daily, rateAaPerDay),
      '区间与速率不符',
    )
  }
  if (personalRound) {
    requireField(
      personalRound.bands.length > 0 && near(legacyCurve(curve, 0n)?.rate ?? 0, rateAaPerDay),
      '分段起始速率不符',
    )
    requireField(
      personalRound.sampleIds.length >= 2 &&
        new Set(personalRound.sampleIds).size === personalRound.sampleIds.length,
      '分段样本缺少或重复',
    )
  }
}

export function issuedProjections(run: LegacyRun) {
  const start = BigInt(run.level) ** 3n
  const { M0, M1, M2 } = run.curves
  return {
    at: run.at,
    level: run.level,
    weights: run.weights,
    calibration: run.calibration,
    curves: {
      M0: legacyCurve(M0, start),
      M1: legacyCurve(M1, start),
      M2: legacyCurve(M2, start),
    },
  }
}

// v14 combined already valid arrival timestamps, rounding only the
// weighted difference. The native receipt instead rounds a weighted
// duration and must keep using its own arithmetic when it is reopened.
function legacyArrivals(run: ReturnType<typeof issuedProjections>, level: string) {
  const M0 = arrival(run, 'M0', level)
  const M1 = arrival(run, 'M1', level)
  const M2 = arrival(run, 'M2', level)
  const blend = (main: number | null, weight: number) =>
    main === null || M0 === null || weight === 1
      ? main
      : main + Math.round((M0 - main) * (1 - weight))
  return { M0, M1, M2, M3: blend(M1, run.weights.M3), M4: blend(M2, run.weights.M4) }
}

export function verifyRunMath(run: LegacyRun) {
  const { M0, M1, M2, timed } = run.curves
  for (const curve of [M0, M1, M2, timed]) inspectCurve(curve)
  requireField(
    !M0 || (M0.modelId === 'last_positive_power_v1' && M0.intervalRate),
    '末个正增长区间有误',
  )
  const abc = M1?.personalRound
  const expectedPolicy =
    (M1?.modelId ?? '无估速') +
    '/2026-12-10.1' +
    (abc ? '/' + abc.version + '/' + abc.reference : '')
  requireField(
    run.policy === expectedPolicy && !!M1 === (run.reason === ''),
    '策略版本或拒答说明不符',
  )
  const status =
    run.goal.source === '未设置'
      ? '未设置'
      : !run.goal.level
        ? '输入无效'
        : BigInt(run.goal.level) <= BigInt(run.level)
          ? '已达标'
          : '已记录'
  requireField(run.goalStatus === status, '原目标状态不符')
  calibration(run)
  const seen = new Set<string>()
  for (const edge of run.edges) {
    requireField(
      !seen.has(edge.from) &&
        edge.predicted.every((ms, i) => near(Math.abs(Math.log(ms / edge.ms)), edge.loss[i])),
      '学习样本重复或误差不符',
    )
    seen.add(edge.from)
  }
  const expected = weights(run.edges)
  requireField(
    near(expected.M3, run.weights.M3) && near(expected.M4, run.weights.M4),
    '学习权重不符',
  )
  const original = issuedProjections(run)
  for (const target of run.targets) {
    const eta = legacyArrivals(original, target.level)
    requireField(
      models.every((key) => eta[key] === target.eta[key]),
      '目标时刻与冻结曲线不符',
    )
  }
}
