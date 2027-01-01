// Re-evaluate the current automatic UI on the exact input versions stored at
// issue time. Unlike backtest:eta, this deliberately exercises growthProjection.
// This is a retrospective test of the shipped parameters, not a new receipt.
import { readFile } from 'node:fs/promises'
import { importDomain } from './import-domain.mjs'
const { decodeBackup } = await importDomain('archive')
const { checks } = await importDomain('checks')
const { receipt, report } = await importDomain('validation')
const { order } = await importDomain('validation/freeze')
const { previousRuns } = await importDomain('validation/legacy')
const { fromVersions, versionIndex } = await importDomain('validation/evidence')
const { timeline } = await importDomain('timeline')
const { growthProjection } = await importDomain('roundTrend')

function stats(rows, eligible) {
  const errors = rows.map((r) => Math.abs(r.error)).sort((a, b) => a - b)
  const n = errors.length
  const mean = (values) => (n ? values.reduce((a, b) => a + b, 0) / n : null)
  return {
    eligible,
    count: n,
    direct: rows.filter((r) => r.direct).length,
    mae: mean(errors),
    median: n ? (errors[Math.floor((n - 1) / 2)] + errors[Math.floor(n / 2)]) / 2 : null,
    bias: mean(rows.map((r) => r.error)),
  }
}
export function compareLive(data, asOf, onScore) {
  const index = versionIndex(data)
  const older = previousRuns(data, asOf, { index })
  const legacy = new Set(older)
  const native = data.entries
    .filter((e) => e.kind === 'validation' && e.createdAt <= asOf)
    .map(receipt)
    .filter((r) => r.mode === 'saved')
  const runs = [...native, ...older].sort(order)
  const evidence = report(data, asOf, data.entries, 'saved').origins
  const levels = { 下一条: [], 6: [], 12: [], 24: [] }
  const eligible = { ...Object.fromEntries(Object.keys(levels).map((h) => [h, 0])), eta: 0 }
  const eta = []
  const arms = { cross: 0, same: 0, base: 0 }
  let unavailable = 0
  for (const [i, r] of runs.entries()) {
    const truth = evidence[i]
    if (r.issued !== truth.issued || r.at !== truth.at || r.level !== truth.level)
      throw Error('起点无法对齐。')
    const goal = truth.targets.find((t) => t.rank === 1)
    const usable = truth.levels.filter(
      (x) => x.actual !== null && x.when !== undefined && x.when > r.issued,
    )
    for (const x of usable) eligible[x.hours]++
    if (goal?.bracket?.actual != null && goal.usable) eligible.eta++
    const snap = fromVersions(data, r.inputs, r.issued, legacy.has(r), index)
    const line = timeline(snap, r.issued)
    if (
      line.latest?.id !== r.origin ||
      line.latest.at !== r.at ||
      line.latest.level !== r.level
    ) {
      unavailable++
      continue
    }
    const projection = growthProjection(line)
    arms[projection.trend ? (projection.trend.sharedShape ? 'cross' : 'same') : 'base']++
    function add(horizon, error, direct) {
      const rows = horizon === 'eta' ? eta : levels[horizon]
      rows.push({ error, direct })
      // Numeric origin order only. Do not export the signed identifiers.
      onScore?.({ origin: i + 1, horizon, error, direct })
    }
    for (const x of usable) {
      const p = projection.at(x.when)
      if (p.level !== undefined)
        add(x.hours, Number(BigInt(p.level) - BigInt(x.actual)), x.status === '实测')
    }
    if (goal?.bracket?.actual != null && goal.usable) {
      const p = projection.predict({ kind: 'level', level: goal.level })
      if (p.at !== undefined && p.at > r.issued)
        add('eta', (p.at - goal.bracket.actual) / 60000, goal.basis === '实测命中')
    }
  }
  const saved = checks(data, asOf)
  const confirmed = saved.filter((s) => s.difference !== undefined)
  return {
    origins: runs.length,
    unavailable,
    arms,
    levels: Object.fromEntries(
      Object.entries(levels).map(([h, v]) => [h, stats(v, eligible[h])]),
    ),
    firstMilestone: stats(eta, eligible.eta),
    savedChecks: {
      total: saved.length,
      ...stats(
        confirmed.map((s) => ({ error: Number(s.difference), direct: s.source === '实测' })),
        confirmed.length,
      ),
    },
  }
}
if (import.meta.main) {
  try {
    if (process.argv.length !== 3) throw Error()
    const text = new TextDecoder('utf-8', { fatal: true }).decode(
      await readFile(process.argv[2]),
    )
    const data = await decodeBackup(text)
    console.log(JSON.stringify(compareLive(data, Date.now()), null, 2))
  } catch {
    console.error('无法回放。请指定一份可读取的完整 JSON 备份，先用 verify:backup 校验。')
    process.exitCode = 1
  }
}
