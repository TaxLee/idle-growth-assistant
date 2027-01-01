import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { importDomain } from './import-domain.mjs'
import { reference, evaluations } from './reports/evaluation.mjs'
import { run } from './backtest.mjs'

const { timeline } = await importDomain('timeline')
const { HOUR } = await importDomain('time')
const { blank } = await importDomain('model')
const { integerCubeRoot } = await importDomain('power')

const fixture = () => {
  const data = blank()
  data.observations = [
    [0, '500000'],
    [6, '750000'],
    [30, '1200000'],
    [30, '1'],
    [60, '3000000'],
  ].map(([h, level], i) => ({
    id: 'p' + i,
    source: 'manual',
    sequence: i,
    level,
    time: { timestamp: h * HOUR, timeZone: data.settings.timeZone, precision: 'minute' },
  }))
  return data
}

test('每个同刻实测都能作起点，插值使用 L³，定时取末笔且达标看首次越过', () => {
  const data = fixture()
  const line = timeline(data, 60 * HOUR)
  const mid = (750000n ** 3n + 1200000n ** 3n) / 2n
  const timed = reference(line, 1, 12)
  assert.equal(timed.status, 'interpolated')
  assert.equal(timed.actualPowerRaw, String(mid))
  assert.equal(timed.actualLevel, String(integerCubeRoot(mid)))
  assert.equal(timed.bracketHours, 24)
  assert.equal(reference(line, 1, 24).status, 'conditions_changed')
  assert.equal(reference(line, 1, 48).status, 'conditions_changed')
  const crossing = reference(line, 1, 'ETA')
  assert.equal(crossing.targetLevel, '1000000')
  assert.equal(crossing.leftId, 'p1')
  assert.equal(crossing.rightId, 'p2')
  assert.equal(
    crossing.actualAt,
    6 * HOUR +
      Number((86400000n * (1000000n ** 3n - 750000n ** 3n)) / (1200000n ** 3n - 750000n ** 3n)),
  )
  assert.equal(reference(line, 2, 'ETA').status, 'conditions_changed')
  assert.equal(reference(line, 3, 'ETA').status, 'wide_bracket')
  assert.equal(reference(line, 4, 'ETA').status, 'no_followup')
})

test('训练只读当时可见的前缀，修订与后续同刻换境不改变已经发出的预测', () => {
  const data = fixture()
  const row = () =>
    evaluations(data, 60 * HOUR).find(
      (r) => r.originId === 'p1' && r.mode === 'AUTO' && r.horizon === 12,
    )
  const original = row()
  assert.equal(original.status, 'interpolated')
  const old = data.observations[0]
  data.observations[0] = {
    ...old,
    level: '600000',
    editedAt: 55 * HOUR,
    revisions: [{ until: 55 * HOUR, row: old }],
  }
  const last = data.observations[1]
  data.events.push({
    id: 'upgrade',
    sequence: last.sequence + 1,
    source: 'manual',
    time: last.time,
    type: 'upgrade',
    upgradeName: '三维',
  })
  assert.equal(row().predictedLevel, original.predictedLevel)
  assert.equal(row().status, 'conditions_changed')
  data.observations[0].revisions = []
  assert.equal(row().status, 'unreplayable_history')
})

async function destination(t) {
  const dir = await mkdtemp(join(tmpdir(), 'growth-report-'))
  t.after(() => rm(dir, { force: true, recursive: true }))
  return dir
}
const read = (folder, file) => readFile(join(folder, file), 'utf8')
const json = async (folder, file) => JSON.parse(await read(folder, file))

test('默认公开 TXT 各轮各模式逐项回测，汇总不把无样本当作零误差', async (t) => {
  const dir = await destination(t)
  await run(['--output', dir])
  const s = await json(dir, 'summary.json')
  assert.equal(s.observations, 341)
  assert.equal(s.cycles, 17)
  assert.equal(s.summary.length, 28)
  assert.equal(
    s.summary.every((r) => r.candidates === 341),
    true,
  )
  assert.equal(s.summary.find((r) => r.mode === 'HISTORICAL').maeLevel, null)
  const csv = await read(dir, 'origins.csv')
  assert.equal(csv.trim().split('\n').length, 9549)
  assert.equal(
    createHash('sha256').update(csv).digest('hex'),
    '4641d1d9b9d00f77f2e2db5c58df51c5a050adb2da11e11fed8f9e8fca6bb2cb',
  )
  assert.equal(
    s.summary.find((r) => r.mode === 'RECENT' && r.horizon === 24).commonOrigins.scored,
    213,
  )
  assert.match(s.codeSha256, /^[a-f0-9]{64}$/)
})

test('ETA 历史输出可由公开的逐条 CSV 校验，合成误差独立列出', async (t) => {
  const dir = await destination(t)
  await run(['--eta', dir])
  const csv = await read(dir, 'history.csv')
  assert.equal(
    createHash('sha256').update(csv).digest('hex'),
    '72fc23020bb56ab3360a28a194a6785845fd3288bef347155308ef5331ab68c2',
  )
  const history = await json(dir, 'history.json')
  assert.equal(history.origins.length, 341)
  const s = await json(dir, 'summary.json')
  assert.deepEqual(
    s.summary.all.map((m) => m.count),
    [437, 473, 473, 473, 473],
  )
  assert.equal(s.summary.player[1].total, 0)
  assert.equal(s.observations, 341)
  assert.equal(s.summary.all[1].maeMs, 37627107.773784354)
  assert.equal(s.baseline[1].count, 12)
  assert.equal(s.baseline[1].maeMs, 1014235.25)
  assert.equal((await json(dir, 'synthetic.json')).length, 2080)
  assert.equal((await json(dir, 'inversion.json')).length, 264)
  assert.deepEqual(
    s.consistency.map((c) => c.mismatches),
    [0, 132, 132, 0, 0],
  )
  assert.equal(s.summary.paired.length, 7)
  assert.equal(s.summary.paired[1].changedOrigins, 3)
  assert.equal(s.summary.byEvidence[0].models[1].count, 0)
  assert.equal(s.summary.byEvidence[1].models[1].count, 473)
  for (const [file, hash] of Object.entries({
    // Frozen, pre-change 2027-01-01.1 output on Node 24.24.0. The detailed
    // JSON differs on Linux x64. All platforms must match the same CSV,
    // integer errors, inversion and synthetic fixtures checked above/below.
    'history.json':
      process.platform === 'linux' && process.arch === 'x64'
        ? '0eef2d0618fe8763ebd643546f7a0b40c339ea3a4cbcae969a0af9fcc04f50bf'
        : '27703d533ed212289f96f239491dc12c5d83434ddc5a640f4f7203de668861c6',
    'inversion.json': '120c4ceff2b79d54d5c96c2520598760a763308a57858095a2fdf3498f0e2b95',
    'synthetic.json': 'ebc26155bc02d0d9b4a247dd70d980470e14efd986d22e3b5142d58be8d11608',
  }))
    assert.equal(
      createHash('sha256')
        .update(await read(dir, file))
        .digest('hex'),
      hash,
      file,
    )
})

test('选窗冻结在上海 12 月 8 日，保留全部起点和候选对照', async (t) => {
  const dir = await destination(t)
  await run([
    '--windows',
    '--output',
    join(dir, 'report.json'),
    '--origins',
    join(dir, 'choices.jsonl'),
  ])
  const summary = await json(dir, 'report.json')
  assert.equal(summary.observations, 335)
  assert.equal(Object.keys(summary.groups).length, 6)
  const g = summary.groups['time-24h']
  assert.equal(g.adaptive.candidates, 335)
  assert.equal(Object.keys(g.candidates).length, 9)
  assert.equal(g.adaptive.reasons.exact, 2)
  const choices = await read(dir, 'choices.jsonl')
  assert.equal(choices.trim().split('\n').length, 1340)
  assert.equal(
    createHash('sha256').update(choices).digest('hex'),
    'a0e4b5bcbad7cb27f921fce2bab9ad4dcbbd868147faa71523ef75e1ff845ec9',
  )
  assert.equal(summary.cutoff, '2026-12-08T10:02:00+08:00')
  const selected = summary.groups['eta-to-750000'].adaptive
  assert.equal(selected.pairedAuto.origins, 112)
  assert.equal(selected.additional.origins, 1)
  assert.equal(selected.pairedModel.etaMaeHours, 1.6817149451323958)
  // Stop the replay before a known crossing. Replaying with more follow-up
  // later may score the previously frozen choice but cannot change it.
  const early = join(dir, 'earlier')
  await run(['--windows', '--cutoff', '2026-08-16 20:35', early])
  const last = JSON.parse((await read(early, 'origins.jsonl')).trim().split('\n').at(-1))
  const observed = choices
    .trim()
    .split('\n')
    .map(JSON.parse)
    .find((r) => r.originId === last.originId && r.horizon === 'ETA')
  assert.equal(last.mode, 'adjacent-12')
  assert.equal(last.mode, observed.mode)
  assert.equal(last.reason, observed.reason)
  assert.equal(last.status, 'no_followup')
  assert.equal(observed.status, 'interpolated')
  assert.deepEqual((await json(early, 'summary.json')).knownEvents, [])
})

test('另传历史不加作者事件，错误格式拒绝整份文件，禁用输出覆盖输入', async (t) => {
  const dir = await destination(t)
  const input = join(dir, 'custom.txt')
  const source = '2026.12.02\n00:00 1\n12:00 600000\n'
  await writeFile(input, source)
  await run(['--output', dir, '--input', input])
  assert.deepEqual((await json(dir, 'summary.json')).knownEvents, [])
  await assert.rejects(
    run(['--windows', '--output', input, '--input', input]),
    /覆盖|路径|文件/,
  )
  assert.equal(await readFile(input, 'utf8'), source)
  await writeFile(input, source + '13:00 -12\n')
  await assert.rejects(run(['--output', dir, '--input', input]), /行/)
  await assert.rejects(run(['--windows', '--eta']), /同时/)
})

test('随访只比对实际使用的玩家和截点内的事件，同刻后续换人只影响定时末笔', () => {
  const data = fixture()
  data.observations = data.observations.slice(0, 3).map((row) => ({ ...row, playerId: '001' }))
  const endpoint = data.observations[2]
  const mixed = {
    ...endpoint,
    id: 'other-player',
    sequence: endpoint.sequence + 1,
    playerId: '002',
  }
  data.observations.push(mixed)
  const observed = timeline(data, 60 * HOUR)
  assert.equal(reference(observed, 1, 24).status, 'conditions_changed')
  assert.equal(reference(observed, 1, 'ETA').status, 'interpolated')
  data.observations.splice(2, 1)
  assert.equal(reference(timeline(data, 60 * HOUR), 1, 12).status, 'conditions_changed')
  assert.equal(reference(timeline(data, 60 * HOUR), 1, 'ETA').status, 'conditions_changed')
  data.observations.pop()
  data.events.push({
    id: 'later',
    source: 'manual',
    type: 'upgrade',
    upgradeName: '强化',
    sequence: 7,
    time: endpoint.time,
  })
  const result = evaluations(data, 18 * HOUR)
  assert.ok(result.every((row) => row.status === 'no_followup'))
})

test('更正测量时间后，预测保留原时间，移到将来的输入不参与自身评分', () => {
  const data = fixture()
  data.observations = data.observations.slice(0, 2)
  const b = data.observations[1]
  const revisedAt = 40 * HOUR
  data.observations[1] = {
    ...b,
    time: { ...b.time, timestamp: 18 * HOUR },
    editedAt: revisedAt,
    revisions: [{ until: revisedAt, row: b }],
  }
  const result = evaluations(data, 60 * HOUR).find(
    (row) => row.mode === 'AUTO' && row.horizon === 12 && row.originId === b.id,
  )
  assert.equal(result.originAt, 6 * HOUR)
  assert.equal(result.status, 'no_followup')
  data.observations.push({
    ...b,
    id: 'new',
    sequence: 3,
    level: '900000',
    time: { ...b.time, timestamp: 18 * HOUR },
  })
  const checked = evaluations(data, 60 * HOUR).find(
    (row) => row.mode === 'AUTO' && row.horizon === 12 && row.originId === b.id,
  )
  assert.equal(checked.status, 'exact')
  assert.equal(checked.rightId, 'new')
})

test('非法大数误差和旧删除缺证据分别计入覆盖分母', () => {
  const data = fixture()
  data.observations = data.observations.slice(0, 3)
  data.observations[2].level = '9'.repeat(256)
  const compare = () =>
    evaluations(data, 60 * HOUR).find(
      (row) => row.mode === 'AUTO' && row.originId === 'p1' && row.horizon === 24,
    )
  assert.equal(compare().status, 'numeric_range')
  data.deletions = [{ id: 'lost', kind: 'observation', source: 'manual' }]
  assert.equal(compare().status, 'unreplayable_history')
  data.deletions = [{ id: 'lost', kind: 'observation', source: 'manual', deletedAt: 0 }]
  assert.equal(compare().status, 'numeric_range')
})

test('另传 CSV 使用指定时区和截点，隐藏备注，跳过公开历史的附加实验', async (t) => {
  const dir = await destination(t)
  const input = join(dir, 'source.csv')
  await writeFile(
    input,
    'observedAt,level,note\n2026-12-01 12:00,1,私有备注\n2026-12-01 13:00,1000000,较早\n2026-12-01 14:00,2000000,较晚\n',
  )
  await run(['--eta', '--input', input, '--zone', 'UTC', '--cutoff', '2026-12-01 13:00', dir])
  const summary = await json(dir, 'summary.json')
  assert.equal(summary.observations, 2)
  assert.equal(summary.asOf, Date.parse('2026-12-01T13:00:00Z'))
  assert.equal(summary.baseline, undefined)
  assert.deepEqual(await json(dir, 'synthetic.json'), [])
  assert.ok(!(await read(dir, 'history.csv')).includes('私有备注'))
  assert.ok(!(await read(dir, 'history.json')).includes('私有备注'))
})

test('定时检验取目标时刻按顺序的最后实测，达标检验仍使用首次越过的证据', () => {
  const data = fixture()
  data.observations[2].level = '1100000'
  data.observations[3].level = '1200000'
  const both = timeline(data, 60 * HOUR)
  assert.equal(reference(both, 1, 24).actualLevel, '1200000')
  assert.equal(reference(both, 1, 'ETA').rightId, 'p2')
  data.observations[3].level = '1'
  assert.equal(reference(timeline(data, 60 * HOUR), 1, 24).status, 'conditions_changed')
})

test('拟合读数在签发后移到起点之后，若构成下降则中止两类随访', () => {
  const data = fixture()
  data.observations = [
    [0, '1'],
    [2, '500000'],
    [8, '1000000'],
    [16, '2000000'],
    [20, '2100000'],
  ].map(([h, level], i) => ({
    ...data.observations[i],
    level,
    time: { ...data.observations[i].time, timestamp: h * HOUR },
  }))
  const moved = data.observations[1]
  data.observations[1] = {
    ...moved,
    time: { ...moved.time, timestamp: 12 * HOUR },
    editedAt: 18 * HOUR,
    revisions: [{ until: 18 * HOUR, row: moved }],
  }
  const scores = evaluations(data, 24 * HOUR).filter(
    (r) =>
      r.originId === 'p2' && r.mode === 'AUTO' && (r.horizon === 12 || r.horizon === 'ETA'),
  )
  assert.deepEqual(
    scores.map((s) => s.status),
    ['conditions_changed', 'conditions_changed'],
  )
})
