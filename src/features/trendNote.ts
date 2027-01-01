import type { GrowthProjection } from '../domain/roundTrend'

export function trendReference(trend: NonNullable<GrowthProjection['trend']>) {
  const reference = '参考第 ' + trend.rounds.join('、') + ' 轮。'
  if (trend.sharedShape && trend.unlabelled)
    return reference + '部分历史未标注秘境，仅参考提速趋势。速度取本轮当前秘境实测。'
  if (trend.sharedShape)
    return reference + '跨秘境只参考已标注轮次的趋势，速度取本轮当前秘境实测。'
  return (
    reference + (trend.unlabelled ? '未标注秘境，暂按环境未变估算。' : '速度按本轮实测估算。')
  )
}

export function trendNote(trend: NonNullable<GrowthProjection['trend']>) {
  return '跨轮拟合 · ' + trendReference(trend)
}
