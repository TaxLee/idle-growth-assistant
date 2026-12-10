// Only interactive forecasts import the shipped fit. Historical/research callers
// use estimateRate with no author artifact, or explicitly inject a training-prefix fit.
import type { HistoryTimeline } from '../domain/timeline'
import authorPrior from './author-prior.json'
import { estimateRate } from './estimate'
import type { ForecastOptions } from './types'

export function liveRoundRate(
  timeline: HistoryTimeline,
  options: ForecastOptions = {},
) {
  return estimateRate(
    {
      observations: timeline.sourceObservations,
      events: timeline.sourceEvents,
    },
    timeline.asOf,
    { ...options, through: timeline.through, prior: authorPrior },
    timeline,
  )
}
