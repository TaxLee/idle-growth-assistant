import assert from 'node:assert/strict'
import console from 'node:console'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath, URL } from 'node:url'
import { parseArgs } from 'node:util'
import { runnerImport } from 'vite'
import { format } from 'prettier'

const root = fileURLToPath(new URL('../', import.meta.url))
const { values } = parseArgs({
  options: {
    legacy: { type: 'string', default: resolve(root, '../rebirth-optimizer') },
    output: { type: 'string' },
    rows: { type: 'boolean' },
  },
})
const files = new Set([
  join(root, 'scripts/backtest-legacy.mjs'),
  join(root, 'package-lock.json'),
])
async function load(base, path) {
  const file = resolve(base, path)
  const { module, dependencies } = await runnerImport(file, {
    root: base,
    configFile: false,
  })
  for (const p of [file, ...dependencies])
    if (!p.includes('node_modules')) files.add(p)
  return module
}
const { previewImport } = await load(root, 'src/import/records.ts')
const { runBacktest, evaluationPolicy: policy } = await load(
  root,
  'src/forecast/backtest.ts',
)
const { estimateRate, projectForecast, defaultForecastSettings } = await load(
  root,
  'src/forecast/predict.ts',
)
const { tailPowerCurve } = await load(root, 'src/forecast/legacy.ts')
const { projectRounds } = await load(root, 'src/forecast/multiRound.ts')
const { historyAt } = await load(root, 'src/domain/timeline.ts')
const { powerFromLevel, integerCubeRoot } = await load(
  root,
  'src/domain/power.ts',
)
const { compareTimed, versionAt } = await load(root, 'src/domain/history.ts')
const legacyRoot = resolve(values.legacy)
const { buildPowerCurveModel, predictPowerAtElapsed } = await load(
  legacyRoot,
  'src/domain/predictor.ts',
)
const { buildRatePowerModel, predictRatePowerAtElapsed } = await load(
  legacyRoot,
  'src/domain/rateModel.ts',
)
const { DEFAULT_SETTINGS } = await load(legacyRoot, 'src/domain/defaults.ts')

const cutoff = Date.parse('2026-12-08T10:02:00+08:00')
const holdoutRound = 14
const frozenRound = 13
const minute = 60_000,
  hour = minute * 60
const horizons = [...policy.horizonsHours, 'ETA']
const maxMinutes = DEFAULT_SETTINGS.analysisHorizonMinutes
const sha = (data) => createHash('sha256').update(data).digest('hex')
const source = await readFile(join(root, 'fixtures/level_history_2026.txt'))
const parsed = await previewImport(source.toString('utf8'), {
  format: 'txt',
  timeZone: 'Asia/Shanghai',
  includeKnownRealmChange: true,
})
assert.ok(!parsed.issues.some((i) => i.severity === 'error'))
const end = historyAt(parsed.observations, parsed.events, cutoff)
const history = { observations: end.obs, events: end.known }
const { cycles, trends, observations } = end.grouping
const points = new Map(observations.map((p) => [p.id, p]))
const roundOf = new Map(
  cycles.flatMap((c, i) => c.observations.map((p) => [p.id, i + 1])),
)
const segmentOf = new Map(
  trends.flatMap((s) => s.observations.map((p) => [p.id, s])),
)
const power = (p) => powerFromLevel(BigInt(p.level))
const levelOf = (raw) => Number(integerCubeRoot(raw))
const outcome = (raw) => ({ raw, level: levelOf(raw) })
const tally = (keys) => {
  const counts = {}
  for (const k of keys) counts[k] = (counts[k] ?? 0) + 1
  return counts
}
const mean = (x) => (x.length ? x.reduce((a, b) => a + b, 0) / x.length : null)
const errorAa = (a, b) => Math.abs(Number(a - b) / 1e18)
const valid = (s) => s === 'exact' || s === 'interpolated'

// All label construction is downstream of the predictions. Eligibility and exclusion
// precedence come directly from the production backtest, even when AUTO abstains.
function atTime(rows, at) {
  const left = rows.findLast((p) => p.time.timestamp <= at)
  if (left?.time.timestamp === at)
    return { status: 'exact', raw: power(left), left, right: left }
  const right = rows.find((p) => p.time.timestamp > at)
  if (!left || !right) return { status: 'no_followup' }
  const span = right.time.timestamp - left.time.timestamp
  if (span > policy.maxBracketHours * hour) return { status: 'wide_bracket' }
  const raw =
    power(left) +
    ((power(right) - power(left)) * BigInt(at - left.time.timestamp)) /
      BigInt(span)
  return { status: 'interpolated', raw, left, right }
}
function gradeLabel(row) {
  if (!valid(row.status) && row.status !== 'no_prediction')
    return { status: row.status }
  const segment = segmentOf.get(row.originId)
  if (row.horizon !== 'ETA')
    return atTime(segment.observations, row.originAt + row.horizon * hour)
  const target = powerFromLevel(BigInt(row.targetLevel))
  const finalPoint = points.get(row.originId)
  const origin = versionAt(finalPoint, row.originAt) ?? finalPoint
  const follow = segment.observations.filter(
    (p) => compareTimed(p, origin) >= 0,
  )
  const index = follow.findIndex((p) => power(p) >= target)
  assert.ok(index >= 1)
  const left = follow[index - 1],
    right = follow[index]
  const span = right.time.timestamp - left.time.timestamp
  assert.ok(span > 0 && span <= policy.maxBracketHours * hour)
  const at =
    left.time.timestamp +
    Number(
      (BigInt(span) * (target - power(left))) / (power(right) - power(left)),
    )
  return {
    status: 'interpolated',
    eta: (at - row.originAt) / hour,
    left,
    right,
  }
}

function legacyFit(rows) {
  // Origin of the elapsed axis is the first valid segment observation. This avoids
  // inserting the sibling's synthetic zero across an unknown environmental boundary.
  if (rows.length < 2) return
  const start = rows[0].time.timestamp
  const snapshots = rows.map((p) => ({
    capturedAt: p.time.timestamp,
    divinePower: Number(power(p)),
  }))
  const curve = buildPowerCurveModel(snapshots, start)
  if (!curve.canPredict) return
  const rate = buildRatePowerModel(curve)
  return {
    start,
    trend: rate.trend,
    adjacent: (t) => predictPowerAtElapsed(curve, t, maxMinutes),
    unimodal: (t) => predictRatePowerAtElapsed(rate, t),
    stops:
      rate.trend === 'deceleration-confirmed' &&
      rate.tailRateSlopePerMinuteSquared < 0,
  }
}
function legacyProjection(fit, method, start, horizon, target) {
  if (!fit) return { reason: 'insufficient_segment_points' }
  const elapsed = (start - fit.start) / minute
  const predict = (ahead) => fit[method](elapsed + ahead)
  if (horizon !== 'ETA') {
    const p = predict(horizon * 60)
    return p.ok ? outcome(BigInt(Math.floor(p.value))) : { reason: p.reason }
  }
  // Monotone forward curves, including a possible plateau. Earliest crossing
  // within the old app's default forward window, never a fitted inverse of labels.
  const atLimit = predict(maxMinutes)
  if (!atLimit.ok) return { reason: atLimit.reason }
  if (atLimit.value < target)
    return {
      reason:
        method === 'unimodal' && fit.stops
          ? 'no_crossing_in_window_decelerating'
          : 'no_crossing_in_window',
    }
  let lo = 0,
    hi = maxMinutes
  for (let i = 0; i < 52; i++) {
    const mid = (lo + hi) / 2
    if (predict(mid).value >= target) hi = mid
    else lo = mid
  }
  return { eta: hi / 60 }
}

const modes = {
  auto: 'AUTO_BASELINE',
  adjacent: 'LATEST_ADJACENT',
  unimodal: 'UNIMODAL_TAIL',
}
const official = runBacktest(history, Object.values(modes))
const upstream = official.filter((r) => r.mode === modes.auto)
const officialByMode = Map.groupBy(official, (r) => r.mode)
const referenceRows = Object.fromEntries(
  Object.entries(modes).map(([key, mode]) => [
    key,
    new Map(
      officialByMode.get(mode).map((r) => [r.originId + '/' + r.horizon, r]),
    ),
  ]),
)
const portChecks = { adjacent: [], unimodal: [] }
const methods = ['auto', 'adjacent', 'unimodal']
const rows = []
const byOrigin = Map.groupBy(upstream, (r) => r.originId)
for (const [id, references] of byOrigin) {
  const start = references[0].originAt
  const finalPoint = points.get(id)
  const pos = versionAt(finalPoint, start) ?? finalPoint
  const past = historyAt(history.observations, history.events, start, pos)
  const prefix = { observations: past.obs, events: past.known }
  const anchor = past.grouping.observations.at(-1)
  const segment = past.grouping.trends.at(-1)
  const estimates = Object.fromEntries(
    Object.entries(modes).map(([m, mode]) => [
      m,
      estimateRate(prefix, start, { through: pos, mode }),
    ]),
  )
  const usable =
    anchor?.id === id && !segment.uncertain && !past.context.uncertain
  const fit = usable && legacyFit(segment.observations)
  const step = BigInt(policy.etaLevelStep)
  const targetLevel = (
    (BigInt(anchor?.level ?? pos.level) / step + 1n) *
    step
  ).toString()
  for (const ref of references) {
    const h = ref.horizon
    const goal =
      h === 'ETA'
        ? { kind: 'level', level: targetLevel }
        : { kind: 'hours', hours: h }
    const predictions = Object.fromEntries(
      methods.map((m) => {
        const p = projectForecast(estimates[m], goal)
        if (h === 'ETA')
          return [
            m,
            {
              eta: p.etaHours,
              reason: p.unreachable ? 'unreachable' : 'no_prediction',
            },
          ]
        return [
          m,
          p.estimatedPowerRaw !== undefined
            ? {
                raw: BigInt(p.estimatedPowerRaw),
                level: Number(p.estimatedLevel),
              }
            : { reason: 'no_prediction' },
        ]
      }),
    )
    const target =
      h === 'ETA' ? Number(powerFromLevel(BigInt(targetLevel))) : undefined
    for (const m of ['adjacent', 'unimodal']) {
      const old = legacyProjection(fit, m, start, h, target)
      const p = predictions[m]
      const current = h === 'ETA' ? p.eta : p.level
      const original = h === 'ETA' ? old.eta : old.level
      const both = original !== undefined && current !== undefined
      const diff = both ? Math.abs(original - current) : undefined
      portChecks[m].push({
        horizon: h,
        id,
        diff,
        mismatch: (current === undefined) !== (original === undefined),
        old: original,
        current,
        powerDeltaAa: both && h !== 'ETA' ? errorAa(old.raw, p.raw) : undefined,
      })
    }
    const label = gradeLabel(ref)
    if (ref.status === 'no_prediction' || valid(ref.status))
      assert.ok(valid(label.status))
    const results = {}
    for (const [name, p] of Object.entries(predictions)) {
      if (!valid(label.status)) results[name] = { status: label.status }
      else if (p.eta === undefined && p.raw === undefined)
        results[name] = { status: p.reason }
      else if (h === 'ETA')
        results[name] = {
          status: label.status,
          prediction: p.eta,
          error: Math.abs(p.eta - label.eta),
        }
      else
        results[name] = {
          status: label.status,
          prediction: p.level,
          error: Math.abs(p.level - levelOf(label.raw)),
          errorAa: errorAa(p.raw, label.raw),
        }
    }
    // Independently reconstruct every scored target and compare the normal public
    // prediction paths with the production backtest, including its revision gates.
    for (const m of methods) {
      const officialRow = referenceRows[m].get(id + '/' + h)
      const result = results[m]
      assert.equal(
        result.status === 'unreachable' ? 'no_prediction' : result.status,
        officialRow.status,
      )
      if (valid(officialRow.status)) {
        assert.equal(officialRow.leftId, label.left.id)
        assert.equal(officialRow.rightId, label.right.id)
        assert.ok(
          Math.abs(
            result.error -
              (officialRow.errorLevel ?? officialRow.errorEtaHours),
          ) < 1e-8,
        )
        if (h !== 'ETA')
          assert.ok(Math.abs(result.errorAa - officialRow.errorPowerAa) < 1e-8)
      }
    }
    rows.push({
      round: roundOf.get(id),
      id,
      start,
      horizon: h,
      sourceLine: pos.sourceLine,
      originLevel: ref.originLevel,
      band: ref.levelBand,
      autoModel: estimates.auto.modelId,
      trend: fit?.trend,
      negativeTail: estimates.unimodal.slopeAaPerDaySquared < 0,
      label: label.status,
      actual: label.raw === undefined ? label.eta : levelOf(label.raw),
      leftLine: label.left?.sourceLine,
      rightLine: label.right?.sourceLine,
      left: label.left?.id,
      right: label.right?.id,
      targetLevel: ref.targetLevel,
      results,
    })
  }
}

function summarize(group, models) {
  return Object.fromEntries(
    models.map((m) => {
      const available = group
        .map((row) => row.results[m])
        .filter((p) => valid(p.status))
      return [
        m,
        {
          n: available.length,
          mae: mean(available.map((p) => p.error)),
          maeAa: mean(
            available.flatMap((p) =>
              p.errorAa === undefined ? [] : [p.errorAa],
            ),
          ),
        },
      ]
    }),
  )
}
function reportHorizon(group) {
  const paired = (models) =>
    group.filter((row) => models.every((m) => valid(row.results[m].status)))
  const joint = paired(methods)
  return {
    origins: group.length,
    labels: tally(group.map((r) => r.label)),
    status: Object.fromEntries(
      methods.map((m) => [m, tally(group.map((r) => r.results[m].status))]),
    ),
    scoredCoverage: Object.fromEntries(
      methods.map((m) => [m, paired([m]).length / group.length]),
    ),
    commonCoverage: joint.length / group.length,
    own: summarize(group, methods),
    common: summarize(joint, methods),
    vsAuto: Object.fromEntries(
      methods
        .filter((m) => m !== 'auto')
        .map((m) => {
          const models = ['auto', m]
          return [m, summarize(paired(models), models)]
        }),
    ),
  }
}
const portParity = Object.fromEntries(
  Object.entries(portChecks).map(([m, checks]) => [
    m,
    Object.fromEntries(
      horizons.map((h) => {
        const sample = checks.filter((r) => r.horizon === h)
        const both = sample.filter((r) => r.diff !== undefined)
        return [
          h,
          {
            attempted: sample.length,
            both: both.length,
            availabilityMismatches: sample.filter((r) => r.mismatch).length,
            maxDifference: Math.max(0, ...both.map((r) => r.diff)),
            maxPowerDifferenceAa:
              h === 'ETA'
                ? null
                : Math.max(0, ...both.map((r) => r.powerDeltaAa)),
            largeDifferences: sample
              .filter(
                (r) => r.mismatch || r.diff > (h === 'ETA' ? 1 / hour : 0),
              )
              .map(({ id, old, current }) => ({
                sourceLine: points.get(id).sourceLine,
                old,
                current,
              })),
          },
        ]
      }),
    ),
  ]),
)
const sections = {
  development: rows.filter((r) => r.round < holdoutRound),
  holdout: rows.filter((r) => r.round >= holdoutRound),
  all: rows,
}
const within = Object.fromEntries(
  Object.entries(sections).map(([name, group]) => [
    name,
    Object.fromEntries(
      horizons.map((h) => [
        h,
        reportHorizon(group.filter((r) => r.horizon === h)),
      ]),
    ),
  ]),
)

// One predeclared trigger in round 13. No target round or future duration is
// accepted by this fit. Only the scoring loop below sees the four held-out rounds.
function freezeRounds(past) {
  const current = past.grouping.cycles.at(-1)
  const segment = past.grouping.segments.at(-1)
  const completed = past.grouping.cycles.filter(
    (c) =>
      c.status === 'completed' &&
      c.startTime !== undefined &&
      c.endTime <= past.asOf &&
      c.observations[0].level === '1' &&
      c.observations.length >= 2 &&
      past.grouping.segments.some(
        (s) =>
          s.cycleId === c.id &&
          !s.uncertain &&
          s.observations.length === c.observations.length &&
          JSON.stringify(s.eventIds) === JSON.stringify(segment.eventIds),
      ),
  )
  assert.ok(completed.length >= 2 && !segment.uncertain)
  const previous = completed.at(-1)
  const fit = legacyFit(previous.observations)
  const durations = completed
    .map((c) => c.endTime - c.startTime)
    .sort((a, b) => a - b)
  const duration =
    (durations[Math.floor((durations.length - 1) / 2)] +
      durations[Math.floor(durations.length / 2)]) /
    2
  const localAuto = estimateRate(
    { observations: past.obs, events: past.known },
    past.asOf,
    { mode: modes.auto },
  )
  assert.ok(localAuto.rateAaPerDay > 0)
  const constantRate = tailPowerCurve(localAuto.rateAaPerDay, 0)
  function predictAge(ageHours) {
    // Literal replay of the previous completed curve at the requested age;
    // the two sibling methods coincide inside its observed time span.
    const values = {}
    for (const m of ['adjacent', 'unimodal']) {
      const r = fit[m](ageHours * 60)
      if (r.ok) values[m] = levelOf(BigInt(Math.max(1, Math.floor(r.value))))
    }
    // A research-only constant-speed scenario, re-anchored at the observed reset rule.
    const gain = constantRate.gainRaw(Math.round(ageHours * hour))
    values.resetRate = levelOf(1n + gain)
    return values
  }
  return {
    previous: previous.id,
    duration,
    completed: completed.map((c) => c.id),
    roundStart: current.startTime,
    autoRateAaDay: localAuto.rateAaPerDay,
    predictAge,
  }
}
const freezeCycle = cycles[frozenRound - 1]
const freeze = freezeCycle.observations.find(
  (p) => p.time.timestamp >= freezeCycle.startTime + 48 * hour,
)
const visible = historyAt(
  history.observations,
  history.events,
  freeze.time.timestamp,
  freeze,
)
const training = historyAt(
  visible.obs,
  visible.known,
  freeze.time.timestamp,
  freeze,
)
assert.equal(training.sourceObservations.length, training.obs.length)
const frozen = freezeRounds(training)
const roundNames = new Map(cycles.map((c, i) => [c.id, i + 1]))
const ages = policy.horizonsHours
// These predictions have no parameters derived from held-out observations.
const frozenEstimate = estimateRate(
  { observations: training.obs, events: training.known },
  freeze.time.timestamp,
  { mode: modes.auto, through: freeze },
)
const fixedSchedule = {
  kind: 'fixed',
  firstWaitHours: 72,
  roundHours: 168,
  overheadHours: 0,
}
function shippedPlan(horizonHours, schedule) {
  const result = projectRounds(training, frozenEstimate, {
    horizonHours,
    schedule,
    growth: { kind: 'historical' },
  })
  assert.ok(!result.error, result.error)
  const last = result.rows.at(-1)
  assert.equal(last.at, freeze.time.timestamp + horizonHours * hour)
  return {
    lead: last.round,
    age: last.activeMs / hour,
    level: last.level === undefined ? undefined : Number(last.level),
    sourceRoundCount: last.evidence?.length ?? 0,
    sourceBracketsHours: last.evidence?.map(
      (e) => (e.right.time.timestamp - e.left.time.timestamp) / hour,
    ),
    reason: last.reason,
  }
}
const agePlan = [1, 2, 3, 4].flatMap((lead) =>
  ages.map((age) => {
    const shipped = shippedPlan(
      fixedSchedule.firstWaitHours +
        (lead - 1) * fixedSchedule.roundHours +
        age,
      fixedSchedule,
    )
    assert.equal(shipped.lead, lead)
    assert.equal(shipped.age, age)
    return {
      lead,
      age,
      shipped,
      predictions: { ...frozen.predictAge(age), shipped: shipped.level },
    }
  }),
)
const calendarPlan = [7, 14, 21, 28].map((days) => {
  const at = freeze.time.timestamp + days * 24 * hour
  const elapsed = at - frozen.roundStart
  const round = frozenRound + Math.floor(elapsed / frozen.duration)
  const age = (elapsed % frozen.duration) / hour
  const shipped = shippedPlan(days * 24, { kind: 'historical' })
  return {
    days,
    at,
    round,
    age,
    shipped,
    predictions: { ...frozen.predictAge(age), shipped: shipped.level },
  }
})
function scoreLevels(label, predictions) {
  if (!valid(label.status)) return { label: label.status }
  const actual = levelOf(label.raw)
  return {
    label: label.status,
    actual,
    leftLine: label.left.sourceLine,
    rightLine: label.right.sourceLine,
    error: Object.fromEntries(
      Object.entries(predictions)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => [k, Math.abs(v - actual)]),
    ),
  }
}
function roundLabel(c, at) {
  const left = c.observations.findLast((p) => p.time.timestamp <= at)
  if (!left) return { status: 'no_followup' }
  const segment = segmentOf.get(left.id)
  if (segment.uncertain) return { status: 'conditions_changed' }
  return atTime(segment.observations, at)
}
const futureRounds = cycles.slice(frozenRound, frozenRound + 4)
assert.equal(futureRounds.length, 4)
const elapsedTests = agePlan.map(({ lead, age, predictions, shipped }) => {
  const c = futureRounds[lead - 1]
  return {
    lead,
    round: roundNames.get(c.id),
    age,
    predictions,
    shipped,
    ...scoreLevels(roundLabel(c, c.startTime + age * hour), predictions),
  }
})
const calendarTests = calendarPlan.map(
  ({ days, at, round, age, predictions, shipped }) => {
    const actual = cycles.findLast((c) => c.startTime <= at)
    return {
      days,
      at,
      predictedRound: round,
      actualRound: roundNames.get(actual.id),
      predictedAge: age,
      actualAge: (at - actual.startTime) / hour,
      predictions,
      shipped,
      ...scoreLevels(roundLabel(actual, at), predictions),
    }
  },
)
const starts = futureRounds.map((c, i) => {
  const predicted = frozen.roundStart + (i + 1) * frozen.duration
  return {
    lead: i + 1,
    predicted,
    actual: c.startTime,
    signedHours: (predicted - c.startTime) / hour,
  }
})

// Cross-check the freeze against a physically truncated input (including its events).
// Both calculations must see only versions and positions present at the trigger.
assert.deepEqual(
  projectRounds(visible, frozenEstimate, {
    horizonHours: 28 * 24,
    schedule: { kind: 'historical' },
    growth: { kind: 'historical' },
  }),
  projectRounds(training, frozenEstimate, {
    horizonHours: 28 * 24,
    schedule: { kind: 'historical' },
    growth: { kind: 'historical' },
  }),
)

// Separately supplied, verified Edge observations. Only the pre-cutoff record is
// added to this profile. The second record is a scoring target, never a fit input.
async function edgeCheck() {
  const options = { format: 'csv', timeZone: 'Asia/Shanghai' }
  const earlier = await previewImport(
    'observedAt,level\n2026-12-08 00:50:12,12601184',
    options,
  )
  const followup = await previewImport(
    'observedAt,level\n2026-12-09 11:32,13673090',
    options,
  )
  assert.ok(
    ![...earlier.issues, ...followup.issues].some(
      (i) => i.severity === 'error',
    ),
  )
  const input = {
    observations: [...history.observations, ...earlier.observations],
    events: history.events,
  }
  const past = historyAt(input.observations, input.events, cutoff)
  const last = past.grouping.observations.at(-1)
  const actual = followup.observations[0]
  const hours = (actual.time.timestamp - last.time.timestamp) / hour
  assert.equal(last.level, '12904900')
  assert.equal(hours, 25.5)
  const legacy = legacyFit(past.grouping.trends.at(-1).observations)
  const results = Object.fromEntries(
    Object.entries(modes).map(([m, mode]) => {
      const estimate = estimateRate(input, cutoff, { mode, through: last })
      const p = projectForecast(estimate, { kind: 'hours', hours })
      const level = Number(p.estimatedLevel)
      assert.ok(Number.isSafeInteger(level))
      const siblingLevel =
        m === 'auto'
          ? undefined
          : legacyProjection(legacy, m, cutoff, hours).level
      return [
        m,
        {
          modelId: estimate.modelId,
          rateAaPerDay: estimate.rateAaPerDay,
          slopeAaPerDaySquared: estimate.slopeAaPerDaySquared,
          level,
          siblingLevel,
          error: Math.abs(level - Number(actual.level)),
        },
      ]
    }),
  )
  return {
    addedBeforeCutoff: {
      at: earlier.observations[0].time.timestamp,
      level: earlier.observations[0].level,
    },
    trainingObservations: past.obs.length,
    origin: { at: last.time.timestamp, level: last.level },
    target: { at: actual.time.timestamp, level: actual.level },
    hours,
    results,
  }
}
const external = await edgeCheck()
const hashes = []
for (const p of files) {
  // Keys are independent of absolute checkout paths, including --legacy.
  const name = p.startsWith(legacyRoot + '/')
    ? '../rebirth-optimizer/' + relative(legacyRoot, p)
    : relative(root, p)
  hashes.push([name, sha(await readFile(p))])
}
const fileHashes = Object.fromEntries(
  hashes.sort(([a], [b]) => (a < b ? -1 : Number(a > b))),
)
function commonErrors(group) {
  const paired = group.filter((r) =>
    methods.every((m) => valid(r.results[m].status)),
  )
  return Object.fromEntries(
    horizons.map((h) => [
      h,
      summarize(
        paired.filter((r) => r.horizon === h),
        methods,
      ),
    ]),
  )
}
const report = {
  sourceSha256: sha(source),
  fileHashes,
  cutoff,
  zone: parsed.source.timeZone,
  policy,
  settings: defaultForecastSettings,
  legacyMaxMinutes: maxMinutes,
  observations: observations.length,
  events: end.known.map((e) => ({ id: e.id, time: e.time })),
  importIssues: tally(parsed.issues.map((i) => i.code)),
  segments: trends.length,
  calculatorMeasurements: observations.filter((p) => p.calculator).length,
  cycles: cycles.map((c, i) => ({
    round: i + 1,
    n: c.observations.length,
    start: c.startTime,
    end: c.endTime ?? null,
  })),
  within,
  portParity,
  edgeCheck: external,
  holdoutByRound: Object.fromEntries(
    [...Map.groupBy(sections.holdout, (r) => r.round)].map(([round, group]) => [
      round,
      commonErrors(group),
    ]),
  ),
  holdoutLevelBands: Object.fromEntries(
    [...Map.groupBy(sections.holdout, (r) => r.band)].map(([band, group]) => [
      band,
      commonErrors(group),
    ]),
  ),
  holdoutTail: commonErrors(sections.holdout.filter((r) => r.negativeTail)),
  multiRound: {
    fixedSchedule,
    freezeAt: freeze.time.timestamp,
    freezeLine: freeze.sourceLine,
    freezeLevel: freeze.level,
    trainingObservations: training.obs.length,
    sourceRound: roundNames.get(frozen.previous),
    durationSourceRounds: frozen.completed.map((id) => roundNames.get(id)),
    durationHours: frozen.duration / hour,
    autoRateAaDay: frozen.autoRateAaDay,
    elapsedTests,
    starts,
    calendarTests,
  },
}
const json = await format(JSON.stringify(report), { parser: 'json' })
if (values.output) {
  await mkdir(values.output, { recursive: true })
  await writeFile(join(values.output, 'legacy-comparison.json'), json)
  if (values.rows)
    await writeFile(
      join(values.output, 'legacy-origins.jsonl'),
      rows.map((r) => JSON.stringify(r)).join('\n') + '\n',
    )
  console.log(
    `${observations.length} observations, ${cycles.length} rounds, ${rows.length} origin/horizon checks; ${values.output}`,
  )
} else console.log(json.trimEnd())
