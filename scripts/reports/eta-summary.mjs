import { importDomain } from '../import-domain.mjs'
const { models, filterReport } = await importDomain('validation')
const { summarize } = await importDomain('validation/summary')

export const mean = (values) =>
  values.length ? values.reduce((a, b) => a + b, 0) / values.length : null

// Each comparison has its own intersection. The models with fewer finite
// predictions must not silently discard harder cases in unrelated pairs.
const comparisons = [
  ['M0', 'M1'],
  ['M2', 'M1'],
  ['M3', 'M1'],
  ['M4', 'M1'],
  ['M3', 'M0'],
  ['M4', 'M2'],
  ['M4', 'M3'],
]
function paired(rows) {
  return comparisons.map(([model, reference]) => {
    const left = models.indexOf(model),
      right = models.indexOf(reference)
    const differences = [],
      own = [],
      other = [],
      changedDelta = []
    const changedOrigins = new Set()
    let won = 0,
      tied = 0,
      lost = 0
    for (const row of rows) {
      const a = row.scores[left],
        b = row.scores[right]
      if (a.errorMs === null || b.errorMs === null) continue
      own.push(Math.abs(a.errorMs))
      other.push(Math.abs(b.errorMs))
      const diff = Math.abs(a.errorMs) - Math.abs(b.errorMs)
      differences.push(diff)
      if (a.eta !== b.eta) {
        changedOrigins.add(row.origin)
        changedDelta.push(diff)
      }
      if (diff < 0) won++
      else if (diff > 0) lost++
      else tied++
    }
    return {
      model,
      reference,
      count: differences.length,
      changed: changedDelta.length,
      changedDeltaMs: mean(changedDelta),
      changedOrigins: changedOrigins.size,
      won,
      tied,
      lost,
      maeMs: mean(own),
      referenceMs: mean(other),
      deltaMs: mean(differences),
    }
  })
}
function timedLevels(origins) {
  const levels = origins.flatMap((o) => o.levels)
  return ['下一条', 6, 12, 24].flatMap((hours) =>
    ['实测', '神力插值'].map((basis) => {
      const group = levels.filter((l) => l.hours === hours && l.status === basis)
      return {
        hours,
        basis,
        models: models.map((model, i) => {
          const errors = group.flatMap((l) =>
            l.scores[i].error === null ? [] : [Math.abs(Number(l.scores[i].error))],
          )
          return { model, count: errors.length, mae: mean(errors) }
        }),
      }
    }),
  )
}

export function heldOut(history) {
  // Single-goal post-reset readings with a following measured level in the
  // same segment. Only the published holdout uses a fixed round number.
  const sample = filterReport(history, { round: 17, target: 1 }).origins.filter(
    (o) => o.level !== '1' && o.levels[0].actual !== null,
  )
  return { baseline: summarize(sample).all, heldLevels: timedLevels(sample) }
}

export function diagnostics({ origins, summary }) {
  const rows = origins.flatMap((o) => o.targets)
  const calibrated = origins.filter((o) => o.calibration.factor !== null)
  const rounds = new Set(calibrated.map((o) => o.round))
  return {
    all: summary.all,
    common: summary.common,
    paired: paired(rows),
    player: summary.player,
    playerPaired: paired(rows.filter((r) => r.player)),
    milestonePairs: summary.milestones.map(({ rank }) =>
      paired(rows.filter((r) => r.rank === rank)),
    ),
    milestones: summary.milestones.map((m) => m.all),
    first: paired(calibrated.flatMap((o) => o.targets)),
    calibratedRounds: paired(rows.filter((r) => rounds.has(r.round))),
    byRound: summary.byRound.map(({ round, all }) => ({
      paired: paired(rows.filter((r) => r.round === round)),
      round,
      models: all,
    })),
    byEvidence: ['实测命中', '神力插值'].map((basis) => {
      const subset = origins.map((o) => ({
        ...o,
        targets: o.targets.filter((t) => t.basis === basis),
      }))
      return { basis, models: summarize(subset).all }
    }),
    levels: timedLevels(origins),
  }
}

// Preserve the established CLI key order for deterministic comparisons.
export function historyJson({ format, mode, version, asOf, origins }) {
  const items = origins.map(
    ({ origin, round, at, issued, level, targets, levels, ...details }) => ({
      origin,
      round,
      at,
      issued,
      level,
      ...details,
      targets: targets.map(
        ({ origin, round, level, rank, player, bracket, basis, usable, scores }) => ({
          origin,
          round,
          level,
          rank,
          player,
          bracket,
          basis,
          usable,
          scores,
        }),
      ),
      levels: levels.map(({ hours, when, status, actual, scores }) => ({
        hours,
        when,
        status,
        actual,
        scores,
      })),
    }),
  )
  return JSON.stringify({ format, mode, version, asOf, origins: items }, null, 2) + '\n'
}
