import { createHash } from 'node:crypto'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { join, resolve } from 'node:path'
import { fileURLToPath, URL } from 'node:url'
import console from 'node:console'
import { runnerImport } from 'vite'

const root = fileURLToPath(new URL('../', import.meta.url))
const { values } = parseArgs({
  options: { input: { type: 'string' }, output: { type: 'string' } },
})
const path = values.input ?? join(root, 'fixtures/level_history_2026.txt')
const sha = (buffer) => createHash('sha256').update(buffer).digest('hex')
const config = { configFile: false, root }
const {
  module: { previewImport },
} = await runnerImport(join(root, 'src/import/records.ts'), config)
const {
  module: { defaultForecastSettings },
} = await runnerImport(join(root, 'src/forecast/types.ts'), config)
const {
  module: { runBacktest, summarizeEvaluations, evaluationPolicy },
  dependencies,
} = await runnerImport(join(root, 'src/forecast/backtest.ts'), config)
const buffer = await readFile(path)
const history = await previewImport(buffer.toString('utf8'), {
  format: 'txt',
  timeZone: 'Asia/Shanghai',
  includeKnownRealmChange:
    !values.input ||
    resolve(path) === resolve(root, 'fixtures/level_history_2026.txt'),
})
if (history.issues.some((i) => i.severity === 'error'))
  throw Error('历史文本有错误，请先在记录页预检。')
const rows = runBacktest(history)
const scored = (row) => row.status === 'exact' || row.status === 'interpolated'
const summaries = []
for (const horizon of [...evaluationPolicy.horizonsHours, 'ETA']) {
  const atHorizon = rows.filter((row) => row.horizon === horizon)
  const recentOrigins = new Set(
    atHorizon
      .filter((r) => r.mode === 'RECENT' && scored(r))
      .map((r) => r.originId),
  )
  const common = new Set(
    atHorizon
      .filter(
        (r) =>
          r.mode === 'SEGMENT_AVG' &&
          recentOrigins.has(r.originId) &&
          scored(r),
      )
      .map((r) => r.originId),
  )
  for (const mode of evaluationPolicy.modes) {
    const sample = atHorizon.filter((row) => row.mode === mode)
    const bands = Object.fromEntries(
      [...new Set(sample.map((row) => row.levelBand))].map((b) => [
        b,
        summarizeEvaluations(sample.filter((r) => r.levelBand === b)),
      ]),
    )
    summaries.push({
      mode,
      horizon,
      ...summarizeEvaluations(sample),
      levelBands: bands,
      commonOrigins:
        mode === 'SEGMENT_AVG' || mode === 'RECENT'
          ? summarizeEvaluations(
              sample.filter((row) => common.has(row.originId)),
            )
          : undefined,
    })
  }
}
const codeFiles = [
  ...new Set([
    ...dependencies,
    join(root, 'scripts/backtest.mjs'),
    join(root, 'src/forecast/backtest.ts'),
    join(root, 'src/import/records.ts'),
    join(root, 'src/import/csv.ts'),
  ]),
]
  .filter((p) => p.startsWith(root) && !p.includes('node_modules'))
  .sort()
const digest = createHash('sha256')
for (const p of codeFiles)
  digest.update(p.slice(root.length)).update(await readFile(p))
const report = {
  sourceSha256: sha(buffer),
  codeSha256: digest.digest('hex'),
  codeFiles: codeFiles.map((p) => p.slice(root.length)),
  observations: history.observations.length,
  cycles: history.cycles.cycles.length,
  zone: history.source.timeZone,
  knownEvents: history.events.map((e) => e.id),
  settings: defaultForecastSettings,
  policy: evaluationPolicy,
  summary: summaries,
}
if (values.output) {
  await mkdir(values.output, { recursive: true })
  await writeFile(
    join(values.output, 'summary.json'),
    JSON.stringify(report, null, 2) + '\n',
  )
  const headers = [
    'originId',
    'originAt',
    'originLevel',
    'levelBand',
    'mode',
    'modelId',
    'horizon',
    'targetLevel',
    'status',
    'leftId',
    'rightId',
    'bracketHours',
    'errorLevel',
    'errorPowerAa',
    'errorEtaHours',
  ]
  const csv = [
    headers.join(','),
    ...rows.map((row) => headers.map((key) => row[key] ?? '').join(',')),
  ]
  await writeFile(join(values.output, 'origins.csv'), csv.join('\n') + '\n')
}
console.log(JSON.stringify(report, null, 2))
