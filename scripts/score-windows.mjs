import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath, URL } from 'node:url'
import { parseArgs } from 'node:util'
import console from 'node:console'
import { runnerImport } from 'vite'

const root = fileURLToPath(new URL('../', import.meta.url))
const load = async (path) =>
  (await runnerImport(root + path, { root, configFile: false })).module
const { previewImport } = await load('src/import/records.ts')
const { replayWindowStudy, windowGroup, taskOf, roundMean, windowPolicy } =
  await load('src/forecast/windowScorer.ts')
const { summarizeEvaluations } = await load('src/forecast/backtest.ts')
const { values } = parseArgs({
  options: { output: { type: 'string' }, origins: { type: 'string' } },
})
const cutoff = '2026-12-08T10:02:00+08:00'
const input = await readFile(root + 'fixtures/level_history_2026.txt', 'utf8')
const history = await previewImport(input, {
  format: 'txt',
  timeZone: 'Asia/Shanghai',
  includeKnownRealmChange: true,
})
if (history.issues.some((i) => i.severity === 'error'))
  throw new Error('夹具无法导入')
const { all, adaptive } = replayWindowStudy(history, Date.parse(cutoff))
const groupOf = (r) => windowGroup(taskOf(r))
const scored = (r) => r.status === 'exact' || r.status === 'interpolated'
function metrics(rows) {
  return {
    origins: rows.length,
    rounds: new Set(rows.map((r) => r.cycleId)).size,
    levelMae: roundMean(rows, 'errorLevel'),
    powerMaeAa: roundMean(rows, 'errorPowerAa'),
    etaMaeHours: roundMean(rows, 'errorEtaHours'),
  }
}
function counts(rows, key) {
  const result = {}
  for (const row of rows) result[row[key]] = (result[row[key]] ?? 0) + 1
  return result
}
function compare(rows, baseline) {
  const ids = new Set(rows.filter(scored).map((r) => r.originId))
  const old = baseline.filter(scored)
  const oldIds = new Set(old.map((r) => r.originId))
  const {
    candidates,
    scored: count,
    coverage,
    reasons,
  } = summarizeEvaluations(rows)
  return {
    candidates,
    scored: count,
    coverage,
    reasons,
    own: metrics(rows.filter(scored)),
    pairedAuto: metrics(old.filter((r) => ids.has(r.originId))),
    pairedModel: metrics(
      rows.filter((r) => scored(r) && oldIds.has(r.originId)),
    ),
    additional: metrics(
      rows.filter((r) => scored(r) && !oldIds.has(r.originId)),
    ),
    lost: metrics(old.filter((r) => !ids.has(r.originId))),
  }
}
const groups = {}
for (const group of new Set(adaptive.map(groupOf))) {
  const sample = all.filter((r) => groupOf(r) === group)
  const auto = sample.filter((r) => r.mode === 'AUTO')
  const selected = adaptive.filter((r) => groupOf(r) === group)
  groups[group] = {
    adaptive: compare(selected, auto),
    decisions: counts(selected, 'reason'),
    selected: counts(selected, 'mode'),
    candidates: Object.fromEntries(
      [...new Set(sample.map((r) => r.mode))].map((id) => [
        id,
        compare(
          sample.filter((r) => r.mode === id),
          auto,
        ),
      ]),
    ),
  }
}
const report = {
  cutoff,
  sourceSha256: createHash('sha256').update(input).digest('hex'),
  policy: windowPolicy,
  groups,
}
const json = JSON.stringify(report, null, 2) + '\n'
if (values.output) await writeFile(values.output, json)
else console.log(json)
if (values.origins)
  await writeFile(
    values.origins,
    adaptive.map((r) => JSON.stringify(r)).join('\n') + '\n',
  )
