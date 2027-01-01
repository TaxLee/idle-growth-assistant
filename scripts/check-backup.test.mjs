import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { gunzipSync } from 'node:zlib'
import { importDomain } from './import-domain.mjs'

const { blank } = await importDomain('model')
const { encodeBackup } = await importDomain('archive')
const marker = 'test-private-value-192837'
function run(t, contents) {
  const dir = mkdtempSync(join(tmpdir(), 'growth-check-json-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, marker + '.json')
  if (contents !== undefined) writeFileSync(path, contents)
  const result = spawnSync(process.execPath, ['scripts/check-backup.mjs', path], {
    encoding: 'utf8',
  })
  if (contents !== undefined) assert.deepEqual(readFileSync(path), Buffer.from(contents))
  assert.ok(!result.stdout.includes(marker) && !result.stderr.includes(marker))
  return result
}
test('只读核对旧版备份和新版草稿，不写回原文件或输出字段内容', (t) => {
  const legacy = gunzipSync(readFileSync('fixtures/legacy-v14.jsonl.gz'))
    .toString()
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
    .find((x) => x.name === 'ledger').backup
  const local = blank()
  local.drafts.unstructured = marker
  for (const [data, version] of [
    [JSON.stringify(legacy), 14],
    [encodeBackup(local), 15],
  ]) {
    const result = run(t, '\ufeff' + data)
    assert.equal(result.status, 0)
    const summary = JSON.parse(result.stdout)
    assert.equal(summary.schemaVersion, version)
    assert.equal(summary.fullRoundtrip, true)
    assert.equal(summary.repeatedMerge, true)
    assert.equal(summary.observations, version === 15 ? 0 : legacy.observations.length)
    assert.equal(result.stderr, '')
  }
})
test('未找到文件、损坏编码或无效结构均不误报通过，不输出路径与内容', (t) => {
  for (const contents of [undefined, Buffer.from([0xff]), JSON.stringify({ note: marker })]) {
    const result = run(t, contents)
    assert.equal(result.status, 1)
    assert.equal(result.stdout, '')
    assert.match(result.stderr, /无法读取|UTF-8|校验失败/)
  }
})
