import { segmentCycles, type EnvironmentSegment } from '../domain/cycles'
import { powerFromLevel } from '../domain/power'
import { guardedIntervalFit } from './legacy'
import { aaRaw, candidate, dayMs, hourMs } from './rates'
import type { ForecastHistory, RateCandidate } from './types'

export interface PriorBand {
  basis?: string
  minLevel: number
  maxLevel: number
  cycles: number
  intervals: number
  rateAaPerDay: number
}

export interface AuthorPrior {
  version: string
  sourceSha256: string
  bands: PriorBand[]
  realmBands: Record<string, PriorBand[]>
}

export interface PriorEvidence {
  version: string
  realm?: string
  band: PriorBand
  authorWeight: number
  localIntervals: number
}

// Direct origin bands exclude the gap below the first non-reset observed level.
const lowerBounds = [1, 2, 1_000_000, 2_000_000, 4_000_000, 8_000_000]
function median(values: number[]) {
  values.sort((a, b) => a - b)
  const middle = Math.floor(values.length / 2)
  return values.length % 2
    ? values[middle]
    : values[middle - 1] + (values[middle] - values[middle - 1]) / 2
}

/** Fit only archived, already validated rows. Never pass author records to a user slot. */
export function fitAuthorPrior(
  history: ForecastHistory,
  sourceSha256: string,
): AuthorPrior {
  const makeBuckets = () =>
    lowerBounds.map(() => ({
      rates: new Map<string, number[]>(),
      levels: [] as number[],
      resetSpans: [] as { end: number; rate: number; cycleId: string }[],
    }))
  const generic = makeBuckets()
  const realms = new Map<string, ReturnType<typeof makeBuckets>>()
  const { segments } = segmentCycles(history.observations, history.events)
  for (const segment of segments) {
    if (segment.uncertain) continue
    const realm = segment.state.realmName
    const buckets = realm && (realms.get(realm) ?? makeBuckets())
    if (realm && buckets) realms.set(realm, buckets)
    const rows = segment.observations
    for (let i = 1; i < rows.length; i++) {
      const left = rows[i - 1],
        right = rows[i]
      const dt = right.time.timestamp - left.time.timestamp
      const level = Number(left.level)
      if (
        dt < hourMs ||
        !Number.isSafeInteger(level) ||
        !Number.isSafeInteger(Number(right.level))
      )
        continue
      const gain =
        powerFromLevel(BigInt(right.level)) - powerFromLevel(BigInt(left.level))
      if (gain < 0n) continue
      const rate = (Number(gain) / Number(aaRaw)) * (dayMs / dt)
      const index = lowerBounds.findLastIndex((min) => level >= min)
      for (const bucket of buckets
        ? [generic[index], buckets[index]]
        : [generic[index]]) {
        const rates = bucket.rates.get(segment.cycleId) ?? []
        rates.push(rate)
        bucket.rates.set(segment.cycleId, rates)
        bucket.levels.push(level)
        if (level === 1)
          bucket.resetSpans.push({
            end: Number(right.level),
            rate,
            cycleId: segment.cycleId,
          })
      }
    }
  }
  function summarize(buckets: ReturnType<typeof makeBuckets>) {
    return buckets.flatMap(({ rates, levels }, index) => {
      if (rates.size < 3) return []
      return [
        {
          minLevel:
            index > 1 && buckets[index - 1].rates.size >= 3
              ? lowerBounds[index]
              : Math.min(...levels),
          maxLevel:
            index > 0 && buckets[index + 1]?.rates.size >= 3
              ? lowerBounds[index + 1] - 1
              : Math.max(...levels),
          cycles: rates.size,
          intervals: levels.length,
          rateAaPerDay: median([...rates.values()].map(median)),
        },
      ]
    })
  }
  const direct = summarize(generic)
  const firstDirect = direct.find((b) => b.minLevel > 1)?.minLevel
  function withEarlyCoverage(
    buckets: ReturnType<typeof makeBuckets>,
    bands: PriorBand[],
  ) {
    if (!firstDirect || firstDirect <= 2) return bands
    const maxLevel = firstDirect - 1
    // Each reset opens a new cycle, so there can be only one adjacent 1→higher span per cycle.
    const crossing = buckets[0].resetSpans.filter((s) => s.end >= maxLevel)
    const cycles = new Set(crossing.map((s) => s.cycleId)).size
    if (cycles < 3) return bands
    const early = {
      basis: 'reset_span_average',
      minLevel: 2,
      maxLevel,
      cycles,
      intervals: crossing.length,
      rateAaPerDay: median(crossing.map((s) => s.rate)),
    }
    return [...bands, early].sort((a, b) => a.minLevel - b.minLevel)
  }
  const realmBands = Object.fromEntries(
    [...realms]
      .map(([realm, buckets]) => [
        realm,
        withEarlyCoverage(buckets, summarize(buckets)),
      ])
      .filter(([, bands]) => bands.length),
  )
  return {
    version: '2026-12-10.1',
    sourceSha256,
    bands: withEarlyCoverage(generic, direct),
    realmBands,
  }
}

/** Estimate an origin rate only inside the observed origin-level support of a band. */
export function adaptiveFit(
  segment: EnvironmentSegment,
  prior: AuthorPrior,
  historical: RateCandidate,
  localEtaReady: boolean,
): RateCandidate | undefined {
  const rows = segment.observations
  const anchor = rows.at(-1)
  if (!anchor || segment.uncertain) return
  const level = Number(anchor.level)
  const contains = (b: PriorBand) => b.minLevel <= level && level <= b.maxLevel
  const realm = segment.state.realmName
  const matched =
    realm && Object.hasOwn(prior.realmBands, realm)
      ? prior.realmBands[realm].find(contains)
      : undefined
  const band = matched ?? prior.bands.find(contains)
  // Once three independent intervals exist, retain the established local ETA/horizon fits.
  let intervals = 0
  for (let i = rows.length - 1; i > 0 && intervals < 3; i--) {
    if (rows[i].time.timestamp > rows[i - 1].time.timestamp) intervals++
  }
  const local = guardedIntervalFit(segment)
  // The latest flat measurement takes precedence even if an older interval was growing.
  const left = rows.findLast((r) => r.time.timestamp < anchor.time.timestamp)
  if (left?.level === anchor.level) {
    const flat = candidate(
      'latest_interval_v1',
      '最近两次不同时刻的实测等级相同，沿用零增长。',
    )
    return {
      ...flat,
      rateAaPerDay: 0,
      pairCount: 1,
      observationIds: [left.id, anchor.id],
      cycleIds: [segment.cycleId],
      eventIds: segment.eventIds,
      startAt: left.time.timestamp,
      endAt: anchor.time.timestamp,
    }
  }
  if (!band) return
  if (intervals >= 3 && local.rateAaPerDay !== undefined && localEtaReady)
    return
  const measured =
    local.rateAaPerDay !== undefined
      ? local
      : historical.rateAaPerDay !== undefined
        ? historical
        : undefined
  // At most one hour of reference evidence. Downweight disagreement so that an
  // author's millions of levels cannot drown out a novice's measured pace.
  const hours = measured ? (measured.endAt! - measured.startAt!) / hourMs : 0
  const ownRate = measured?.rateAaPerDay
  const agreement =
    ownRate === undefined
      ? 1
      : Math.min(band.rateAaPerDay, ownRate) /
        (Math.max(band.rateAaPerDay, ownRate) || 1)
  const authorWeight = measured ? agreement / (agreement + hours) : 1
  const rate = measured
    ? band.rateAaPerDay * authorWeight +
      measured.rateAaPerDay! * (1 - authorWeight)
    : band.rateAaPerDay
  const fit = candidate(
    'author_adaptive_v1',
    '参考作者在相近起点等级的各轮理论神力增速，再按本机实测时长和两者的速度差异调整。',
  )
  return {
    ...fit,
    rateAaPerDay: rate,
    observationIds: measured?.observationIds ?? [],
    cycleIds: measured?.cycleIds ?? [],
    startAt: measured?.startAt,
    endAt: measured?.endAt,
    eventIds: measured?.eventIds ?? [],
    pairCount: measured?.pairCount ?? 0,
    priorEvidence: {
      version: prior.version,
      realm: matched ? realm : undefined,
      band,
      authorWeight,
      localIntervals: measured?.pairCount ?? 0,
    },
  }
}
