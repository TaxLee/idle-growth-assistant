import { adaptiveFit } from './authorPrior'
import {
  guardedIntervalFit,
  latestAdjacentFit,
  unimodalTailCandidate,
} from './legacy'
import { timelineAt } from '../domain/timeline'
import { parseLevel } from '../domain/power'
import {
  candidate,
  compatible,
  historicalFit,
  hourMs,
  recentFit,
  segmentAverage,
} from './rates'
import {
  defaultForecastSettings,
  type ForecastHistory,
  type ForecastOptions,
  type ForecastSettings,
  type RateEstimate,
  type RateCandidate,
} from './types'

export function validInstant(value: number) {
  return Number.isSafeInteger(value) && Math.abs(value) <= 8.64e15
}

export function estimateRate(
  history: ForecastHistory,
  asOf: number,
  options: ForecastOptions = {},
  prepared?: ReturnType<typeof timelineAt>,
): RateEstimate {
  const settings = { ...defaultForecastSettings }
  for (const name of Object.keys(settings) as (keyof ForecastSettings)[]) {
    settings[name] = options[name] ?? settings[name]
  }
  const mode = options.mode ?? 'AUTO'
  const result: RateEstimate = {
    asOf,
    settings,
    mode,
    status: 'insufficient_data',
    stale: false,
    environment: {},
    eventIds: [],
    candidates: [],
    observationIds: [],
    sourceCycleIds: [],
    anchorUsable: false,
    excludedObservationCount: 0,
    warnings: [],
  }
  function unavailable(reason: string) {
    result.warnings.push(reason)
    return result
  }
  try {
    if (!validInstant(asOf)) throw new Error('预测截点必须为有效的毫秒时间戳。')
    if (
      !Object.values(settings).every(Number.isFinite) ||
      settings.windowHours <= 0 ||
      settings.minSpanHours <= 0 ||
      settings.minPairMinutes < 0 ||
      settings.staleHours <= 0 ||
      settings.highRiskHours <= 0 ||
      settings.highRiskLevelFactor <= 1
    )
      throw new Error('估算参数无效，请核对输入或恢复默认设置。')
    if (
      ![
        'AUTO',
        'AUTO_BASELINE',
        'RECENT',
        'LATEST_ADJACENT',
        'UNIMODAL_TAIL',
        'SEGMENT_AVG',
        'HISTORICAL',
        'MANUAL_SCENARIO',
      ].includes(mode)
    )
      throw new Error('无法识别预测模型。')
    if (
      mode === 'MANUAL_SCENARIO' &&
      (!Number.isFinite(options.manualRateAaPerDay) ||
        !(options.manualRateAaPerDay! > 0))
    )
      throw new Error('手动假设速率必须为大于零的有限数字。')
    if (
      options.through &&
      (!Number.isSafeInteger(options.through.sequence) ||
        options.through.sequence < 0 ||
        !options.through.id)
    )
      throw new Error('同刻截点需要有效的记录编号和源顺序。')
    const {
      obs,
      context,
      grouping: { cycles, segments, trends, suggestions, observations: levels },
    } = timelineAt(history, asOf, options.through, prepared)
    for (const row of obs)
      if (parseLevel(row.level).toString() !== row.level)
        throw new Error('观测等级格式无效，请核对原始记录。')
    result.excludedObservationCount = levels.length
    if (mode === 'AUTO' && options.prior) {
      const ranges: [number, number][] = []
      for (const band of options.prior.bands) {
        const last = ranges.at(-1)
        if (last && last[1] + 1 === band.minLevel) last[1] = band.maxLevel
        else ranges.push([band.minLevel, band.maxLevel])
      }
      const coverage = ranges
        .map(([low, high]) =>
          low === high
            ? low.toLocaleString('zh-CN')
            : low.toLocaleString('zh-CN') +
              ' 至 ' +
              high.toLocaleString('zh-CN'),
        )
        .join('、')
      result.authorReference = { version: options.prior.version, coverage }
    }
    const last = levels.at(-1)
    const current = cycles.at(-1)
    result.currentCycleId = current?.id
    result.environment = context.state
    result.eventIds = [...context.eventIds, ...context.ambiguousEventIds]
    if (!last) return unavailable('尚无可用的等级记录，请先记录等级和时间。')
    result.lastObservedAt = last.time.timestamp
    result.lastObservedLevel = last.level
    result.lastObservationId = last.id
    result.stale = asOf - last.time.timestamp > settings.staleHours * hourMs
    if (result.stale)
      result.warnings.push(
        `上次记录已超过 ${settings.staleHours} 小时，请补记等级。结果仍从上次记录时刻起算。`,
      )
    const active = segments.at(-1)
    if (!active || active.cycleId !== current?.id)
      return unavailable('当前缺少本轮的等级记录。')
    result.environmentSegmentId = active.id
    if (context.uncertain || active.uncertain)
      return unavailable(
        '环境变更时刻待核实，请补充精确时刻或在变更日期之后新增观测。',
      )
    if (
      context.eventIds.length !== active.eventIds.length ||
      context.eventIds.some((id, i) => active.eventIds[i] !== id)
    )
      return unavailable('上次记录后环境已变化，请记录新环境的等级。')
    result.anchorUsable = true
    const declines = new Set(suggestions.map((s) => s.afterId))
    const unresolvedDecline = current.observations.some((row) =>
      declines.has(row.id),
    )
    if (unresolvedDecline)
      result.warnings.push(
        '本轮有待核实的等级下降。计算限于下降后的连续观测段，请核对记录。',
      )
    // All levels stay exact in storage and conversion. Model outputs must resolve adjacent integer levels.
    if (BigInt(last.level) > BigInt(Number.MAX_SAFE_INTEGER)) {
      result.status = 'invalid_input'
      return unavailable('等级超出模型能稳定分辨整数等级的数值范围。')
    }
    const trustedCycles = new Set(
      cycles
        .filter(
          (c) =>
            c.status === 'completed' &&
            !c.observations.some((row) => declines.has(row.id)),
        )
        .map((c) => c.id),
    )
    const trend = trends.at(-1)!
    const comparable = [
      trend,
      ...segments.filter(
        (s) => trustedCycles.has(s.cycleId) && compatible(s, active),
      ),
    ]
    let max = 0n
    for (const segment of comparable)
      for (const row of segment.observations) {
        const level = BigInt(row.level)
        if (level > max) max = level
      }
    result.maxObservedLevel = String(max)
    const recent = recentFit(trend, settings),
      average = segmentAverage(trend, settings.minSpanHours)
    const prior = unresolvedDecline
      ? candidate(
          'historical_same_context_v1',
          '本轮存在未核实的等级下降，无法确认与历史周期可比。',
        )
      : historicalFit(active, segments, cycles, settings.minSpanHours, declines)
    result.candidates.push(recent, average, prior)
    const manual = candidate(
      'manual_scenario_v1',
      '从最近一次记录起，按你填写的每日增长量估算。',
    )
    if (mode === 'MANUAL_SCENARIO') {
      manual.rateAaPerDay = options.manualRateAaPerDay
      result.candidates.push(manual)
    }
    const adjacent =
      mode === 'LATEST_ADJACENT' ? latestAdjacentFit(trend) : undefined
    if (adjacent) result.candidates.push(adjacent)
    const tail =
      mode === 'UNIMODAL_TAIL' ? unimodalTailCandidate(trend) : undefined
    if (tail) result.candidates.push(tail)
    const adaptive =
      mode === 'AUTO' && options.prior && !unresolvedDecline
        ? adaptiveFit(
            active,
            options.prior,
            prior,
            recent.rateAaPerDay !== undefined ||
              average.rateAaPerDay !== undefined,
          )
        : undefined
    if (adaptive) result.candidates.unshift(adaptive)
    const selected =
      mode === 'AUTO' || mode === 'AUTO_BASELINE'
        ? result.candidates.find((c) => c.rateAaPerDay !== undefined)
        : {
            LATEST_ADJACENT: adjacent,
            UNIMODAL_TAIL: tail,
            RECENT: recent,
            SEGMENT_AVG: average,
            HISTORICAL: prior,
            MANUAL_SCENARIO: manual,
          }[mode]
    const guarded =
      mode === 'AUTO' && adaptive?.modelId !== 'latest_interval_v1'
        ? guardedIntervalFit(adaptive ? active : trend)
        : undefined
    const applyCandidate = (
      selected: RateCandidate | undefined,
    ): RateEstimate => {
      const fitted = { ...result, warnings: [...result.warnings] }
      if (selected?.rateAaPerDay === undefined) {
        if (
          mode === 'AUTO' &&
          options.prior &&
          !options.prior.bands.some(
            (b) =>
              b.minLevel <= Number(last.level) &&
              Number(last.level) <= b.maxLevel,
          )
        )
          fitted.warnings.push(
            '上次实测等级在作者基线覆盖范围之外，需要本机连续观测。',
          )
        fitted.warnings.push(
          selected?.reason ??
            '记录不足，无法可靠估计。请补充当前环境的等级记录，或选择按自填速度估算。',
        )
        return fitted
      }
      if (selected.priorEvidence) {
        fitted.priorEvidence = selected.priorEvidence
        if (selected.priorEvidence.band.basis === 'reset_span_average')
          fitted.warnings.push(
            '这个起点等级位于转生后的首段之内。样本只测得从 1 级到首条后续实测的整段均速，区间内各级的实际速度可能相差很大。',
          )
        fitted.warnings.push(
          selected.priorEvidence.authorWeight === 1
            ? '当前使用一名作者的等级历史作起步估算。你的秘境、强化和游玩节奏可能不同。'
            : '本次估算结合作者基线与本机实测。新增本轮记录会更新速率。',
        )
      }
      if (selected === prior)
        fitted.warnings.push(
          '这次估算参考了以前的转生记录。补记本轮等级后，结果会更贴近当前进度。',
        )
      if (selected === manual)
        fitted.warnings.push('这次估算使用你填写的每日神力增长量。')
      const withinRound =
        selected === recent ||
        selected === average ||
        selected === adjacent ||
        selected === guarded ||
        selected === tail
      if (trend !== active && withinRound) {
        const known = new Set(active.observations.map((o) => o.id))
        if (selected.observationIds.some((id) => !known.has(id)))
          fitted.warnings.push(
            '部分样本未注明秘境。估算假设本轮在首次注明秘境前后持续增长。若期间切换过秘境，请补记切换时间。',
          )
      }
      if (
        recent.rateAaPerDay &&
        average.rateAaPerDay &&
        Math.max(
          recent.rateAaPerDay / average.rateAaPerDay,
          average.rateAaPerDay / recent.rateAaPerDay,
        ) >= 3
      )
        fitted.warnings.push(
          '近期增长速度与本段平均速度相差至少 3 倍。可以切换估算方式，对照两个结果。',
        )
      fitted.intervalRate = selected.intervalRate
      fitted.modelId = selected.modelId
      fitted.rateAaPerDay = selected.rateAaPerDay
      fitted.slopeAaPerDaySquared = selected.slopeAaPerDaySquared
      fitted.observationIds = selected.observationIds
      fitted.sourceCycleIds = selected.cycleIds
      fitted.excludedObservationCount -= selected.observationIds.length
      fitted.status = fitted.stale ? 'stale' : 'ok'
      const previous = cycles.at(-2)
      const previousSegment =
        previous && segments.findLast((s) => s.cycleId === previous.id)
      fitted.comparisonReason = !previous
        ? '尚无上一轮记录。'
        : !withinRound
          ? '当前模型没有可对照的轮内速度。'
          : !previousSegment || !compatible(active, previousSegment)
            ? '两轮的环境不同或缺少已确认的秘境、异能。'
            : '轮内存在待核实的等级下降。'
      if (
        withinRound &&
        previous?.status === 'completed' &&
        previousSegment &&
        compatible(active, previousSegment) &&
        !unresolvedDecline &&
        !previous.observations.some((o) => declines.has(o.id))
      ) {
        const baseline =
          selected === guarded
            ? guardedIntervalFit(previousSegment)
            : selected === recent
              ? recentFit(previousSegment, settings)
              : selected === adjacent
                ? latestAdjacentFit(previousSegment)
                : selected === tail
                  ? unimodalTailCandidate(previousSegment)
                  : segmentAverage(previousSegment, settings.minSpanHours)
        if (baseline.rateAaPerDay) {
          fitted.previousComparable = baseline
          delete fitted.comparisonReason
        } else fitted.comparisonReason = '上一轮：' + baseline.reason
      }
      return fitted
    }
    const baseline = applyCandidate(selected)
    if (guarded) {
      const timed =
        guarded.rateAaPerDay !== undefined ||
        (!adaptive && guarded.modelId === 'short_interval_median_v1')
          ? applyCandidate(guarded)
          : { ...baseline }
      timed.candidates = [guarded, ...result.candidates]
      baseline.timed = timed
    }
    return baseline
  } catch (error) {
    result.status = 'invalid_input'
    result.anchorUsable = false
    return unavailable(
      error instanceof Error ? error.message : '输入无效，请核对记录与参数。',
    )
  }
}
