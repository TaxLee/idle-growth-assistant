import { projectForecast, type RateEstimate } from './predict'

export const horizons = [
  [6, '6 小时'],
  [12, '12 小时'],
  [24, '24 小时'],
  [48, '2 天'],
  [120, '5 天'],
  [240, '10 天'],
] as const

export function chartForecast(rate: RateEstimate, hours: number) {
  if (!rate.modelId || rate.lastObservedAt === undefined) return []
  const times = [rate.lastObservedAt, rate.asOf, rate.asOf + hours * 3_600_000]
  return times.flatMap((timestamp, index) => {
    const result = projectForecast(rate, { kind: 'time', timestamp })
    if (!result.estimatedLevel || !result.estimatedPowerRaw) return []
    return [
      {
        label: ['最后实测', '当前预测', '时段末预测'][index],
        timestamp,
        level: result.estimatedLevel,
        raw: BigInt(result.estimatedPowerRaw),
        warnings: result.warnings,
      },
    ]
  })
}
