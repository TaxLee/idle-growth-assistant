import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath, URL } from 'node:url'
import { resolve } from 'node:path'
import console from 'node:console'
import process from 'node:process'
import 'fake-indexeddb/auto'
import { runnerImport } from 'vite'

const root = fileURLToPath(new URL('../', import.meta.url))
async function load(path) {
  return (await runnerImport(resolve(root, path), { configFile: false, root }))
    .module
}
const { previewRestore } = await load('src/storage/backup.ts')
const { HistoryDatabase } = await load('src/storage/db.ts')
const { migrateBackup } = await load('src/storage/validation.ts')
const { knownRealmChange, compareTimed } = await load('src/domain/history.ts')
const { segmentCycles } = await load('src/domain/cycles.ts')
const { fitAuthorPrior } = await load('src/forecast/authorPrior.ts')
const { estimateRate } = await load('src/forecast/estimate.ts')
const { evaluateModels, summarizeEvaluations, runBacktest } = await load(
  'src/forecast/backtest.ts',
)

const filename = 'fixtures/无限升级-档位1-历史备份.json'
const buffer = await readFile(resolve(root, filename))
const sha256 = createHash('sha256').update(buffer).digest('hex')
const database = new HistoryDatabase('offline-training-validation')
try {
  const validation = await previewRestore(
    buffer.toString('utf8'),
    'empty',
    database,
  )
  assert.deepEqual(validation.conflicts, [])
} finally {
  await database.delete()
}
const original = migrateBackup(JSON.parse(buffer.toString('utf8')))
const asKnown = runBacktest(original, ['AUTO']).filter(
  (row) => row.horizon === 24,
)
const retrospectiveRow = (row) => {
  // Event-time experiment only: retain the final accepted reading, not its recording time.
  const final = { ...row }
  delete final.firstKnownAt
  delete final.editedAt
  delete final.revisions
  return final
}
const history = {
  observations: original.observations.map(retrospectiveRow),
  events: [...original.events.map(retrospectiveRow), knownRealmChange()],
}
const grouping = segmentCycles(history.observations, history.events)
const prior = fitAuthorPrior(history, sha256)
const firstHoldout = grouping.cycles.at(-4).observations[0]
const precedes = (row) => compareTimed(row, firstHoldout) < 0
const training = {
  observations: history.observations.filter(precedes),
  events: history.events.filter((e) =>
    e.time.precision === 'date'
      ? e.time.date <
        new Date(firstHoldout.time.timestamp).toLocaleDateString('en-CA', {
          timeZone: e.time.timeZone,
        })
      : precedes(e),
  ),
}
const frozen = fitAuthorPrior(training, sha256)
const heldOut = new Set(
  grouping.cycles.slice(-4).flatMap((c) => c.observations.map((o) => o.id)),
)
const rows = evaluateModels(history, (prefix, origin) => {
  if (!heldOut.has(origin.id)) return []
  const args = { through: origin }
  const start = origin.time.timestamp
  // Simulated newcomer sees only the origin and environment facts, never earlier levels.
  const cold = {
    observations: [origin],
    events: prefix.events.filter((e) => e.type !== 'rebirth'),
  }
  return [
    {
      mode: 'prior_and_local',
      estimate: estimateRate(prefix, start, { ...args, prior: frozen }),
    },
    { mode: 'local_only', estimate: estimateRate(prefix, start, args) },
    {
      mode: 'prior_one_anchor',
      estimate: estimateRate(cold, start, { ...args, prior: frozen }),
    },
    { mode: 'local_one_anchor', estimate: estimateRate(cold, start, args) },
  ]
})
const horizons = [12, 24, 48, 'ETA']
const summaries = Object.fromEntries(
  horizons.map((h) => {
    const at = rows.filter((r) => r.horizon === h)
    const graded = (r) =>
      r.errorLevel !== undefined || r.errorEtaHours !== undefined
    const local = new Set(
      at
        .filter((r) => r.mode === 'local_only' && graded(r))
        .map((r) => r.originId),
    )
    const adaptive = new Set(
      at
        .filter((r) => r.mode === 'prior_and_local' && graded(r))
        .map((r) => r.originId),
    )
    return [
      h,
      Object.fromEntries(
        [
          'prior_and_local',
          'local_only',
          'prior_one_anchor',
          'local_one_anchor',
        ].map((mode) => {
          const selected = at.filter((r) => r.mode === mode)
          return [
            mode,
            {
              all: summarizeEvaluations(selected),
              ...(mode.endsWith('_one_anchor')
                ? {}
                : {
                    paired: summarizeEvaluations(
                      selected.filter(
                        (r) =>
                          local.has(r.originId) && adaptive.has(r.originId),
                      ),
                    ),
                  }),
            },
          ]
        }),
      ),
    ]
  }),
)
const report = {
  source: filename,
  sourceSha256: sha256,
  observations: original.observations.length,
  deleted: original.deletions.length,
  events: original.events.length,
  cycleOrigins: grouping.observations.length,
  cycles: grouping.cycles.length,
  completedCycles: grouping.cycles.filter((c) => c.status === 'completed')
    .length,
  asKnown24h: summarizeEvaluations(asKnown),
  retrospective: {
    firstHeldOutOriginAt: new Date(firstHoldout.time.timestamp).toISOString(),
    heldOutCycles: 4,
    heldOutOrigins: heldOut.size,
    frozenTrainingBands: frozen.bands,
    frozenTrainingRealmBands: frozen.realmBands,
    horizons: summaries,
  },
}
const outputs = new Map([
  ['src/forecast/author-prior.json', prior],
  ['docs/backtest/author-prior.json', report],
])
for (const [path, contents] of outputs) {
  const json = JSON.stringify(contents, null, 2) + '\n'
  if (process.argv.includes('--check'))
    assert.equal(await readFile(resolve(root, path), 'utf8'), json, path)
  else await writeFile(resolve(root, path), json)
}
console.info(
  JSON.stringify(
    {
      asKnown: report.asKnown24h,
      heldOut: report.retrospective.heldOutOrigins,
      result24h: summaries[24],
      bands: prior.bands,
    },
    null,
    2,
  ),
)
