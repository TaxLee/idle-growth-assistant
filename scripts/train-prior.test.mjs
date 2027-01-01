import { strict as assert } from 'node:assert'
import { spawnSync } from 'node:child_process'
import { mkdtempDisposableSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { cutoff, fitBlocks, trainAbc } from './calibration/abc.mjs'
import { calibrate } from './train-prior.mjs'

const hour = 3_600_000
const point = (hours, level, more = {}) => ({
  level: String(level),
  power: BigInt(level) ** 3n,
  at: hour * hours,
  segment: 1,
  ...more,
})

test('剔除首段、孤点、不确定环境和多日缺口，恰好 24 小时可以拟合', () => {
  const blocks = fitBlocks('A', [
    point(0, 1),
    point(1, 1e6),
    point(25, 2e6),
    point(50, 3e6),
    point(51, 4e6, { uncertain: true }),
    point(52, 5e6),
    point(53, 6e6, { segment: 2 }),
    point(54, 7e6, { segment: 2 }),
  ])
  assert.deepEqual(
    blocks.map((b) => b.pieces),
    [
      [{ minLevel: 1e6, maxLevel: 2e6, hoursPerAa: 24 / 7 }],
      [{ minLevel: 6e6, maxLevel: 7e6, hoursPerAa: 1 / 127 }],
    ],
  )
})

test('固定端点和折点，只在留一误差下降时采用两段', () => {
  const sample = (slope) =>
    Array.from({ length: 7 }, (_, i) => {
      const x = (i + 1) ** 3
      return point((Math.min(64, x) + slope * Math.max(0, x - 64)) / 16, (i + 1) * 1e6)
    })
  assert.equal(fitBlocks('B', sample(1))[0].pieces.length, 1)
  assert.deepEqual(fitBlocks('B', sample(2))[0].pieces, [
    { minLevel: 1e6, maxLevel: 4e6, hoursPerAa: 1 / 16 },
    { minLevel: 4e6, maxLevel: 7e6, hoursPerAa: 1 / 8 },
  ])
})

test('截点本身已属留出集，同刻只保留前后两段正时长证据', () => {
  assert.throws(() => trainAbc({ asOf: cutoff }), /留出时刻/)
  const blocks = fitBlocks('C', [point(1, 1e6), point(2, 2e6), point(2, 3e6), point(3, 4e6)])
  assert.deepEqual(
    blocks.map((b) => b.pieces[0].hoursPerAa),
    [1 / 7, 1 / 37],
  )
})

test('公开夹具逐档复训，保留与作者存档的四处差异，按时间留出后选出相邻实测案例', async () => {
  const { prior, abc, report } = await calibrate()
  assert.equal(report.observations, 341)
  assert.equal(report.rounds, 17)
  assert.equal(report.distinctIntervals, 318)
  assert.equal(report.matchedBands, 7)
  assert.deepEqual(
    report.differences.map((d) => [
      d.realm,
      d.public.minLevel,
      d.public.cycles,
      d.published.cycles,
    ]),
    [
      [null, 1, 16, 17],
      [null, 2, 15, 16],
      ['遗忘 IV', 1, 7, 8],
      ['遗忘 IV', 2, 7, 8],
    ],
  )
  assert.equal(prior.bands[0].rateAaPerDay, 36.59167803016803)
  assert.equal(prior.bands.at(-1).maxLevel, 14046888)
  assert.equal(prior.sourceSha256, abc.sourceSha256)
  assert.equal(abc.blocks.length, 7)
  assert.equal(abc.blocks.flatMap((b) => b.pieces).length, 10)
  assert.equal(report.abc.trainingRows, 321)
  assert.equal(report.holdout.trainingRows, 279)
  assert.equal(report.holdout.trainingBands, 11)
  assert.equal(
    report.holdout.trainingSha256,
    '7072666018a93a4cbeeb70b8be87ee2cc61c9cfdbc3102d513dab99dbac0057f',
  )
  assert.equal(report.holdout.origins, 62)
  const by = report.holdout.horizons
  assert.deepEqual(
    [12, 24, 48, 'ETA'].map((h) => [
      by[h].mixed.scored,
      by[h].local.scored,
      by[h].single.scored,
    ]),
    [
      [45, 42, 22],
      [36, 33, 21],
      [33, 30, 18],
      [39, 36, 22],
    ],
  )
  const day = by[24].mixed
  assert.equal(day.exact, 0)
  assert.equal(day.interpolated, 36)
  assert.equal(Math.round(day.mae), 162578)
  assert.equal(
    Object.values(day.unscored).reduce((s, n) => s + n, 0),
    62 - day.scored,
  )
  assert.equal(Math.round(by[24].paired.mixedMae), 52379)
  assert.equal(report.holdout.adjacent.scored, 58)
  assert.deepEqual(report.holdout.adjacent.best, {
    origin: { at: 1794733500000, level: '7565312' },
    target: { at: 1794761340000, level: '7835202' },
    predictedAt: 1794761415792,
    errorMs: 75792,
  })
})

test('默认只读，跨时区结果一致，明确指定新目录才写入，重复运行保护已有结果', async (t) => {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'growth-calibration-'))
  t.after(() => temp.remove())
  const run = (tz, ...args) =>
    spawnSync(
      process.execPath,
      [fileURLToPath(new URL('./train-prior.mjs', import.meta.url)), ...args],
      {
        cwd: temp.path,
        encoding: 'utf8',
        env: { ...process.env, TZ: tz },
      },
    )
  const result = run('Asia/Shanghai')
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /7\/11/)
  assert.deepEqual(readdirSync(temp.path), [])
  const check = run('America/Los_Angeles', '--check')
  assert.equal(check.status, 0, check.stderr)
  assert.equal(check.stdout, result.stdout)
  assert.deepEqual(readdirSync(temp.path), [])
  const first = run('UTC', '--out', 'reports')
  assert.equal(first.status, 0, first.stderr)
  const target = join(temp.path, 'reports')
  assert.deepEqual(readdirSync(target).sort(), [
    'abc-baselines.json',
    'public-prior.json',
    'report.json',
  ])
  const report = readFileSync(join(target, 'report.json'), 'utf8')
  assert.deepEqual(JSON.parse(report), (await calibrate()).report)
  assert.deepEqual(
    readFileSync(join(target, 'abc-baselines.json')),
    readFileSync(new URL('../src/model-data/abc-baselines.json', import.meta.url)),
  )
  assert.equal(run('UTC', '--check', '--out', 'reports2').status, 1)
  assert.equal(run('UTC', '--out', 'reports2', '--out', 'reports3').status, 1)
  assert.notEqual(run('UTC', '--out', 'reports').status, 0)
  assert.equal(readFileSync(join(target, 'report.json'), 'utf8'), report)
  assert.notEqual(run('UTC', '--out', 'reports2', '--force').status, 0)
  assert.deepEqual(readdirSync(temp.path), ['reports'])
})
