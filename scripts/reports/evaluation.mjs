import { importDomain } from '../import-domain.mjs'

const { cube, integerCubeRoot } = await importDomain('power')
const { HOUR, DAY } = await importDomain('time')
const { historyAt, timeline, compareOrder } = await importDomain('timeline')
const { through, stamp } = await importDomain('validation/evidence')
const { estimate, project, defaults } = await importDomain('forecast')
const { targets } = await importDomain('validation')

export const policy = {
  horizonsHours: [12, 24, 48],
  maxBracketHours: 24,
  etaLevelStep: '1000000',
  modes: [
    'AUTO',
    'AUTO_BASELINE',
    'LATEST_ADJACENT',
    'UNIMODAL_TAIL',
    'RECENT',
    'SEGMENT_AVG',
    'HISTORICAL',
  ],
}
export const horizons = [...policy.horizonsHours, 'ETA']
// Frozen 2026-12-09 comparison. No fitted author coefficients from later observations.
const guarded = { authorPrior: false, useAbc: false, enforceGrowthFloor: false }
const bands = ['<1M', '1–5M', '5–10M', '≥10M']
function levelBand(level) {
  const n = BigInt(level)
  return bands[n < 1000000n ? 0 : n < 5000000n ? 1 : n < 10000000n ? 2 : 3]
}

function timed(raw, at, left, right) {
  const exact = left === right
  return {
    status: exact ? 'exact' : 'interpolated',
    leftId: left.id,
    rightId: right.id,
    bracketHours: (right.at - left.at) / HOUR,
    actualAt: at,
    actualPowerRaw: String(raw),
    actualLevel: String(integerCubeRoot(raw)),
  }
}

/** Fixed horizons use the last reading at that time. ETA uses the first
 * qualifying crossing, even if another change follows it at the same time. */
export function reference(line, index, horizon, events = []) {
  const start = line.points[index]
  const eta = horizon === 'ETA'
  const to = eta ? Infinity : start.at + horizon * HOUR
  const targetLevel = eta ? targets(start.level).targets[0].level : undefined
  const goal = eta ? cube(BigInt(targetLevel)) : undefined
  const skip = (status) => ({ status, targetLevel })
  const changeKnown = events.some((event) => {
    const at = stamp(event)
    return (
      at <= line.asOf &&
      at <= to &&
      (at > start.at || (at === start.at && compareOrder(event, start) > 0))
    )
  })
  const players = new Set()
  function identify(point) {
    if (point.observation?.playerId) players.add(point.observation.playerId)
    return players.size <= 1
  }
  if (line.mixedPlayers) {
    for (let i = 0; i <= index; i++)
      if (!identify(line.points[i])) return skip('conditions_changed')
  }
  let left = start
  for (let i = index + 1; i < line.points.length; i++) {
    const next = line.points[i]
    if (line.mixedPlayers && !identify(next)) return skip('conditions_changed')
    if (
      next.segment !== start.segment ||
      next.round !== start.round ||
      next.uncertain ||
      start.uncertain
    ) {
      return skip(
        changeKnown || start.uncertain || next.at <= to ? 'conditions_changed' : 'no_followup',
      )
    }
    if (next.at === to && line.points[i + 1]?.at !== to)
      return timed(next.power, to, next, next)
    if (eta ? next.power >= goal : next.at > to) {
      const span = next.at - left.at
      if (span <= 0 || span > DAY) return skip('wide_bracket')
      const delta = next.power - left.power
      if (!eta) {
        const raw = left.power + (delta * BigInt(to - left.at)) / BigInt(span)
        return timed(raw, to, left, next)
      }
      // A reading exactly on the threshold only bounds the first crossing.
      return {
        status: 'interpolated',
        targetLevel,
        leftId: left.id,
        rightId: next.id,
        bracketHours: span / HOUR,
        actualAt: left.at + Number(((goal - left.power) * BigInt(span)) / delta),
      }
    }
    left = next
  }
  return skip(
    changeKnown || (!events.length && line.environmentChanged)
      ? 'conditions_changed'
      : 'no_followup',
  )
}

// Current TXT files have no first-entry timestamps. Simulate acquisition at
// event time and cut again by source position, even for same-minute readings.
export function* prefixes(data, asOf) {
  const known = historyAt(data, asOf)
  const initial = (fact) => fact.revisions?.[0]?.row ?? fact
  const revised = known.observations.some((row) => row.revisions?.length)
  const full = timeline(
    revised ? { ...known, observations: known.observations.map(initial) } : known,
    asOf,
  )
  const revisedStarts = revised
    ? new Set(
        timeline(known, asOf)
          .points.filter(
            (point, index, all) => index > 0 && point.segment !== all[index - 1].segment,
          )
          .map((p) => p.id),
      )
    : undefined
  const incomplete = [...data.observations, ...data.events].filter(
    (r) => !r.revisions?.length && r.editedAt !== undefined,
  )
  for (const [index, point] of full.points.entries()) {
    const snapshot = historyAt(data, point.at)
    const bounded = through(snapshot, point)
    const line = timeline(bounded, point.at)
    const missing =
      incomplete.some(
        (r) =>
          r.editedAt > point.at && (r.firstKnownAt === undefined || r.firstKnownAt <= point.at),
      ) ||
      data.deletions.some(
        (d) => !d.row && (d.deletedAt === undefined || d.deletedAt > point.at),
      )
    const failure =
      line.latest?.id !== point.id
        ? 'unreplayable_origin'
        : missing
          ? 'unreplayable_history'
          : undefined
    const start = line.latest?.id === point.id ? line.latest : point
    const info = {
      originId: start.id,
      originAt: start.at,
      originLevel: start.level,
      levelBand: levelBand(start.level),
      round: start.round,
      environmentKey: start.environment,
    }
    // Retain the frozen time and level of every training record. A corrected
    // timestamp cannot turn a fitting point into its own independent test.
    let evidence = full
    let originIndex = index
    let identityChanged = false
    let boundary
    if (revised && !failure) {
      const used = new Map(bounded.observations.map((row) => [row.id, row]))
      const observations = known.observations.map((row) => {
        const before = used.get(row.id)
        if (before?.playerId && row.playerId && before.playerId !== row.playerId)
          identityChanged = true
        if (
          before &&
          (row.time.timestamp > point.at ||
            (row.time.timestamp === point.at && compareOrder(row, point) > 0)) &&
          (row.level === '1' ||
            BigInt(row.level) < BigInt(start.level) ||
            revisedStarts.has(row.id)) &&
          (!boundary ||
            stamp(row) < stamp(boundary) ||
            (stamp(row) === stamp(boundary) && compareOrder(row, boundary) < 0))
        ) {
          boundary = row
        }
        return before ?? row
      })
      evidence = timeline({ ...known, observations }, asOf)
      originIndex = evidence.points.findIndex((p) => p.id === point.id)
    }
    yield {
      info,
      line,
      failure,
      events: bounded.events,
      followup: (horizon) => {
        const changed = { status: 'conditions_changed' }
        if (identityChanged || originIndex < 0) return changed
        const result = reference(evidence, originIndex, horizon, known.events)
        if (!boundary) return result
        // A displaced input is never independent evidence. Its new place
        // can still mark a reset, observed decrease or environment change.
        const last = result.rightId && evidence.points.find((p) => p.id === result.rightId)
        if (last) {
          if (
            stamp(boundary) < last.at ||
            (stamp(boundary) === last.at && compareOrder(boundary, last) <= 0)
          )
            return changed
        } else if (horizon === 'ETA' || stamp(boundary) <= start.at + horizon * HOUR)
          return changed
        return result
      },
    }
  }
}

export function fitMode(line, mode, windowHours = defaults.windowHours) {
  return estimate(line, { ...guarded, mode, windowHours })
}

export function prediction(fit, info, horizon) {
  const eta = horizon === 'ETA'
  const targetLevel = eta ? targets(info.originLevel).targets[0].level : undefined
  const query = eta ? { kind: 'level', level: targetLevel } : { kind: 'hours', hours: horizon }
  const result = fit ? project(fit, query) : undefined
  const details = { horizon, targetLevel, modelId: result?.model, sampleIds: result?.ids ?? [] }
  if (result?.at === undefined) return details
  if (eta) {
    const delta = cube(BigInt(targetLevel)) - cube(BigInt(info.originLevel))
    // Preserve unrounded hours for comparing errors. Published ETA receipts
    // independently retain the first qualifying integer millisecond.
    const predictedHours = fit.slope
      ? (result.at - info.originAt) / HOUR
      : (Number(delta) / 1e18 / result.rate) * 24
    return { ...details, predictedHours }
  }
  return { ...details, predictedLevel: result.level, predictedRaw: String(result.continuous) }
}

export function score(info, mode, predicted, ref, failure, integerPower = false) {
  const row = { ...info, mode, ...predicted }
  if (failure) return { ...row, status: failure }
  if (ref.actualAt === undefined) return { ...row, status: ref.status }
  if (predicted.predictedLevel === undefined && predicted.predictedHours === undefined)
    return { ...row, status: 'no_prediction' }
  const { leftId, rightId, bracketHours, status } = ref
  const evidence = { ...row, status, leftId, rightId, bracketHours }
  if (predicted.horizon === 'ETA')
    return {
      ...evidence,
      errorEtaHours: Math.abs(predicted.predictedHours - (ref.actualAt - info.originAt) / HOUR),
    }
  const powerError = integerPower
    ? cube(BigInt(predicted.predictedLevel)) - cube(BigInt(ref.actualLevel))
    : BigInt(predicted.predictedRaw) - BigInt(ref.actualPowerRaw)
  const aa = 10n ** 18n
  const errorPowerAa = Math.abs(Number(powerError / aa) + Number(powerError % aa) / 1e18)
  const errorLevel = Math.abs(
    Number(BigInt(predicted.predictedLevel) - BigInt(ref.actualLevel)),
  )
  if (!Number.isFinite(errorLevel) || !Number.isFinite(errorPowerAa))
    return { ...row, status: 'numeric_range' }
  return { ...evidence, errorLevel, errorPowerAa }
}

export function evaluations(history, asOf) {
  const rows = []
  for (const { info, line, failure, followup } of prefixes(history, asOf)) {
    const issued = policy.modes.map((mode) => {
      const fit = failure ? undefined : fitMode(line, mode)
      return { mode, results: horizons.map((h) => prediction(fit, info, h)) }
    })
    const refs = horizons.map(followup)
    for (const { mode, results } of issued)
      results.forEach((p, i) => rows.push(score(info, mode, p, refs[i], failure)))
  }
  return rows
}

export function scored(row) {
  return row.status === 'exact' || row.status === 'interpolated'
}

export function mean(values) {
  if (!values.length) return null
  return values.reduce((m, v, i) => m + (v - m) / (i + 1), 0)
}

export function counts(items) {
  return Object.fromEntries(
    Object.entries(Object.groupBy(items, (v) => v)).map(([key, group]) => [key, group.length]),
  )
}
export function coverage(rows) {
  const n = rows.filter(scored).length
  return {
    candidates: rows.length,
    scored: n,
    coverage: rows.length ? n / rows.length : 0,
    reasons: counts(rows.map((r) => r.status)),
  }
}
function metrics(rows) {
  const mae = (key) =>
    mean(rows.filter((r) => r[key] !== undefined).map((r) => Math.abs(r[key])))
  return {
    ...coverage(rows),
    maeLevel: mae('errorLevel'),
    maePowerAa: mae('errorPowerAa'),
    maeEtaHours: mae('errorEtaHours'),
  }
}

export function backtest(history, asOf) {
  const rows = evaluations(history, asOf)
  const summary = horizons.flatMap((horizon) =>
    policy.modes.map((mode) => {
      const subset = rows.filter((r) => r.horizon === horizon && r.mode === mode)
      const levelBands = Object.fromEntries(
        bands.map((band) => [band, metrics(subset.filter((r) => r.levelBand === band))]),
      )
      return { mode, horizon, ...metrics(subset), levelBands }
    }),
  )
  for (const horizon of horizons) {
    const pick = (mode) =>
      rows.filter((r) => r.horizon === horizon && r.mode === mode && scored(r))
    const recent = pick('RECENT'),
      avg = pick('SEGMENT_AVG')
    const ids = new Set(recent.map((r) => r.originId)).intersection(
      new Set(avg.map((r) => r.originId)),
    )
    const common = (r) => ids.has(r.originId)
    for (const series of summary.filter((s) => s.horizon === horizon)) {
      if (series.mode === 'RECENT') series.commonOrigins = metrics(recent.filter(common))
      if (series.mode === 'SEGMENT_AVG') series.commonOrigins = metrics(avg.filter(common))
    }
  }
  // All exported strings are generated IDs, model constants or validated decimal strings.
  const header =
    'originId,originAt,originLevel,levelBand,mode,modelId,horizon,targetLevel,status,leftId,rightId,bracketHours,errorLevel,errorPowerAa,errorEtaHours'
  const fields = header.split(',')
  const csv =
    [header, ...rows.map((row) => fields.map((k) => row[k]).join(','))].join('\n') + '\n'
  return { csv, report: { settings: defaults, policy, summary } }
}
