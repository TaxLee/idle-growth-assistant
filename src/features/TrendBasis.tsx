import type { GrowthProjection } from '../domain/roundTrend'
import { trendReference } from './trendNote'

export function TrendBasis({ trend }: { trend: NonNullable<GrowthProjection['trend']> }) {
  const condition = trend.unlabelled
    ? '部分历史未标注秘境'
    : trend.sharedShape
      ? '跨秘境参考'
      : '估算依据'
  return (
    <details className="small muted">
      <summary>跨轮拟合 · {condition}</summary>
      <p>{trendReference(trend)}</p>
    </details>
  )
}
