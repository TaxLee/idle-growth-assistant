import { createHash } from 'node:crypto'
import { importDomain } from '../import-domain.mjs'
import { counts, horizons, reference, scored } from '../reports/evaluation.mjs'
const { timeline } = await importDomain('timeline')
const { train } = await importDomain('forecastFits')
const { estimate, project } = await importDomain('forecast')
const { targets } = await importDomain('validation')

const heldOutAt = Date.parse('2026-11-12T15:57:00+08:00')
const mean = (errors) =>
  errors.length ? errors.reduce((sum, d) => sum + d, 0) / errors.length : null
const sample = ({ at, level }) => ({ at, level })

// Published December 10 retrospective.frozenTraining{Bands,RealmBands}.
// Rename to bands and realmBands, sort object keys, retain array order.
function verifyPrefix({ bands, realmBands }) {
  const canonical = JSON.stringify({ bands, realmBands }, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  )
  const trainingSha256 = createHash('sha256').update(canonical).digest('hex')
  if (trainingSha256 !== '7072666018a93a4cbeeb70b8be87ee2cc61c9cfdbc3102d513dab99dbac0057f')
    throw Error('11 月 12 日截点前的拟合与发布的留出报告不一致。')
  return {
    trainingSha256,
    trainingBands: bands.length + Object.values(realmBands).flat().length,
  }
}

function summarize(rows) {
  const common = rows.filter((r) => r.mixed != null && r.local != null)
  const summary = {}
  for (const model of ['mixed', 'local', 'single']) {
    const valid = rows.filter((r) => r[model] != null)
    const unscored = rows.filter((r) => r[model] == null)
    const exact = valid.filter((r) => r.status === 'exact').length
    summary[model] = {
      issued: rows.filter((r) => r.issued.includes(model)).length,
      scored: valid.length,
      exact,
      interpolated: valid.length - exact,
      unscored: counts(unscored.map((r) => (scored(r) ? 'no_prediction' : r.status))),
      mae: mean(valid.map((r) => r[model])),
    }
  }
  summary.paired = {
    scored: common.length,
    mixedMae: mean(common.map((r) => r.mixed)),
    localMae: mean(common.map((r) => r.local)),
  }
  return summary
}

function score(fits, line, index, horizon) {
  const eta = horizon === 'ETA'
  const query = eta
    ? { kind: 'level', level: targets(line.points[index].level).targets[0].level }
    : { kind: 'hours', hours: horizon }
  const predictions = Object.entries(fits)
    .map(([model, fit]) => [model, project(fit, query)])
    .filter(([, p]) => p.at !== undefined)
  const ref = reference(line, index, horizon)
  const result = { status: ref.status, issued: predictions.map(([model]) => model) }
  if (scored(ref)) {
    for (const [model, p] of predictions) {
      result[model] = eta
        ? Math.abs(p.at - ref.actualAt)
        : Math.abs(Number(p.level) - Number(ref.actualLevel))
    }
  }
  return result
}

/** Recreate the December 10 policy, before ABC and the later growth floor.
 * Build all estimates before looking at subsequent levels or timestamps.
 * The TXT contains observations only; the date-only realm fact is shared. */
export function replay(history, line) {
  const prefix = timeline(history, heldOutAt - 1)
  const policy = { authorPrior: train(prefix), useAbc: false, enforceGrowthFloor: false }
  const frozen = verifyPrefix(policy.authorPrior)
  const available = { ...history, observations: prefix.points.map((p) => p.observation) }
  const scores = Object.fromEntries(horizons.map((h) => [h, []]))
  const errors = []
  let best = null
  for (let index = prefix.points.length; index < line.points.length; index++) {
    const point = line.points[index]
    available.observations.push(point.observation)
    const visible = timeline(available, point.at)
    const single = timeline({ ...available, observations: [point.observation] }, point.at)
    const fits = {
      mixed: estimate(visible, policy),
      local: estimate(visible, { ...policy, authorPrior: false }),
      single: estimate(single, policy),
    }
    for (const horizon of horizons) scores[horizon].push(score(fits, line, index, horizon))
    const next = line.points[index + 1]
    if (
      !next ||
      next.segment !== point.segment ||
      point.uncertain ||
      next.uncertain ||
      next.power <= point.power ||
      next.at <= point.at
    )
      continue
    const { at } = project(fits.mixed, { kind: 'level', level: next.level })
    if (at === undefined) continue
    const errorMs = Math.abs(at - next.at)
    errors.push(errorMs)
    if (!best || errorMs < best.errorMs)
      best = { origin: sample(point), target: sample(next), predictedAt: at, errorMs }
  }
  if (!best || best.errorMs !== 75792 || best.predictedAt !== 1794761415792)
    throw Error('相邻实测案例与发布值不符。')
  return {
    firstAt: heldOutAt,
    trainingRows: prefix.points.length,
    ...frozen,
    origins: line.points.length - prefix.points.length,
    rounds: line.rounds.length - prefix.rounds.length,
    adjacent: { scored: errors.length, meanErrorMs: Math.round(mean(errors)), best },
    horizons: Object.fromEntries(
      horizons.map((h) => [h, { unit: h === 'ETA' ? 'ms' : 'level', ...summarize(scores[h]) }]),
    ),
  }
}
