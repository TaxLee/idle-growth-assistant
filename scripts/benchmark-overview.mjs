import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import console from 'node:console'
import process from 'node:process'
import { runnerImport } from 'vite'

const root = process.cwd()
async function source(path) {
  return (await runnerImport(resolve(root, path), { configFile: false, root }))
    .module
}
const { previewImport } = await source('src/import/records.ts')
const { summarizeHistory } = await source('src/analysis/overview.ts')
const { estimateRate } = await source('src/forecast/estimate.ts')
const history = await previewImport(
  await readFile(resolve(root, 'fixtures/level_history_2026.txt'), 'utf8'),
  { format: 'txt', includeKnownRealmChange: true },
)
const asOf = Date.parse('2026-12-09T21:00:00+08:00')
for (const n of [50, 100, 200, 335]) {
  for (const dense of [false, true]) {
    const observations = history.observations
      .slice(0, n)
      .map((row, i) =>
        dense ? { ...row, observedRealm: i % 2 ? '次元I' : '次元II' } : row,
      )
    const run = () => {
      summarizeHistory(observations, history.events, asOf)
      estimateRate({ observations, events: history.events }, asOf)
    }
    run()
    const samples = []
    for (let i = 0; i < 3; i++) {
      const start = performance.now()
      run()
      samples.push(performance.now() - start)
    }
    const median = samples.toSorted((a, b) => a - b)[1]
    console.log(
      n,
      dense ? '交替' : '原样',
      samples.map((t) => t.toFixed(2)).join(', '),
      'ms；中位数',
      median.toFixed(2),
    )
  }
}
