import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { importDomain } from './import-domain.mjs'
const { parseText } = await importDomain('text')
const { blank } = await importDomain('model')
const { timeline, confirmedRealm } = await importDomain('timeline')
const { growthProjection } = await importDomain('roundTrend')
const { rounds } = await importDomain('planning/rounds')
const data = blank()
// This checks observation-time truncation. Receipt-time replay is tested separately.
const text = await readFile('./fixtures/level_history_2026.txt', 'utf8')
data.observations = (await parseText(text, 'txt', 'Asia/Shanghai')).rows
data.events = [confirmedRealm()]
const warnings = {}
let tested = 0,
  skipped = 0,
  matched = 0,
  trends = 0
for (const now of new Set(data.observations.map((row) => row.time.timestamp))) {
  const full = timeline(data, now)
  const truncated = timeline(
    { ...data, observations: data.observations.filter((r) => r.time.timestamp <= now) },
    now,
  )
  const f = growthProjection(full),
    g = growthProjection(truncated)
  for (const hours of [6, 12, 24]) {
    const p = f.at(now + hours * 3600000)
    assert.deepEqual(p, g.at(now + hours * 3600000))
    tested++
    if (f.trend) trends++
    if (!p.level || full.latest.uncertain || full.environmentChanged) {
      skipped++
      warnings[p.reason] = (warnings[p.reason] ?? 0) + 1
      continue
    }
    const s = rounds(full, {
      hours,
      firstHours: hours + 1,
      roundHours: 48,
      schedule: 'fixed',
      growth: 'auto',
    })
    assert.equal(s.total, p.power)
    assert.equal(s.retained, p.power)
    assert.equal(s.difference, 0n)
    matched++
  }
}
assert.ok(matched > 0 && matched + skipped === tested)
console.log({ records: data.observations.length, tested, trends, matched, skipped, warnings })
