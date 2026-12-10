// Research replay, isolated from app settings and browser storage.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath, URL } from 'node:url'
import { resolve } from 'node:path'
import { stdout } from 'node:process'
import { parseArgs } from 'node:util'
import { runnerImport } from 'vite'
import { format } from 'prettier'

const root = fileURLToPath(new URL('../', import.meta.url))
const { values } = parseArgs({
  options: {
    output: { type: 'string' },
    rows: { type: 'string' },
    production: { type: 'string' },
  },
})
async function load(path) {
  return (await runnerImport(resolve(root, path), { root, configFile: false }))
    .module
}
const { previewImport } = await load('src/import/records.ts')
const { historyAt } = await load('src/domain/timeline.ts')
const { compareTimed } = await load('src/domain/history.ts')
const { powerFromLevel, integerCubeRoot } = await load('src/domain/power.ts')
const { runBacktest, evaluationPolicy } = await load('src/forecast/backtest.ts')
const { historicalRounds, replayRound, projectRounds } = await load(
  'src/forecast/multiRound.ts',
)
const { tailPowerCurve, unimodalTailCandidate } = await load(
  'src/forecast/legacy.ts',
)
const { estimateRate, projectForecast } = await load('src/forecast/predict.ts')

const hour = 3600000
const horizons = [...evaluationPolicy.horizonsHours, 'ETA']
const grid = [3, 6, 12, 24, 48]
// Preserve the original study's AUTO benchmark across production upgrades.
const referenceMode = (m) => (m === 'AUTO' ? 'AUTO_BASELINE' : m)
const baselines = ['AUTO', 'LATEST_ADJACENT', 'UNIMODAL_TAIL']
const fixed = ['lastInterval', 'constantTail', 'halfTailLast']
const exploratory = ['dampedRate12', 'levelDrift', 'shortIntervalGuard']
const allMethods = [
  ...baselines,
  ...fixed,
  ...grid.flatMap((h) => ['ewma' + h, 'local' + h]),
]
const mean = (x) => (x.length ? x.reduce((a, b) => a + b, 0) / x.length : null)
function median(x) {
  if (!x.length) return null
  const sorted = x.toSorted((a, b) => a - b)
  return (
    (sorted[Math.floor((x.length - 1) / 2)] +
      sorted[Math.floor(x.length / 2)]) /
    2
  )
}
const raw = (p) => powerFromLevel(BigInt(p.level))
const level = (p) => Number(integerCubeRoot(p))
const ok = (value) =>
  value !== null && value !== undefined && Number.isFinite(value)
const byKey = (keys, fn) => Object.fromEntries(keys.map((k) => [k, fn(k)]))
const sha = (s) => createHash('sha256').update(s).digest('hex')
const zone = 'Asia/Shanghai'
const fixture = await readFile(resolve(root, 'fixtures/level_history_2026.txt'))
const imported = await previewImport(fixture.toString('utf8'), {
  format: 'txt',
  timeZone: zone,
  includeKnownRealmChange: true,
})
assert.ok(!imported.issues.some((i) => i.severity === 'error'))
const cutoff = Date.parse('2026-12-08T10:02:00+08:00')
const full = historyAt(imported.observations, imported.events, cutoff)
const { cycles, trends } = full.grouping
// The fixture has original records only. An edited database needs version-aware scoring.
assert.ok([...full.obs, ...full.known].every((p) => !p.revisions?.length))
const origins = new Map(full.grouping.observations.map((p) => [p.id, p]))
const segmentOf = new Map(
  trends.flatMap((s) => s.observations.map((p) => [p.id, s])),
)
const roundOf = new Map(
  cycles.flatMap((c, i) => c.observations.map((p) => [p.id, i + 1])),
)
function prefix(p, observations = full.obs) {
  const t = historyAt(observations, full.known, p.time.timestamp, p)
  // Fit objects cannot access any future source row, even via timeline.sourceObservations.
  return historyAt(t.obs, t.known, p.time.timestamp, p)
}
function fitCandidates(t) {
  const s = t.grouping.trends.at(-1)
  if (!s || s.uncertain || t.context.uncertain) return {}
  const points = s.observations
  const end = points.at(-1)
  const intervals = []
  for (let i = 1; i < points.length; i++) {
    const previous = points[i - 1],
      current = points[i]
    const dt = (current.time.timestamp - previous.time.timestamp) / hour
    const delta = raw(current) - raw(previous)
    if (dt < 0 || delta < 0n) return {}
    if (dt > 0)
      intervals.push({
        dt,
        delta,
        elapsedMs: current.time.timestamp - previous.time.timestamp,
        leftLine: previous.sourceLine,
        rightLine: current.sourceLine,
        rate: ((Number(delta) / 1e18) * 24) / dt,
        levelPerHour:
          Number(BigInt(current.level) - BigInt(previous.level)) / dt,
      })
  }
  if (!intervals.length) return {}
  const last = intervals.at(-1).rate
  const terminal = unimodalTailCandidate(s).rateAaPerDay
  const previous = intervals.at(-2)
  const latest = intervals.at(-1)
  const tau = 12
  const trend = previous
    ? (last - previous.rate) / ((latest.dt + previous.dt) / 2)
    : 0
  const terminalRate = Math.min(2 * last, Math.max(0, last + trend * tau))
  const result = {
    shortIntervalGuard:
      latest.dt >= 1
        ? latest
        : intervals.length >= 3
          ? median(intervals.slice(-3).map((i) => i.rate))
          : null,
    dampedRate12: { last, terminalRate, tau },
    levelDrift: { levelPerHour: latest.levelPerHour },
    lastInterval: latest,
    constantTail: terminal,
    halfTailLast: ok(terminal) ? (last + terminal) / 2 : null,
  }
  for (const halfLife of grid) {
    let smooth = intervals[0].rate
    for (const { dt, rate } of intervals.slice(1)) {
      const alpha = -Math.expm1((-Math.LN2 * dt) / halfLife)
      smooth += alpha * (rate - smooth)
    }
    result['ewma' + halfLife] = smooth
    // Local line through the exact anchor. Use one, last source-order value per past instant.
    let numerator = 0,
      denominator = 0
    for (let i = 0; i < points.length - 1; i++) {
      const p = points[i],
        elapsed = (end.time.timestamp - p.time.timestamp) / hour
      if (!elapsed || p.time.timestamp === points[i + 1].time.timestamp)
        continue
      const weight = 2 ** (-elapsed / halfLife)
      numerator += weight * elapsed * (Number(raw(end) - raw(p)) / 1e18)
      denominator += weight * elapsed * elapsed
    }
    result['local' + halfLife] =
      denominator > 0 ? (24 * numerator) / denominator : null
  }
  return result
}
function projectCandidate(rate, origin, h, target) {
  if (rate && typeof rate === 'object') {
    if ('delta' in rate) {
      if (h === 'ETA')
        return rate.delta > 0n
          ? Number(
              (powerFromLevel(BigInt(target)) - raw(origin)) *
                BigInt(rate.elapsedMs),
            ) /
              Number(rate.delta) /
              hour
          : null
      return level(
        raw(origin) +
          (rate.delta * BigInt(Math.round(h * hour))) / BigInt(rate.elapsedMs),
      )
    }
    if ('levelPerHour' in rate) {
      if (h === 'ETA')
        return rate.levelPerHour > 0
          ? Number(BigInt(target) - BigInt(origin.level)) / rate.levelPerHour
          : null
      return Number(origin.level) + Math.floor(rate.levelPerHour * h)
    }
    const { last, terminalRate, tau } = rate
    const gain = (hours) =>
      (terminalRate * hours +
        (last - terminalRate) * tau * -Math.expm1(-hours / tau)) /
      24
    if (h !== 'ETA')
      return level(
        raw(origin) +
          tailPowerCurve(Math.max(0, (24 * gain(h)) / h), 0).gainRaw(
            Math.round(h * hour),
          ),
      )
    const need = Number(powerFromLevel(BigInt(target)) - raw(origin)) / 1e18
    if (terminalRate === 0 && need >= (last * tau) / 24) return null
    let low = 0,
      high = 1
    while (gain(high) < need) high *= 2
    for (let i = 0; i < 60; i++) {
      const mid = (low + high) / 2
      if (gain(mid) < need) low = mid
      else high = mid
    }
    return high
  }
  if (!ok(rate) || rate < 0) return null
  if (h === 'ETA')
    return rate > 0
      ? ((Number(powerFromLevel(BigInt(target)) - raw(origin)) / 1e18) * 24) /
          rate
      : null
  return level(
    raw(origin) + tailPowerCurve(rate, 0).gainRaw(Math.round(h * hour)),
  )
}
// Interpolate only between recorded values. Bracket limit applies to labels;
// replaying the shipped growth template has its own evidence policy.
function atTime(points, at, maxSpan = Infinity) {
  const left = points.findLast((p) => p.time.timestamp <= at)
  if (!left) return null
  if (left.time.timestamp === at)
    return { raw: raw(left), span: 0, left: left.id, right: left.id }
  const right = points.find((p) => p.time.timestamp > at)
  if (!right) return null
  const span = right.time.timestamp - left.time.timestamp
  if (span > maxSpan) return null
  return {
    raw:
      raw(left) +
      ((raw(right) - raw(left)) * BigInt(at - left.time.timestamp)) /
        BigInt(span),
    span: span / hour,
    left: left.id,
    right: right.id,
  }
}
function labelFor(ref, p) {
  if (!['exact', 'interpolated', 'no_prediction'].includes(ref.status))
    return null
  const points = segmentOf.get(p.id).observations
  if (ref.horizon !== 'ETA') {
    const label = atTime(
      points,
      ref.originAt + ref.horizon * hour,
      evaluationPolicy.maxBracketHours * hour,
    )
    assert.ok(label)
    return { ...label, raw: undefined, actual: level(label.raw) }
  }
  const target = powerFromLevel(BigInt(ref.targetLevel))
  const idx = points.findIndex(
    (q) => compareTimed(q, p) > 0 && raw(q) >= target,
  )
  assert.ok(idx >= 1)
  const left = points[idx - 1],
    right = points[idx]
  const span = right.time.timestamp - left.time.timestamp
  assert.ok(span > 0 && span <= evaluationPolicy.maxBracketHours * hour)
  const timestamp =
    left.time.timestamp +
    Number((BigInt(span) * (target - raw(left))) / (raw(right) - raw(left)))
  return {
    actual: (timestamp - ref.originAt) / hour,
    left: left.id,
    right: right.id,
    span: span / hour,
  }
}
const rows = []
const official = runBacktest(
  { observations: full.obs, events: full.known },
  baselines.map(referenceMode),
).map((r) => (r.mode === 'AUTO_BASELINE' ? { ...r, mode: 'AUTO' } : r))
for (const [id, entries] of Map.groupBy(official, (r) => r.originId)) {
  const p = origins.get(id),
    past = prefix(p)
  const fits = fitCandidates(past)
  for (const h of horizons) {
    const refs = entries.filter((r) => r.horizon === h)
    const ref = refs[0]
    const predicted = byKey(Object.keys(fits), (m) =>
      projectCandidate(fits[m], p, h, ref.targetLevel),
    )
    const label = labelFor(ref, p)
    const errors = byKey([...allMethods, ...exploratory], () => null)
    if (label) {
      for (const [m, value] of Object.entries(predicted))
        if (ok(value)) errors[m] = Math.abs(value - label.actual)
      for (const b of refs) {
        errors[b.mode] = b.errorLevel ?? b.errorEtaHours ?? null
        if (ok(errors[b.mode])) {
          assert.equal(b.leftId, label.left)
          assert.equal(b.rightId, label.right)
        }
      }
    }
    rows.push({
      round: roundOf.get(id),
      origin: id,
      sourceLine: p.sourceLine,
      intervalHours: fits.lastInterval?.dt,
      intervalLines: fits.lastInterval
        ? [fits.lastInterval.leftLine, fits.lastInterval.rightLine]
        : undefined,
      labelLines: label
        ? [
            origins.get(label.left).sourceLine,
            origins.get(label.right).sourceLine,
          ]
        : undefined,
      at: p.time.timestamp,
      h,
      label: label ? (label.span === 0 ? 'exact' : 'interpolated') : ref.status,
      ...label,
      errors,
    })
  }
}
// Locked ranking rule: same 24h origins, equal weight per round R6–13.
// Shorter half-life wins exact ties. No evaluation-round errors enter ranking.
function common(group, methods) {
  return group.filter((r) => methods.every((m) => ok(r.errors[m])))
}
function stats(group, m) {
  const scored = group.filter((r) => ok(r.errors[m]))
  const perRound = [...Map.groupBy(scored, (r) => r.round).values()].map((g) =>
    mean(g.map((r) => r.errors[m])),
  )
  return {
    n: scored.length,
    rounds: perRound.length,
    mae: mean(scored.map((r) => r.errors[m])),
    roundMae: mean(perRound),
    median: median(scored.map((r) => r.errors[m])),
  }
}
const development = rows.filter(
  (r) => r.round >= 6 && r.round <= 13 && r.h === 24,
)
const selectionRows = common(development, allMethods)
const ranking = allMethods
  .map((method) => ({ method, ...stats(selectionRows, method) }))
  .sort((a, b) => a.roundMae - b.roundMae)
const familyWinner = (family) =>
  ranking.find((r) => r.method.startsWith(family)).method
const selected = [
  ...baselines,
  ...fixed,
  familyWinner('ewma'),
  familyWinner('local'),
]
const challenger = ranking.find((r) => !baselines.includes(r.method)).method
// Sensitivity check on direct measurements at their actual elapsed times.
// Pick by clock proximity only. An origin contributes at most once to each window.
function measuredFollowup() {
  const direct = []
  for (const p of origins.values()) {
    const round = roundOf.get(p.id)
    if (round < 14) continue
    const past = prefix(p),
      fits = fitCandidates(past)
    const officialFits = byKey(baselines, (m) =>
      estimateRate({ observations: past.obs, events: past.known }, past.asOf, {
        mode: referenceMode(m),
        through: p,
      }),
    )
    const segment = segmentOf.get(p.id)
    if (
      segment.uncertain ||
      past.context.uncertain ||
      past.grouping.observations.at(-1)?.id !== p.id
    )
      continue
    const times = segment.observations.map((q) => ({
      q,
      hours: (q.time.timestamp - p.time.timestamp) / hour,
    }))
    for (const midpoint of evaluationPolicy.horizonsHours) {
      const match = times
        .filter((t) => Math.abs(t.hours - midpoint) <= midpoint / 4)
        .sort(
          (a, b) =>
            Math.abs(a.hours - midpoint) - Math.abs(b.hours - midpoint) ||
            a.hours - b.hours ||
            compareTimed(a.q, b.q),
        )
        .at(0)
      if (!match) continue
      const predictions = byKey(selected, (m) => {
        if (!baselines.includes(m))
          return projectCandidate(fits[m], p, match.hours)
        const projection = projectForecast(officialFits[m], {
          kind: 'hours',
          hours: match.hours,
        })
        return projection.estimatedLevel === undefined
          ? null
          : Number(projection.estimatedLevel)
      })
      const errors = byKey(selected, (m) =>
        ok(predictions[m])
          ? Math.abs(predictions[m] - Number(match.q.level))
          : null,
      )
      direct.push({
        round,
        midpoint,
        hours: match.hours,
        originLine: p.sourceLine,
        targetLine: match.q.sourceLine,
        errors,
      })
    }
  }
  return {
    rows: direct,
    byWindow: byKey(evaluationPolicy.horizonsHours, (h) => {
      const candidates = direct.filter((r) => r.midpoint === h)
      const paired = common(candidates, selected)
      return {
        labels: candidates.length,
        n: paired.length,
        distinctTargets: new Set(paired.map((r) => r.targetLine)).size,
        common: byKey(selected, (m) => stats(paired, m)),
      }
    }),
  }
}
function summary(group) {
  const paired = common(group, selected)
  const short = paired.filter((r) => r.span <= 6)
  const exact = paired.filter((r) => r.label === 'exact')
  return {
    origins: group.length,
    labels: group.filter((r) => ok(r.actual)).length,
    exploratory: byKey(exploratory, (m) => {
      const sample = common(group, [challenger, m])
      return {
        candidate: stats(sample, m),
        lastIntervalReference: stats(sample, challenger),
      }
    }),
    own: byKey(selected, (m) => stats(group, m)),
    common: byKey(selected, (m) => stats(paired, m)),
    bracketsUpTo6h: byKey(selected, (m) => stats(short, m)),
    exactOnly: byKey(selected, (m) => stats(exact, m)),
    perRound: Object.fromEntries(
      [...Map.groupBy(paired, (r) => r.round)].map(([k, g]) => [
        k,
        byKey(selected, (m) => stats(g, m).mae),
      ]),
    ),
  }
}
const within = byKey(
  ['rounds1to5', 'rounds6to9', 'rounds10to13', 'rounds14to17'],
  (name) => {
    const [low, high] = {
      rounds1to5: [1, 5],
      rounds6to9: [6, 9],
      rounds10to13: [10, 13],
      rounds14to17: [14, 17],
    }[name]
    return byKey(horizons, (h) =>
      summary(
        rows.filter((r) => r.round >= low && r.round <= high && r.h === h),
      ),
    )
  },
)
function freeze(past) {
  const current = past.grouping.cycles.at(-1)
  const segment = past.grouping.segments.at(-1)
  const completed = historicalRounds(past).toSorted((a, b) => a.end - b.end)
  const durations = completed.map((s) => s.end - s.start)
  const elapsed = past.asOf - current.startTime
  const surviving = durations.filter((d) => d > elapsed)
  const currentClean =
    segment &&
    !segment.uncertain &&
    !past.context.uncertain &&
    current.observations.length === segment.observations.length &&
    segment.observations[0].level === '1'
  const schedules = {}
  const estimate = estimateRate(
    { observations: past.obs, events: past.known },
    past.asOf,
    { mode: 'AUTO_BASELINE', through: past.through },
  )
  const shipped = projectRounds(past, estimate, {
    horizonHours: 0,
    schedule: { kind: 'historical' },
    growth: { kind: 'historical' },
  })
  if (!shipped.error) {
    assert.ok(surviving.length >= 2)
    schedules.median = {
      first: shipped.wait,
      period: shipped.duration,
    }
    schedules.latest = {
      first: surviving.at(-1) - elapsed,
      period: durations.at(-1),
    }
  }
  const rate = estimate.rateAaPerDay
  function growth(ageMs) {
    const historic = replayRound(completed, ageMs)
    const available = completed
      .flatMap((s) => {
        const item = atTime(s.points, s.start + ageMs)
        return item ? [item.raw] : []
      })
      .sort((a, b) => (a < b ? -1 : Number(a > b)))
    let historicalRaw
    if (available.length >= 2) {
      historicalRaw =
        (available[Math.floor((available.length - 1) / 2)] +
          available[Math.floor(available.length / 2)]) /
        2n
      assert.equal(integerCubeRoot(historicalRaw), historic.level)
    }
    const recent = currentClean
      ? atTime(
          segment.observations,
          current.startTime + ageMs,
          evaluationPolicy.maxBracketHours * hour,
        )
      : null
    return {
      historical: historic.level === undefined ? null : Number(historic.level),
      partial: recent ? level(recent.raw) : null,
      halfPartial:
        recent && historicalRaw !== undefined
          ? level((recent.raw + historicalRaw) / 2n)
          : null,
      resetRate: ok(rate)
        ? level(1n + tailPowerCurve(rate, 0).gainRaw(ageMs))
        : null,
    }
  }
  return { completed: completed.map((s) => s.id), schedules, growth }
}
const growthMethods = ['historical', 'partial', 'halfPartial', 'resetRate']
const ages = evaluationPolicy.horizonsHours
function roundLabel(c, at) {
  const p = c.observations.findLast((q) => q.time.timestamp <= at)
  if (!p || segmentOf.get(p.id).uncertain) return null
  const evidence = atTime(
    segmentOf.get(p.id).observations,
    at,
    evaluationPolicy.maxBracketHours * hour,
  )
  return evidence ? { level: level(evidence.raw), span: evidence.span } : null
}
function simulate(round, leads) {
  const cycle = cycles[round - 1]
  const origin = cycle.observations.find(
    (p) => p.time.timestamp >= cycle.startTime + 48 * hour,
  )
  if (!origin) return { round, reason: 'no_48h_origin', growth: [] }
  const past = prefix(origin)
  const model = freeze(past)
  const agePlan = ages.map((h) => ({ h, predicted: model.growth(h * hour) }))
  const resetPlan = byKey(Object.keys(model.schedules), (name) => {
    const s = model.schedules[name]
    return Array.from(
      { length: leads },
      (_, i) => past.asOf + s.first + i * s.period,
    )
  })
  // Compare schedule rules with the same historical growth method; grade after freezing.
  const calendarPlan = byKey(Object.keys(model.schedules), (name) => {
    const { first, period } = model.schedules[name]
    return [7, 14, 21, 28].map((days) => {
      const elapsed = days * 24 * hour,
        at = past.asOf + elapsed
      const next = elapsed - first
      if (next < 0)
        return { days, at, predictedRound: round, predictedLevel: null }
      const age = Math.round(next % period)
      return {
        days,
        at,
        predictedRound: round + 1 + Math.floor(next / period),
        predictedLevel: model.growth(age).historical,
      }
    })
  })
  const resets = [],
    growth = [],
    calendar = []
  for (let i = 0; i < leads; i++) {
    const future = cycles[round + i]
    for (const [method, plan] of Object.entries(resetPlan)) {
      resets.push({
        lead: i + 1,
        method,
        signedHours: (plan[i] - future.startTime) / hour,
      })
    }
    for (const { h, predicted } of agePlan) {
      const label = roundLabel(future, future.startTime + h * hour)
      const errors = byKey(growthMethods, (m) =>
        label && ok(predicted[m]) ? Math.abs(predicted[m] - label.level) : null,
      )
      growth.push({
        round: round + i + 1,
        h,
        predicted,
        actual: label?.level,
        span: label?.span,
        errors,
      })
    }
  }
  if (leads === 4)
    for (const [method, plan] of Object.entries(calendarPlan))
      for (const row of plan) {
        const actualCycle = cycles.findLast((c) => c.startTime <= row.at)
        const label = roundLabel(actualCycle, row.at)
        calendar.push({
          ...row,
          method,
          actualRound: cycles.indexOf(actualCycle) + 1,
          actualLevel: label?.level,
          error:
            label && ok(row.predictedLevel)
              ? Math.abs(row.predictedLevel - label.level)
              : null,
        })
      }
  return {
    round,
    freeze: past.asOf,
    visible: past.obs.length,
    sourceRounds: model.completed.length,
    growth,
    resets,
    calendar,
  }
}
const frozen = simulate(13, 4)
const earlier = Array.from({ length: 8 }, (_, i) => simulate(5 + i, 1))
function growthSummary(group) {
  const shared = common(group, growthMethods)
  return {
    targets: group.length,
    own: byKey(growthMethods, (m) => stats(group, m)),
    common: byKey(growthMethods, (m) => stats(shared, m)),
  }
}
const futureRounds = {
  earlier: earlier.map((s) => ({
    round: s.round,
    sourceRounds: s.sourceRounds,
    origin: s.freeze,
    reason: s.reason,
  })),
  earlierGrowth: growthSummary(earlier.flatMap((s) => s.growth)),
  earlierResets: byKey(['median', 'latest'], (m) => {
    const g = earlier
      .flatMap((s) => s.resets ?? [])
      .filter((r) => r.method === m)
    return {
      n: g.length,
      maeHours: mean(g.map((r) => Math.abs(r.signedHours))),
    }
  }),
  frozen,
  growth: growthSummary(frozen.growth),
}
// Previously reported manual follow-up. Freeze the extra earlier measurement before scoring.
const extra = await previewImport(
  'observedAt,level\n2026-12-08 00:50:12,12601184',
  { format: 'csv', timeZone: zone },
)
assert.equal(extra.observations.length, 1)
const last = full.grouping.observations.at(-1)
const edgePast = prefix(last, [...full.obs, ...extra.observations])
const edgeFits = fitCandidates(edgePast)
const edgeHours = 25.5
const edgePred = byKey([...selected, ...exploratory], (m) => {
  if (!baselines.includes(m))
    return projectCandidate(edgeFits[m], last, edgeHours)
  const estimate = estimateRate(
    { observations: edgePast.obs, events: edgePast.known },
    cutoff,
    { mode: referenceMode(m), through: last },
  )
  return Number(
    projectForecast(estimate, { kind: 'hours', hours: edgeHours })
      .estimatedLevel,
  )
})
const actualEdge = 13673090
const edge = {
  hours: edgeHours,
  origin: last.level,
  actual: actualEdge,
  results: byKey(Object.keys(edgePred), (m) => ({
    level: edgePred[m],
    error: Math.abs(edgePred[m] - actualEdge),
  })),
}
// Controlled curves illustrate sensitivity to sampling, outside the historical score.
function stress(name, productionOnly = false) {
  const anchorTime = Date.parse('2026-01-01T00:00:00+08:00')
  const minuteOffsets = [0, 360, 720, 1080, 1439, 1440]
  function trueLevel(minutes) {
    const faster = name === 'fasterAfter18h' ? Math.max(0, minutes - 1080) : 0
    return integerCubeRoot(
      5000000n ** 3n + (BigInt(minutes + faster) * 10n ** 19n) / 60n,
    )
  }
  const points = minuteOffsets.map((minutes, i) => ({
    id: 'synthetic-' + i,
    sequence: i,
    source: 'manual',
    time: {
      precision: 'minute',
      timeZone: zone,
      timestamp: anchorTime + minutes * 60000,
    },
    level: String(
      trueLevel(minutes) +
        (name === 'finalReadingHigh' && minutes === 1440 ? 1000n : 0n),
    ),
  }))
  const origin = points.at(-1),
    at = origin.time.timestamp
  const candidates = fitCandidates(historyAt(points, [], at, origin))
  const actual = Number(trueLevel(2880))
  return byKey(
    productionOnly ? ['AUTO'] : [...selected, ...exploratory],
    (m) => {
      let prediction
      if (baselines.includes(m)) {
        const estimate = estimateRate(
          { observations: points, events: [] },
          at,
          {
            mode: productionOnly ? 'AUTO' : referenceMode(m),
            through: origin,
          },
        )
        prediction = Number(
          projectForecast(estimate, { kind: 'hours', hours: 24 })
            .estimatedLevel,
        )
      } else prediction = projectCandidate(candidates[m], origin, 24)
      return ok(prediction) ? Math.abs(prediction - actual) : null
    },
  )
}
const report = {
  fixtureSha256: sha(fixture),
  zone,
  cutoff,
  records: full.obs.length,
  rounds: cycles.length,
  grid,
  development24h: ranking,
  challenger,
  selected,
  within,
  futureRounds,
  edge,
  measured: measuredFollowup(),
  synthetic24h: byKey(
    ['constant', 'finalReadingHigh', 'fasterAfter18h'],
    stress,
  ),
}
// Old independent replay and this run share the historical contract. Guard against a
// fixture/algorithm change silently invalidating the published comparative study.
assert.equal(full.obs.length, 335)
assert.equal(cycles.length, 17)
assert.equal(frozen.visible, 252)
assert.equal(frozen.sourceRounds, 2)
assert.deepEqual(
  [12, 24, 48].map((h) => Math.round(within.rounds14to17[h].common.AUTO.mae)),
  [34920, 71934, 118841],
)
assert.equal(Math.round(futureRounds.growth.own.historical.mae), 1176438)
assert.equal(edge.results.AUTO.error, 9653)
const serialized = await format(JSON.stringify(report), { parser: 'json' })
if (values.output) await writeFile(values.output, serialized)
else stdout.write(serialized)
if (values.rows)
  await writeFile(
    values.rows,
    rows.map((r) => JSON.stringify(r)).join('\n') + '\n',
  )

// Compare the released public API to the archived, independently computed study.
if (values.production) {
  const deployed = runBacktest({ observations: full.obs, events: full.known }, [
    'AUTO',
  ])
  const byOrigin = new Map(
    deployed.map((row) => [row.originId + '/' + row.horizon, row]),
  )
  const pairedRows = rows.map((row) => {
    const actual = byOrigin.get(row.origin + '/' + row.h)
    assert.ok(actual)
    const previous = row.errors.AUTO
    const released = actual.errorLevel ?? actual.errorEtaHours ?? null
    if (row.h === 'ETA') assert.equal(released, previous)
    if (
      ['latest_interval_v1', 'short_interval_median_v1'].includes(
        actual.modelId,
      ) &&
      ok(row.actual)
    ) {
      assert.equal(released, row.errors.shortIntervalGuard)
    }
    return {
      ...row,
      model: actual.modelId,
      errors: {
        released,
        previous,
        adjacent: row.errors.LATEST_ADJACENT,
        unimodal: row.errors.UNIMODAL_TAIL,
      },
    }
  })
  function compare(group) {
    const paired = common(group, ['released', 'previous'])
    const pairedAll = common(group, [
      'released',
      'previous',
      'adjacent',
      'unimodal',
    ])
    const models = {}
    for (const r of group.filter((r) => ok(r.errors.released)))
      models[r.model] = (models[r.model] ?? 0) + 1
    return {
      origins: group.length,
      scoreableLabels: group.filter((r) => ok(r.actual)).length,
      own: byKey(['released', 'previous'], (m) => stats(group, m)),
      paired: byKey(['released', 'previous'], (m) => stats(paired, m)),
      commonAll: byKey(['released', 'previous', 'adjacent', 'unimodal'], (m) =>
        stats(pairedAll, m),
      ),
      models,
      newlyScored: group.filter(
        (r) => ok(r.errors.released) && !ok(r.errors.previous),
      ).length,
      lost: group.filter((r) => !ok(r.errors.released) && ok(r.errors.previous))
        .length,
    }
  }
  const fixed = byKey(['all', 'rounds14to17'], (section) =>
    byKey(horizons, (h) =>
      compare(
        pairedRows.filter(
          (row) => row.h === h && (section === 'all' || row.round >= 14),
        ),
      ),
    ),
  )
  const lines = new Map([...origins.values()].map((p) => [p.sourceLine, p]))
  const direct = report.measured.rows.map((row) => {
    const origin = lines.get(row.originLine),
      target = lines.get(row.targetLine)
    const past = prefix(origin)
    const estimate = estimateRate(
      { observations: past.obs, events: past.known },
      past.asOf,
      { mode: 'AUTO', through: origin },
    )
    const projected = projectForecast(estimate, {
      kind: 'hours',
      hours: row.hours,
    })
    const released =
      projected.estimatedLevel === undefined
        ? null
        : Math.abs(Number(projected.estimatedLevel) - Number(target.level))
    return { ...row, errors: { released, previous: row.errors.AUTO } }
  })
  const measured = byKey(ages, (h) => {
    const group = direct.filter((r) => r.midpoint === h)
    const shared = common(group, ['released', 'previous'])
    return {
      origins: group.length,
      paired: byKey(['released', 'previous'], (m) => stats(shared, m)),
      distinctTargetRecords: new Set(shared.map((r) => r.targetLine)).size,
    }
  })
  const freezeOrigin = cycles[12].observations.find(
    (p) => p.time.timestamp === frozen.freeze,
  )
  const context = prefix(freezeOrigin)
  const frozenFit = estimateRate(
    { observations: context.obs, events: context.known },
    context.asOf,
    { through: freezeOrigin },
  )
  const sameAge = frozen.growth.map((row) => {
    const lead = row.round - 13
    const schedule = {
      kind: 'fixed',
      firstWaitHours: 72,
      roundHours: 168,
      overheadHours: 0,
    }
    const horizonHours = 72 + (lead - 1) * 168 + row.h
    const estimates = byKey(['current_rate', 'historical'], (kind) => {
      const plan = projectRounds(context, frozenFit, {
        horizonHours,
        schedule,
        growth: { kind },
      })
      assert.equal(plan.error, undefined)
      const point = plan.rows.at(-1)
      assert.equal(point.round, lead)
      assert.equal(point.activeMs, row.h * hour)
      const predicted = Number(point.level)
      assert.equal(
        predicted,
        row.predicted[kind === 'current_rate' ? 'resetRate' : 'historical'],
      )
      return Math.abs(predicted - row.actual)
    })
    return { round: row.round, h: row.h, errors: estimates }
  })
  const edgeEstimate = estimateRate(
    { observations: edgePast.obs, events: edgePast.known },
    edgePast.asOf,
    { through: last },
  )
  const edgeLevel = Number(
    projectForecast(edgeEstimate, { kind: 'hours', hours: edgeHours })
      .estimatedLevel,
  )
  const synthetic24h = byKey(Object.keys(report.synthetic24h), (name) => {
    const previous = report.synthetic24h[name]
    const released = stress(name, true).AUTO
    assert.equal(released, previous.shortIntervalGuard)
    return {
      released,
      previous: previous.AUTO,
      unguarded: previous.lastInterval,
    }
  })
  const evaluation = {
    sourceSha256: report.fixtureSha256,
    cutoff,
    observations: full.obs.length,
    rounds: cycles.length,
    fixed,
    measured,
    synthetic24h,
    edge: {
      actual: actualEdge,
      level: edgeLevel,
      error: Math.abs(edgeLevel - actualEdge),
      previousError: edge.results.AUTO.error,
    },
    sameAge: {
      trainingObservations: frozen.visible,
      compatibleCompletedRounds: frozen.sourceRounds,
      methods: byKey(['current_rate', 'historical'], (m) => stats(sameAge, m)),
    },
  }
  await writeFile(
    values.production,
    await format(JSON.stringify(evaluation), { parser: 'json' }),
  )
}
