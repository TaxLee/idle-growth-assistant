import { expect, it, vi } from 'vitest'
import { validateJournal } from './validate'
import { validateLegacy, type LegacyRun } from './legacy'
import { issuedProjections } from './legacyCurves'
import { blank, type Observation } from './model'
import { HOUR } from './time'
import { verificationWindow } from './legacyReferences'
import { timeline } from './timeline'
import { growthFloor } from './abc'
import { arrival, freeze, receipt, report, targets, validateReceipts } from './validation'
import { projections, weights } from './validation/models'
import { previousRuns } from './validation/legacy'

const at = (n: number) => Date.UTC(2025, 0, 1) + HOUR * n
function observation(n: number, level: number, playerId?: string): Observation {
  return {
    id: 'x' + n,
    level: String(level),
    source: 'manual',
    sequence: 0,
    time: { timestamp: at(n), timeZone: 'Asia/Shanghai', precision: 'minute' },
    firstKnownAt: at(n),
    playerId,
  }
}
function issue(rows: Observation[], previous?: LegacyRun): LegacyRun {
  const anchor = rows.at(-1)!
  const issued = anchor.firstKnownAt!
  const first = rows.findLast((r) => r.level === '1')!
  const source = rows.at(-2)!
  const gain = BigInt(anchor.level) ** 3n - BigInt(source.level) ** 3n
  const elapsedMs = issued - source.time.timestamp
  const interval = {
    modelId: 'last_positive_power_v1',
    rateAaPerDay: (Number(gain) / 1e18) * ((24 * HOUR) / elapsedMs),
    intervalRate: { gainRaw: String(gain), elapsedMs },
  }
  const edges: LegacyRun['edges'] = []
  if (previous) {
    const predicted = (['M0', 'M1', 'M2'] as const).map(
      (m) => arrival(issuedProjections(previous), m, anchor.level)! - previous.at,
    )
    edges.push({
      from: previous.origin,
      to: anchor.id,
      issued: previous.issued,
      ms: elapsedMs,
      predicted,
      loss: predicted.map((p) => Math.abs(Math.log(p / elapsedMs))),
    })
  }
  const selected = targets(anchor.level)
  const run: LegacyRun = {
    version: 'eta-1.0',
    id: 'eta-1.0:' + issued + ':' + anchor.id,
    origin: anchor.id,
    sequence: 0,
    level: anchor.level,
    issued,
    at: issued,
    cycle: 'cycle:' + first.id,
    inputs: rows.map((r) => [r.id, 0, r.firstKnownAt!]),
    goal: selected.goal,
    goalStatus: selected.goalStatus,
    targets: [],
    curves: { M0: interval, M1: interval, M2: interval, timed: interval, adjusted: false },
    calibration: { samples: [], factor: null, reason: '非转生首段' },
    weights: weights(edges),
    edges,
    policy: 'last_positive_power_v1/2026-12-10.1',
    reason: '',
    context: JSON.stringify([[], [], {}, first.id]),
  }
  run.targets = selected.targets.map((t) => ({
    ...t,
    eta: projections(issuedProjections(run), t.level),
  }))
  return run
}

it('新轮签发不展开无关的旧版输入，完整恢复仍逐笔核对', () => {
  const data = blank()
  data.observations.push(observation(0, 1), observation(1, 2e6))
  const prior = issue(data.observations)
  const inputs = vi.fn(() => prior.inputs)
  data.observations.push(observation(2, 1))
  const baseline = freeze(data, at(2))!
  data.validationRuns.push({
    ...prior,
    get inputs() {
      return inputs()
    },
  })
  const next = freeze(data, at(2))!
  expect(next).toEqual(baseline)
  expect(inputs).not.toHaveBeenCalled()
  validateLegacy(data)
  expect(inputs).toHaveBeenCalled()
  validateReceipts(data, [next])
})

it('旧版学习依赖跨过两条已删除的起点，原玩家身份仍阻止下一次跨号学习', () => {
  const data = blank()
  const named = observation(-1, 1, '001'),
    first = observation(0, 1),
    a = observation(1, 1e6),
    b = observation(2, 1.5e6),
    c = observation(3, 2e6),
    d = observation(4, 2.5e6, '002')
  const one = issue([named, first, a])
  const two = issue([first, a, b], one)
  const three = issue([first, b, c], two)
  data.validationRuns.push(three, two, one)
  data.observations.push(first, c, d)
  data.deletions = [named, a, b].map((row, i) => ({
    kind: 'observation',
    id: row.id,
    source: 'manual',
    row,
    deletedAt: at(1.5 + i),
  }))
  validateLegacy(data)
  expect(previousRuns(data, at(4), { origins: new Set([c.id]) })).toMatchObject([
    { origin: c.id, players: ['001'] },
  ])
  const latest = freeze(data, at(4))!
  expect(receipt(latest).edges).toEqual([])
  validateReceipts(data, [latest])
  validateJournal({ ...data, entries: [latest] })
  expect(report(data, at(4), [latest]).origins[2].targets[0].basis).toBe('玩家身份冲突')
  d.playerId = '001'
  const same = freeze(data, at(4))!
  expect(receipt(same).edges).toMatchObject([{ from: c.id, to: d.id }])
  validateReceipts(data, [same])
  validateJournal({ ...data, entries: [same] })
  data.validationRuns.shift()
  expect(() => validateJournal({ ...data, entries: [same] })).toThrow(/学习依据/)
})

it('旧凭据只重建末轮时仍核对前轮的每个输入，保留与起点同刻的全部记录', () => {
  const first = observation(0, 1)
  const past = observation(1, 30)
  const extra = { ...observation(2, 34), id: 'early' }
  const reset = observation(2, 1)
  const data = blank()
  data.observations = [first, past, extra, reset, observation(3, 100), observation(4, 200)]
  const run = issue(data.observations)
  data.validationRuns = [run]
  expect(verificationWindow(data, at(4)).observations.map((row) => row.id)).toEqual([
    'early',
    'x2',
    'x3',
    'x4',
  ])
  expect(() => validateLegacy(data)).not.toThrow()
  run.inputs[1][1] = 42
  expect(() => validateLegacy(data)).toThrow('预测验证')
})

it('乱序、同刻、降级、跨账号和环境变化下，与完整分轮的签发依据一致', () => {
  let seed = 380291
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0)
  for (let run = 0; run < 250; run++) {
    const data = blank()
    data.observations = Array.from({ length: 40 }, (_, i) => {
      const n = random() % 26
      return {
        ...observation(n, i % 7 === 0 ? 1 : (random() % 400) + 1),
        id: String(i),
        sequence: i,
      }
    })
    if (run % 4 === 1) {
      data.observations[0].playerId = '1'
      data.observations[2].playerId = '2'
    }
    if (run % 4 === 2) data.observations[3].observedRealm = '遗忘 IV'
    if (run % 4 === 3)
      data.events.push({
        id: 'version',
        type: 'version_change',
        gameVersion: 'v2',
        source: 'manual',
        sequence: 90,
        time: observation(13, 1).time,
      })
    const cutoff = at(random() % 26)
    const proof = (line: ReturnType<typeof timeline>) => {
      const group =
        line.current?.points.filter(
          (p) => p.evidenceSegment === line.latest?.evidenceSegment,
        ) ?? []
      return [
        line.environmentChanged,
        line.mixedPlayers,
        line.current?.points[0].id,
        group.map((p) => [p.id, p.realm, p.version]),
        growthFloor(group),
      ]
    }
    expect(proof(timeline(verificationWindow(data, cutoff), cutoff))).toEqual(
      proof(timeline(data, cutoff)),
    )
  }
})

it('整档回读逐项校验旧轮，核对新版凭据时无需再读无关联的上一轮', () => {
  const data = blank()
  data.observations.push(observation(0, 1), observation(1, 2000000))
  const prior = issue(data.observations)
  const getInputs = vi.fn(() => prior.inputs)
  data.validationRuns.push({
    ...prior,
    get inputs() {
      return getInputs()
    },
  })
  data.observations.push(observation(2, 1))
  data.entries.push(freeze(data, at(2))!)
  validateLegacy(data)
  const full = getInputs.mock.calls.length
  expect(full).toBeGreaterThan(0)
  getInputs.mockClear()
  validateJournal(data)
  expect(getInputs).toHaveBeenCalledTimes(full)
  prior.inputs[0][1] = 1
  expect(() => validateJournal(data)).toThrow(/预测验证/)
})

it('旧版签发和原生签发不能指向相同实测，旧轮中缺少学习边也不能绕过', () => {
  const data = blank()
  data.observations.push(observation(0, 1), observation(1, 1000000))
  const native = freeze(data, at(1))!
  data.validationRuns.push(issue(data.observations))
  data.entries.push(native)
  expect(() => validateJournal(data)).toThrow(/起点重复/)
  data.entries = []
  data.observations.push(observation(2, 1500000))
  const next = freeze(data, at(2))!
  data.entries.push(next)
  expect(receipt(next).edges).toHaveLength(1)
  data.observations.push(observation(3, 1))
  data.entries.push(freeze(data, at(3), undefined, data.entries)!)
  validateJournal(data)
  data.validationRuns = []
  expect(() => validateJournal(data)).toThrow(/学习依据|原始记录/)
})
