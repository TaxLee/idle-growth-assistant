import { projectForecast, type RateEstimate } from './predict'

// The records form can enter a minute exactly. Keep the 24-hour card and chart on that same target.
export function overviewDayTarget(asOf: number) {
  return Math.floor(asOf / 60000) * 60000 + 86400000
}

export const horizons = [
  [6, '6 小时'],
  [12, '12 小时'],
  [24, '24 小时'],
  [48, '2 天'],
  [120, '5 天'],
  [240, '10 天'],
] as const

export function chartForecast(rate: RateEstimate, hours: number) {
  rate = rate.timed ?? rate
  if (!rate.modelId || rate.lastObservedAt === undefined) return []
  const times = [
    rate.lastObservedAt,
    rate.asOf,
    hours === 24 ? overviewDayTarget(rate.asOf) : rate.asOf + hours * 3_600_000,
  ]
  return times.flatMap((timestamp, index) => {
    const result = projectForecast(rate, { kind: 'time', timestamp })
    if (!result.estimatedLevel || !result.levelPowerRaw) return []
    return [
      {
        label: ['最后实测', '当前预测', '时段末预测'][index],
        timestamp,
        level: result.estimatedLevel,
        raw: BigInt(result.levelPowerRaw),
        warnings: result.warnings,
      },
    ]
  })
}
