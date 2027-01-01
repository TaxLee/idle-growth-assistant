import { importDomain } from '../import-domain.mjs'
import {
  counts,
  coverage,
  fitMode,
  horizons,
  policy,
  prediction,
  prefixes,
  reference,
  score,
  scored,
} from './evaluation.mjs'
const { HOUR, formatLocal } = await importDomain('time')

const settings = {
  version: 'candidate_windows_v1',
  windows: [12, 24, 48, 'segment'],
  horizons: policy.horizonsHours,
  distanceLimits: [250000, 750000, 1000000],
  minimumRounds: 3,
  minimumAdvantage: 0.05,
}
const ids = ['AUTO', ...settings.windows.flatMap((w) => ['adjacent-' + w, 'recent-' + w])]
function fitCandidates(line) {
  const fits = { AUTO: fitMode(line, 'AUTO') }
  for (const window of settings.windows) {
    const span = window === 'segment' ? Number.MAX_SAFE_INTEGER : window
    const points = line.current.points.filter((p) => line.latest.at - p.at <= span * HOUR)
    fits['adjacent-' + window] = fitMode(
      { ...line, current: { ...line.current, points } },
      'LATEST_ADJACENT',
    )
    fits['recent-' + window] = fitMode(line, 'RECENT', span)
  }
  return fits
}
function group(info, { horizon, targetLevel }) {
  if (horizon !== 'ETA') return 'time-' + horizon + 'h'
  const distance = BigInt(targetLevel) - BigInt(info.originLevel)
  return 'eta-to-' + settings.distanceLimits.find((n) => distance <= n)
}

const mean = (items) =>
  items.length ? items.reduce((total, x) => total + x, 0) / items.length : null
function equalWeight(rows) {
  const rounds = Object.values(Object.groupBy(rows, (row) => row.cycleId))
  const average = (key) => mean(rounds.map((round) => mean(round.map((r) => r[key]))))
  const eta = rows[0]?.horizon === 'ETA'
  return {
    origins: rows.length,
    rounds: rounds.length,
    levelMae: eta ? null : average('errorLevel'),
    powerMaeAa: eta ? null : average('errorPowerAa'),
    etaMaeHours: eta ? average('errorEtaHours') : null,
  }
}
function compare(rows, auto) {
  const paired = [],
    original = [],
    additional = [],
    lost = []
  for (const [i, r] of rows.entries()) {
    if (scored(r) && scored(auto[i])) {
      paired.push(r)
      original.push(auto[i])
    } else if (scored(r)) additional.push(r)
    else if (scored(auto[i])) lost.push(auto[i])
  }
  return {
    ...coverage(rows),
    own: equalWeight(rows.filter(scored)),
    pairedAuto: equalWeight(original),
    pairedModel: equalWeight(paired),
    additional: equalWeight(additional),
    lost: equalWeight(lost),
  }
}

function choose(trials, projections) {
  const fallback = (reason) => ({ mode: 'AUTO', reason })
  const baseline = trials.filter((t) => scored(t.AUTO))
  const rounds = (rows) => new Set(rows.map((t) => t.AUTO.cycleId)).size
  if (!baseline.length) return fallback('没有同组已完成的可评分随访')
  if (rounds(baseline) < settings.minimumRounds) return fallback('共同切点覆盖的完整轮不足')
  const eligible = ids.filter((id) => {
    if (id === 'AUTO') return true
    const p = projections[id]
    if (p.predictedLevel === undefined && p.predictedHours === undefined) return false
    const covered = trials.filter((t) => scored(t[id]))
    return covered.length >= baseline.length && rounds(covered) >= settings.minimumRounds
  })
  if (eligible.length < 2) return fallback('候选取样不足或覆盖低于自动策略')
  const common = baseline.filter((t) => eligible.every((id) => scored(t[id])))
  if (rounds(common) < settings.minimumRounds) return fallback('共同切点覆盖的完整轮不足')
  const order = eligible
    .map((id) => {
      const m = equalWeight(common.map((t) => t[id]))
      return { id, error: m.etaMaeHours ?? m.levelMae }
    })
    .sort((a, b) => a.error - b.error)
  const [best, next] = order
  if (best.id === 'AUTO') return fallback('自动策略的共同切点误差最低或并列')
  if (best.error >= next.error * (1 - settings.minimumAdvantage))
    return fallback('领先幅度未超过冻结门槛')
  return { mode: best.id, reason: '覆盖达标且共同切点的轮等权误差最低' }
}

function measure(projections, info, ref, failure) {
  return Object.fromEntries(
    ids.map((id) => [id, score(info, id, projections[id], ref, failure, true)]),
  )
}

// Store only prefix forecasts. A trial becomes available to choose() when
// both its bracket and the closing reset have been seen in the source order.
// The final evaluation reference never enters this training cache.
function trainer() {
  const pending = new Map()
  const byGroup = new Map()
  const key = (info, bucket) => info.environmentKey + '/' + bucket
  return {
    add(info, bucket, projections) {
      const trials = pending.get(info.cycleId) ?? []
      trials.push({ info, bucket, projections })
      pending.set(info.cycleId, trials)
    },
    close(line, events) {
      for (const round of line.rounds) {
        if (round.end === undefined) continue
        const id = 'cycle:' + round.points[0].id
        const trials = pending.get(id)
        if (!trials) continue
        pending.delete(id)
        if (round.start === undefined || round.declined) continue
        const indices = new Map(line.points.map((p, i) => [p.id, i]))
        for (const { info, bucket, projections } of trials) {
          const index = indices.get(info.originId)
          if (index === undefined) continue
          const ref = reference(line, index, projections.AUTO.horizon, events)
          if (!scored(ref)) continue
          const name = key(info, bucket)
          const rows = byGroup.get(name) ?? []
          rows.push(measure(projections, info, ref))
          byGroup.set(name, rows)
        }
      }
    },
    select(info, bucket, projections) {
      return choose(byGroup.get(key(info, bucket)) ?? [], projections)
    },
  }
}

function asDecision(row, reason) {
  const {
    cycleId,
    environmentKey,
    originId,
    originAt,
    originLevel,
    mode,
    modelId,
    levelBand,
    horizon,
    targetLevel,
    status,
    errorLevel,
    errorPowerAa,
    errorEtaHours,
    leftId,
    rightId,
    bracketHours,
  } = row
  return {
    cycleId,
    environmentKey,
    originId,
    originAt,
    originLevel,
    mode,
    modelId,
    levelBand,
    horizon,
    targetLevel,
    status,
    errorLevel,
    errorPowerAa,
    errorEtaHours,
    leftId,
    rightId,
    bracketHours,
    reason,
  }
}

function cutoffText(asOf, zone) {
  const local = formatLocal(asOf, zone)
  const minutes = (Date.parse(local + 'Z') - asOf) / 60000
  if (!Number.isInteger(minutes)) return new Date(asOf).toISOString()
  const two = (n) => String(n).padStart(2, '0')
  return (
    local +
    (minutes < 0 ? '-' : '+') +
    two(Math.floor(Math.abs(minutes) / 60)) +
    ':' +
    two(Math.abs(minutes) % 60)
  )
}

export function windowStudy(history, asOf) {
  const train = trainer()
  const decisions = []
  const buckets = new Map()
  for (const { line, info, events, failure, followup } of prefixes(history, asOf)) {
    info.cycleId = 'cycle:' + (line.current?.points[0].id ?? info.originId)
    info.environmentKey = JSON.stringify(
      events.filter((e) => e.type !== 'rebirth').map((e) => e.id),
    )
    train.close(line, events)
    const fits = failure ? {} : fitCandidates(line)
    for (const horizon of horizons) {
      const issued = Object.fromEntries(
        ids.map((id) => [id, prediction(fits[id], info, horizon)]),
      )
      const name = group(info, issued.AUTO)
      const { mode, reason } = failure
        ? { mode: 'AUTO', reason: '缺少可回放的旧版本' }
        : train.select(info, name, issued)
      if (!failure) train.add(info, name, issued)
      const trial = measure(issued, info, followup(horizon), failure)
      const decision = asDecision(trial[mode], reason)
      decisions.push(decision)
      const bucket = buckets.get(name) ?? []
      bucket.push({ trial, decision })
      buckets.set(name, bucket)
    }
  }
  const groups = {}
  for (const [name, rows] of buckets) {
    const adaptive = rows.map((r) => r.decision)
    const auto = rows.map((r) => r.trial.AUTO)
    groups[name] = {
      adaptive: compare(adaptive, auto),
      decisions: counts(adaptive.map((r) => r.reason)),
      selected: counts(adaptive.map((r) => r.mode)),
      candidates: Object.fromEntries(
        ids.map((id) => [
          id,
          compare(
            rows.map((r) => r.trial[id]),
            auto,
          ),
        ]),
      ),
    }
  }
  const cutoff = cutoffText(asOf, history.settings.timeZone)
  return {
    report: { cutoff, policy: settings, groups },
    jsonl: decisions.map((d) => JSON.stringify(d)).join('\n') + '\n',
  }
}
