import { mean, heldOut, diagnostics, historyJson } from './eta-summary.mjs'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { importDomain } from '../import-domain.mjs'
import calibration from '../../src/model-data/abc-baselines.json' with { type: 'json' }

const { blank } = await importDomain('model')
const { timeline } = await importDomain('timeline')
const { HOUR, ZONE } = await importDomain('time')
const { replayOptions } = await importDomain('forecast')
const { versions, through } = await importDomain('validation/evidence')
const { fit } = await importDomain('validation/models')
const { models, arrival, levelAfter, validationFile, report, replay, receipt } =
  await importDomain('validation')

const json = (value) => JSON.stringify(value, null, 2) + '\n'

const file = new URL('../../fixtures/validation-scenarios.json.gz', import.meta.url)
const checksum = 'c5ab5cf71086d217dafcd25dedf157bf86aa3ff987350e8839edfa5d71f04a44'

// Public ETA-1.0 synthetic benchmark, published 2026-12-13. Only the original
// simulated levels, times, goal and analytical truth were retained, together
// with the scenario identifiers. No fitted predictions or player histories.
function simulations(data) {
  const bytes = readFileSync(file)
  const cases = createHash('sha256').update(bytes).digest('hex')
  if (cases !== checksum) throw Error('合成轨迹文件校验失败。')
  const examples = JSON.parse(gunzipSync(bytes).toString('utf8'))
  const first = timeline(data, calibration.cutoff).latest
  const options = replayOptions(timeline(through(data, first, false), first.at))
  const results = examples.map((sample) => {
    const h = blank()
    const prior = new Map()
    let last
    // Each independent case sees the published training prefix and only
    // earlier readings of the same trajectory. The goal never enters fit().
    for (const [index, level] of sample.levels.entries()) {
      const at = sample.times[index]
      const id = String(index)
      h.observations.push({
        id,
        sequence: index,
        source: 'manual',
        level: String(level),
        time: { timeZone: ZONE, timestamp: at, precision: 'minute' },
      })
      const line = timeline(h, at)
      last = {
        ...fit(h, line, prior, options),
        at,
        issued: at,
        level: String(level),
        sequence: index,
        context: line.latest.environment ?? '',
        cycle: line.current.points[0].id,
        inputs: versions(h),
      }
      prior.set(id, last)
    }
    const scores = models.map((model) => {
      const at = arrival(last, model, String(sample.goal))
      const errorMs =
        at === null || sample.truthHours === null
          ? null
          : at - last.at - sample.truthHours * HOUR
      return { model, at, errorMs }
    })
    return { ...sample, scores }
  })
  const synthetic = Object.entries(Object.groupBy(results, (s) => s.kind)).map(
    ([kind, rows]) => ({
      kind,
      n: rows.length,
      models: models.map((model, i) => {
        const scores = rows.map((r) => r.scores[i])
        const errors = scores.flatMap((s) => (s.errorMs === null ? [] : [Math.abs(s.errorMs)]))
        return {
          model,
          count: errors.length,
          outputs: scores.filter((s) => s.at !== null).length,
          maeMs: mean(errors),
        }
      }),
    }),
  )
  return { cases, synthetic, results }
}

function inverse(entries) {
  const consistency = models.map((model) => ({ model, count: 0, mismatches: 0 }))
  const failures = []
  for (const entry of entries) {
    const row = receipt(entry)
    for (const { level, eta } of row.targets) {
      for (const audit of consistency) {
        const model = audit.model
        if (eta[model] === null) continue
        audit.count++
        const duration = eta[model] - row.at
        const prev = levelAfter(row, model, duration - 1)
        const now = levelAfter(row, model, duration)
        if (
          prev !== null &&
          now !== null &&
          BigInt(prev) < BigInt(level) &&
          BigInt(now) >= BigInt(level)
        )
          continue
        audit.mismatches++
        failures.push({ at: row.at, level, model, consistent: false })
      }
    }
  }
  return { consistency, failures }
}

export function etaStudy(data, asOf, metadata) {
  const entries = replay(data, asOf)
  const history = report(data, asOf, entries, 'replay')
  const { consistency, failures } = inverse(entries)
  const published =
    metadata.sourceSha256 === calibration.sourceSha256 &&
    metadata.zone === ZONE &&
    metadata.knownEvents.length === 1 &&
    asOf === Date.parse('2026-12-10T10:22:00+08:00')
  const tests = published ? simulations(data) : { cases: null, synthetic: [], results: [] }
  const { version } = history
  return {
    report: {
      version,
      source: metadata.sourceSha256,
      cases: tests.cases,
      cutoff: calibration.cutoff,
      asOf,
      ...(published ? heldOut(history) : {}),
      consistency,
      synthetic: tests.synthetic,
      summary: diagnostics(history),
    },
    files: {
      'history.json': historyJson(history),
      'history.csv': validationFile(history, 'csv'),
      'inversion.json': json(failures),
      'synthetic.json': json(tests.results),
    },
  }
}
