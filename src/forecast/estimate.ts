import { historyAt } from '../domain/timeline'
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
} from './types'

export function validInstant(value: number) {
  return Number.isSafeInteger(value) && Math.abs(value) <= 8.64e15
}

export function estimateRate(
  history: ForecastHistory,
  asOf: number,
  options: ForecastOptions = {},
  prepared?: ReturnType<typeof historyAt>,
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
      throw new Error(
        '预测参数无效。窗口与时长须为正数，点对间隔须非负，等级风险倍数须大于 1。',
      )
    if (
      ![
        'AUTO',
        'RECENT',
        'SEGMENT_AVG',
        'HISTORICAL',
        'MANUAL_SCENARIO',
      ].includes(mode)
    )
      throw new Error('无法识别预测模型。')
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
    } = historyAt(
      history.observations,
      history.events,
      asOf,
      options.through,
      prepared,
    )
    for (const row of obs)
      if (parseLevel(row.level).toString() !== row.level)
        throw new Error('观测等级格式无效，请核对原始记录。')
    result.excludedObservationCount = levels.length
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
    if (BigInt(last.level) > BigInt(Number.MAX_SAFE_INTEGER))
      throw new Error('等级超出模型能稳定分辨整数等级的数值范围。')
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
      if (
        !Number.isFinite(options.manualRateAaPerDay) ||
        !(options.manualRateAaPerDay! > 0)
      )
        throw new Error('手动假设速率必须为大于零的有限数字。')
      manual.rateAaPerDay = options.manualRateAaPerDay
      result.candidates.push(manual)
    }
    const selected =
      mode === 'AUTO'
        ? result.candidates.find((c) => c.rateAaPerDay !== undefined)
        : {
            RECENT: recent,
            SEGMENT_AVG: average,
            HISTORICAL: prior,
            MANUAL_SCENARIO: manual,
          }[mode]
    if (!selected?.rateAaPerDay)
      return unavailable(
        selected?.reason ??
          '记录不足，无法可靠估计。请补充当前环境的等级记录，或选择按自填速度估算。',
      )
    if (selected === prior)
      result.warnings.push(
        '这次估算参考了以前的转生记录。补记本轮等级后，结果会更贴近当前进度。',
      )
    if (selected === manual)
      result.warnings.push('这次估算使用你填写的每日神力增长量。')
    if (trend !== active && (selected === recent || selected === average)) {
      const known = new Set(active.observations.map((o) => o.id))
      if (selected.observationIds.some((id) => !known.has(id)))
        result.warnings.push(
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
      result.warnings.push(
        '近期增长速度与本段平均速度相差至少 3 倍。可以切换估算方式，对照两个结果。',
      )
    result.modelId = selected.modelId
    result.rateAaPerDay = selected.rateAaPerDay
    result.observationIds = selected.observationIds
    result.sourceCycleIds = selected.cycleIds
    result.excludedObservationCount -= selected.observationIds.length
    result.status = result.stale ? 'stale' : 'ok'
    const previous = cycles.at(-2)
    const previousSegment =
      previous && segments.findLast((s) => s.cycleId === previous.id)
    result.comparisonReason = !previous
      ? '尚无上一轮记录。'
      : selected !== recent && selected !== average
        ? '当前模型没有可对照的轮内速度。'
        : !previousSegment || !compatible(active, previousSegment)
          ? '两轮的环境不同或缺少已确认的秘境、异能。'
          : '轮内存在待核实的等级下降。'
    if (
      (selected === recent || selected === average) &&
      previous?.status === 'completed' &&
      previousSegment &&
      compatible(active, previousSegment) &&
      !unresolvedDecline &&
      !previous.observations.some((o) => declines.has(o.id))
    ) {
      const baseline =
        selected === recent
          ? recentFit(previousSegment, settings)
          : segmentAverage(previousSegment, settings.minSpanHours)
      if (baseline.rateAaPerDay) {
        result.previousComparable = baseline
        delete result.comparisonReason
      } else result.comparisonReason = '上一轮：' + baseline.reason
    }
    return result
  } catch (error) {
    result.status = 'invalid_input'
    result.anchorUsable = false
    return unavailable(
      error instanceof Error ? error.message : '输入无效，请核对记录与参数。',
    )
  }
}
