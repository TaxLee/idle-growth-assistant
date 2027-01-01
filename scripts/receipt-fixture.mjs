import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'

// Produced through saveRecord and exportBackup in the original 2026-12-29.2
// using an empty fake IndexedDB. Every successive prediction includes all
// earlier observation IDs and first-known times, with no revisions or events.
// Store that redundant prefix only once. The two digests cover the exact
// original JSON bytes, including whitespace, property order and learned edges.
export function receiptFixture(count) {
  assert.ok([350, 1000].includes(count))
  const file = new URL('../fixtures/legacy-receipts-v14.json.gz', import.meta.url)
  const { archive, digests } = JSON.parse(gunzipSync(readFileSync(file)).toString('utf8'))
  const observations = archive.observations.slice(0, count)
  const inputs = observations.map((row) => [row.id, 0, row.firstKnownAt])
  const validationRuns = archive.validationRuns
    .slice(0, count)
    .map((run, i) => ({ ...run, inputs: inputs.slice(0, i + 1) }))
  const text = JSON.stringify({ ...archive, observations, validationRuns }, null, 2)
  assert.equal(createHash('sha256').update(text).digest('hex'), digests[count])
  return text
}
