import { it, expect } from 'vitest'
import { report, freeze, validateReceipts } from './validation'
import { combine, decodeBackup, encodeBackup } from './archive'
import { legacyKnownAt } from './legacyFields'
import { legacyRun, validateLegacy, type LegacyRun } from './legacy'
import { blank } from './model'
import { parseText } from './text'
import { confirmedRealm } from './timeline'

// Synthetic v14 first observation. The old app signs an ETA run for the
// same source independently on each device at its local confirmation time.
const at = Date.UTC(2026, 0, 1)
async function device(offset: number) {
  const data = blank()
  const { source, rows } = await parseText('2026.01.01\n08:00 500', 'txt', 'Asia/Shanghai')
  const { id, sequence } = rows[0]
  const issued = at + offset
  const prior = { modelId: 'author_adaptive_v1', rateAaPerDay: 68.92086592055892 }
  const run: LegacyRun = {
    version: 'eta-1.0',
    id: 'eta-1.0:' + issued + ':' + id,
    origin: id,
    cycle: 'cycle:' + id,
    sequence,
    level: '500',
    at,
    issued,
    inputs: [[id, 0, issued]],
    curves: { M0: null, M1: prior, M2: prior, timed: prior, adjusted: false },
    calibration: { samples: [], factor: null, reason: '非转生首段' },
    weights: { M3: 1, M4: 1 },
    edges: [],
    policy: 'author_adaptive_v1/2026-12-10.1',
    reason: '',
    context: JSON.stringify([[], [], {}, id]),
    goal: { source: '未设置' },
    goalStatus: '未设置',
    targets: [1767226853612, 1767235628894, 1767259447515].map((eta, i) => ({
      rank: i + 1,
      level: String((i + 1) * 1000000),
      player: false,
      eta: { M0: null, M1: eta, M2: eta, M3: eta, M4: eta },
    })),
  }
  data.sources.push(source)
  data.observations.push({ ...rows[0], firstKnownAt: issued })
  data.validationRuns.push(run)
  return data
}

it.each([
  [1, 100],
  [100, 1],
])('两端各自导入相同原文，保留本机 +%i ms 与对端 +%i ms 的签发凭据', async (local, other) => {
  const a = await device(local),
    b = await device(other)
  const { data } = combine(a, b, 'merge')
  expect(data.observations).toEqual(a.observations)
  expect(data.validationRuns).toHaveLength(2)
  expect(data.validationRuns.map((row) => legacyRun(row).inputs[0][2]).sort()).toEqual([
    at + 1,
    at + 100,
  ])
  const saved = await decodeBackup(encodeBackup(data, true))
  expect(combine(saved, b, 'merge').added).toBe(0)
  expect(saved.validationRuns).toEqual(data.validationRuns)
  expect(report(saved, at + 1, saved.entries).origins.map((r) => r.issued)).toEqual([at + 1])
  expect(report(saved, at + 100, saved.entries).origins.map((r) => r.issued)).toEqual([
    at + 1,
    at + 100,
  ])
  expect(freeze(saved, at + 100)).toBeUndefined()
  const timestamp = at + 3600000
  saved.observations.push({
    id: 'followup',
    level: '750',
    sequence: 2,
    source: 'manual',
    firstKnownAt: timestamp,
    time: { timestamp, timeZone: 'Asia/Shanghai', precision: 'minute' },
  })
  const entry = freeze(saved, timestamp)
  expect(entry?.kind).toBe('validation')
  if (!entry) throw Error('未生成后续预测')
  saved.entries.push(entry)
  expect(() => validateReceipts(saved, saved.entries)).not.toThrow()
  expect(report(saved, timestamp, saved.entries).origins).toHaveLength(3)
  expect(saved.observations[0]).toEqual(a.observations[0])
  expect(saved.validationRuns).toEqual(data.validationRuns)
})

it('首次获知的例外仅用于有来源证据的记录，不能伪造签发时刻或跨越修订', async () => {
  const data = await device(100)
  const original = data.observations[0]
  const manual = {
    ...original,
    source: 'manual' as const,
    sourceFileId: undefined,
    sourceLine: undefined,
  }
  const fixed = { ...confirmedRealm(), firstKnownAt: at + 100 }
  for (const row of [fixed, original]) {
    expect(legacyKnownAt(row, row, 0, at + 1, at + 1)).toBe(true)
    expect(legacyKnownAt(row, row, 0, at + 2, at + 1)).toBe(false)
    expect(legacyKnownAt(row, row, 0, -1, at + 1)).toBe(false)
  }
  expect(legacyKnownAt(manual, manual, 0, at + 1, at + 1)).toBe(false)
  const edit = {
    ...original,
    editedAt: at + 200,
    revisions: [{ until: at + 200, row: original }],
  }
  expect(legacyKnownAt(edit, original, 0, at + 1, at + 201)).toBe(false)
  expect(legacyKnownAt(edit, edit, 1, at + 1, at + 199)).toBe(false)
  const run = legacyRun(data.validationRuns[0])
  run.inputs[0][2] = at + 99
  expect(() => validateLegacy({ ...data, validationRuns: [run] })).toThrow('预测验证')
})
