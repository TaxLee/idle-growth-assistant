import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import source from '../../fixtures/level_history_2026.txt?raw'
import reference from '../../fixtures/power_regression.json'
import { blank, type Entry, type History, type Observation } from './model'
import { confirmedRealm, timeline } from './timeline'
import { HOUR } from './time'
import { parseText } from './text'
import { forecast } from './forecast'
import { remapValidation } from './validation/receipt'
import { validateJournal } from './validate'
import { fromVersions } from './validation/evidence'
import {
  arrival,
  filterReport,
  freeze,
  levelAfter,
  receipt,
  replay,
  replayReport,
  report,
  targets,
  validateReceipt,
  validateReceipts,
  validationFile,
} from './validation'

const t = (hour: number) => Date.parse('2026-12-14T00:00:00+08:00') + hour * HOUR
const read = (h: number, n: number, fields: Partial<Observation> = {}): Observation => ({
  source: 'manual',
  id: 'read-' + h,
  sequence: 1,
  level: String(n),
  firstKnownAt: t(h),
  time: { timestamp: t(h), timeZone: 'Asia/Shanghai', precision: 'second' },
  ...fields,
})
function history(...rows: Observation[]): History {
  return { ...blank(), observations: rows }
}
const previous = [0, 24, 48].flatMap((h) => [read(h, 1), read(h + 4, 2e6), read(h + 8, 3.2e6)])
function firstRound(): History {
  return { ...history(...previous, read(72, 1), read(76, 2e6)), events: [confirmedRealm()] }
}
function requireEntry(entry?: Entry) {
  if (!entry) throw new Error('应生成一条预测验证记录')
  return entry
}

describe('按实测冻结', () => {
  it('不把同一实测的重试、已达标和无效目标当作新样本', () => {
    expect(freeze(history(), t(2))).toBeUndefined()
    const data = history(read(1, 5.2e6))
    const run = requireEntry(freeze(data, t(1), '8,000,000级'))
    expect(freeze(data, t(2), '9000000', [run])).toBeUndefined()
    expect(receipt(run).targets.map((r) => [r.level, r.rank, r.player])).toEqual([
      ['6000000', 1, false],
      ['7000000', 2, false],
      ['8000000', 3, true],
    ])
    expect(targets('6000000', '6000000').goalStatus).toEqual('已达标')
    expect(targets('6000000', '5级半').goalStatus).toEqual('输入无效')
    expect(targets('6000000', '  ').goalStatus).toEqual('未设置')
    expect(targets('999999999999999999999999').targets[0].level).toBe(
      '1000000000000000000000000',
    )
  })

  it('现行模型按原实测起算，校准只读取已完成的可比历史', () => {
    const data = firstRound()
    const run = receipt(requireEntry(freeze(data, t(77))))
    expect(run.at).toBe(t(76))
    expect(run.issued).toBe(t(77))
    expect(run.calibration.factor).toBeCloseTo(3.096, 12)
    expect(run.calibration.samples.map((s) => s.missingTalent)).toEqual([true, true, true])
    for (const target of run.targets) {
      const live = forecast(timeline(data, t(77)), { kind: 'level', level: target.level })
      expect(target.eta.M1).toBe(live.at)
      expect(target.eta.M3).toBe(target.eta.M1)
      expect(target.eta.M4).toBe(target.eta.M2)
    }
    expect(run.targets[0].eta).toMatchObject({ M0: t(76) + 34200001, M2: t(76) + 11046512 })
    data.observations.at(-1)!.observedRealm = '遗忘次元 · 异能 IV'
    expect(receipt(requireEntry(freeze(data, t(77)))).calibration.factor).toBeCloseTo(3.096, 12)
    data.observations.at(-1)!.observedRealm = '遗忘次元 · 异能 V'
    expect(receipt(requireEntry(freeze(data, t(77)))).calibration.factor).toBeNull()
    expect(data.events).toEqual([confirmedRealm()])
  })

  it('第一条秘境标签不把未知环境的旧速度带入 M0', () => {
    const data = history(
      read(0, 2e6),
      read(4, 2.1e6),
      read(8, 2.5e6, { observedRealm: '平原' }),
    )
    const result = receipt(requireEntry(freeze(data, t(8))))
    expect(result.targets[0].eta.M0).toBeNull()
    expect(result.curves.M0).toBeUndefined()
    const early = requireEntry(freeze(data, t(4), '2450000'))
    data.observations.push(read(12, 2550000), read(16, 2630000))
    expect(report(data, t(16), [early]).origins[0].targets[0].basis).toMatch(/环境变化/)
    const runs = replay(data, t(16)).map(receipt)
    expect(runs.map((r) => r.edges.length)).toEqual([0, 0, 0, 0, 1])
    expect(runs[3].curves.M0?.rate).toBeCloseTo(5.73825, 9)
  })

  it('合并别名只重映射记录引用，保留同名目标、玩家标识与原载荷', () => {
    const data = firstRound()
    const origin = data.observations.at(-1)!
    origin.id = '5000000'
    origin.playerId = origin.id
    const old = requireEntry(freeze(data, t(76), '5000000'))
    data.observations.push(read(86, 5.4e6))
    const later = requireEntry(freeze(data, t(86), undefined, [old]))
    const original = old.payload
    expect(remapValidation(old, new Map([['unrelated', 'name']]))).toBe(old)
    const ids = new Map(data.observations.map((o) => [o.id, 'new-' + o.id]))
    const rows = data.observations.map((o) => ({ ...o, id: ids.get(o.id)! }))
    const local = [old, later].map((e) => remapValidation(e, ids))
    expect(old.payload).toBe(original)
    expect(receipt(local[0])).toMatchObject({
      origin: 'new-5000000',
      players: ['5000000'],
      goal: { level: '5000000' },
    })
    expect(receipt(local[1]).edges[0]).toMatchObject({ from: 'new-5000000', to: 'new-read-86' })
    validateReceipts({ ...data, observations: rows }, local)
  })
  it('旧版重复导入的记录沿用原凭据获知时间，不改变本档或泄漏未来时点', async () => {
    const { rows } = await parseText('2026.01.01\n08:00 500', 'txt', 'Asia/Shanghai')
    const at = Date.UTC(2026, 0, 1)
    const row = { ...rows[0], firstKnownAt: at + 100 }
    const data = history(row)
    const snapshot = fromVersions(data, [[row.id, 0, at + 1]], at + 1, true)
    expect(snapshot.observations[0].firstKnownAt).toBe(at + 1)
    expect(row.firstKnownAt).toBe(at + 100)
    expect(replay(data, at + 1)).toHaveLength(0)
    expect(() => fromVersions(data, [[row.id, 0, at + 2]], at + 1, true)).toThrow(/预测验证/)
    expect(() => fromVersions(data, [[row.id, 0, at + 1]], at + 1)).toThrow(/预测验证/)
  })

  it('同一导入起点有两份旧签发时，保留后来实测原本学习的准确版本', async () => {
    const { rows, source } = await parseText(
      '2026.01.01\n08:00 1\n12:00 2000000',
      'txt',
      'Asia/Shanghai',
    )
    const data = blank()
    const at = rows[1].time.timestamp
    data.sources.push(source)
    data.observations = rows.map((row) => ({ ...row, firstKnownAt: at + 1 }))
    const prior = receipt(requireEntry(freeze(data, at + 1)))
    const {
      origin,
      cycle,
      sequence,
      level,
      targets,
      weights,
      goal,
      goalStatus,
      calibration,
      edges,
      policy,
    } = prior
    const interval = {
      modelId: 'last_positive_power_v1',
      rateAaPerDay: 48,
      intervalRate: { gainRaw: '7999999999999999999', elapsedMs: 4 * HOUR },
    }
    const legacy = (offset: number) => ({
      version: 'eta-1.0',
      id: 'eta-1.0:' + (at + offset) + ':' + origin,
      origin,
      cycle: 'cycle:' + cycle,
      sequence,
      level,
      at,
      issued: at + offset,
      inputs: rows.map((row) => [row.id, 0, at + offset]),
      curves: { M0: interval, M1: interval, M2: interval, timed: interval, adjusted: false },
      calibration,
      weights,
      edges,
      policy,
      reason: '',
      context: JSON.stringify([[], [], {}, cycle]),
      goal,
      goalStatus,
      targets,
    })
    data.validationRuns.push(legacy(1))
    const now = at + 6 * HOUR
    data.observations.push(
      read(1, 3500000, { firstKnownAt: now, time: { ...rows[1].time, timestamp: now } }),
    )
    const saved = requireEntry(freeze(data, now))
    expect(receipt(saved).edges[0]).toMatchObject({
      issued: at + 1,
      predicted: [62775001, 62775001, 62775001],
    })
    data.validationRuns.push(legacy(100))
    validateReceipts(data, [saved])
    validateJournal({ ...data, entries: [saved] })
    expect(report(data, at + 1, [saved]).origins.map((r) => r.issued)).toEqual([at + 1])
    expect(report(data, now, [saved]).origins.map((r) => r.issued)).toEqual([
      at + 1,
      at + 100,
      now,
    ])
    data.validationRuns.shift()
    expect(() => validateJournal({ ...data, entries: [saved] })).toThrow(/学习依据/)
    expect(() => validateReceipts(data, [saved])).toThrow(/学习依据/)
  })

  it('每段只学习一次，两个组合的权重和毫秒边界各自可回算', () => {
    const data = firstRound()
    const e = requireEntry(freeze(data, t(76)))
    data.observations.push(read(86, 5.4e6))
    const second = requireEntry(freeze(data, t(86), undefined, [e]))
    const r = receipt(second)
    expect(r.edges).toHaveLength(1)
    expect(r.weights.M3).toBeCloseTo(0.5, 8)
    expect(r.weights.M4).toBeCloseTo(0.7558593744512659, 10)
    for (const m of ['M3', 'M4'] as const) {
      const duration = arrival(r, m, '6000000')! - r.at
      expect(BigInt(levelAfter(r, m, duration)!)).toBeGreaterThanOrEqual(6000000n)
      expect(BigInt(levelAfter(r, m, duration - 1)!)).toBeLessThan(6000000n)
    }
    data.observations.push(read(87, 5.4e6))
    expect(
      receipt(requireEntry(freeze(data, t(87), undefined, [e, second]))).edges,
    ).toHaveLength(1)
    data.observations.push(read(88, 2e6))
    expect(
      receipt(requireEntry(freeze(data, t(88), undefined, [e, second]))).edges,
    ).toHaveLength(0)
  })

  it('跨引擎的末位浮点舍入不作损坏处理，原始分数与时间仍逐位核对', () => {
    const data = firstRound()
    const first = requireEntry(freeze(data, t(76)))
    data.observations.push(read(86, 5.4e6))
    const second = requireEntry(freeze(data, t(86), undefined, [first]))
    const r = receipt(second)
    r.edges[0].loss[0] += 4 * Number.EPSILON
    const patched = () => ({ ...second, payload: JSON.stringify(r) })
    expect(() => validateReceipts(data, [first, patched()])).not.toThrow()
    const segment = r.curves.M0!.pieces[0]
    segment.num = String(BigInt(segment.num) + 1n)
    expect(() => validateReceipts(data, [first, patched()])).toThrow(/预测验证/)
  })

  it('新目标超过安全整数时，原始读数与里程碑仍保留，未来等级不出值', () => {
    const data = history(read(1, 1), read(3, 1e6, { level: '9007199254740993000000' }))
    const e = requireEntry(freeze(data, t(3)))
    const r = receipt(e)
    expect(r.targets[0].level).toBe('9007199254740994000000')
    expect(Object.values(r.targets[0].eta)).toEqual(Array(5).fill(null))
    const hours = report(data, t(3), [e]).origins[0].levels[1]
    expect(hours.scores.every((s) => s.estimated === null)).toBe(true)
  })

  it('按冻结时间核验修订版及删除镜像，曲线或旧值被改写时拒绝恢复', () => {
    const first = read(0, 100)
    const version = { ...first, level: '101', editedAt: t(2) }
    const edited = {
      ...version,
      level: '102',
      editedAt: t(6),
      revisions: [
        { until: t(2), row: first },
        { until: t(6), row: version },
      ],
    }
    const data = history(read(3, 200))
    data.deletions.push({
      id: first.id,
      kind: 'observation',
      source: 'manual',
      row: edited,
      deletedAt: t(8),
    })
    const entry = requireEntry(freeze(data, t(4)))
    expect(receipt(entry).inputs).toContainEqual([first.id, 1, t(0)])
    validateReceipt(entry)
    validateReceipts(data, [entry])
    const fake = receipt(entry)
    fake.targets[0].eta.M0 = t(7)
    expect(() => validateReceipt({ ...entry, payload: JSON.stringify(fake) })).toThrow(
      /预测验证/,
    )
    version.level = '199'
    expect(() => validateReceipts(data, [entry])).toThrow(/预测验证/)
  })
})

describe('无未来信息的回放', () => {
  const a = read(0, 1),
    b = read(4, 1000000),
    c = read(7, 1200000)
  it('同刻只取不晚于来源位置且已获知的读数，批量模拟保留最后一次测速', () => {
    const x = read(4, 1100000, { sequence: 2, id: 'late', firstKnownAt: t(10) })
    const prefix = replay(history(a, b, c), t(7))
    const withLate = replay(history(c, x, b, a), t(10))
    expect(withLate.map((e) => receipt(e).origin)).toEqual([a.id, b.id, x.id, c.id])
    expect(withLate[1]).toEqual(prefix[1])
    expect(withLate[3]).toEqual(prefix[2])
    const batch = history(...[c, x, b, a].map((row) => ({ ...row, firstKnownAt: t(11) })))
    expect(receipt(replay(batch, t(11))[3]).edges).toMatchObject([{ from: x.id, to: c.id }])
  })
  it('回放使用当时的版本，包括后来删除和移到未来的实测，缺失版本时跳过不完整前缀', () => {
    const prefix = replay(history(a, b, c), t(7))
    const moved = {
      ...b,
      time: read(15, 1).time,
      editedAt: t(9),
      revisions: [{ until: t(9), row: b }],
    }
    const data = history(a, moved, c)
    expect(replay(data, t(8))).toEqual(prefix)
    expect(replay(data, t(10))).toEqual([prefix[0], prefix[2]])
    const removed = history(a, c)
    removed.deletions.push({
      id: b.id,
      kind: 'observation',
      source: 'manual',
      row: b,
      deletedAt: t(9),
    })
    expect(replay(removed, t(10))).toEqual([prefix[0], prefix[2]])
    const unknown = { ...moved, revisions: undefined }
    expect(replay(history(a, unknown, c), t(8))).toEqual([prefix[0]])
  })
  it('后移的训练样本不可兼作随访，可跳到独立实测', () => {
    const moved = {
      ...b,
      time: read(8, 1).time,
      level: '2300000',
      editedAt: t(9),
      revisions: [{ until: t(9), row: b }],
    }
    const data = history(a, moved, c, read(11, 3000000))
    const check = (h: number) =>
      report(data, t(h), replay(data, t(h))).origins.find((o) => o.at === t(7))!
    expect(replayReport(data, t(11))).toEqual(report(data, t(11), replay(data, t(11))))
    expect(check(9).targets[0].basis).toMatch(/等待/)
    expect(check(11).targets[0].bracket).toMatchObject({ left: t(7), right: t(11) })
  })
  it('两代身份凭据都已删除时，匿名新起点不能继承有冲突的学习记录', () => {
    const data = history(a, c, read(11, 2100000), read(14, 3.2e6))
    data.deletions = [
      {
        id: b.id,
        row: { ...b, playerId: '001' },
        deletedAt: t(8),
        kind: 'observation',
        source: 'manual',
      },
      {
        id: 'read-9',
        row: read(9, 1500000, { playerId: '002' }),
        deletedAt: t(12),
        kind: 'observation',
        source: 'manual',
      },
    ]
    const archive = replay(data, t(14))
    const latest = receipt(archive.at(-1)!)
    expect(latest.edges).toEqual([])
    expect(latest.weights).toEqual({ M3: 1, M4: 1 })
    const first = report(data, t(14), archive).origins[0]
    expect(first.targets[0]).toMatchObject({ basis: '神力插值', bracket: { right: t(7) } })
    expect(first.targets[1]).toMatchObject({ basis: '玩家身份冲突', bracket: null })
  })
  it('同轮中途获知的前轮修订只影响此后起点，不能复用修订前的训练前缀', () => {
    const sample = (h: number, level: number) => read(h - 400, level)
    const old = sample(4, 1000000)
    const prefix = [
      sample(0, 1),
      sample(2, 900000),
      old,
      sample(6, 1),
      sample(8, 900000),
      sample(10, 2e6),
      sample(12, 1),
      sample(14, 900000),
      sample(16, 3e6),
    ]
    const current = [sample(20, 1), sample(22, 900000)]
    const amended = {
      ...old,
      level: '4000000',
      editedAt: t(-379),
      revisions: [{ row: old, until: t(-379) }],
    }
    const run = (rows: Observation[]) =>
      replay(history(...rows, ...current), t(-378))
        .slice(-2)
        .map(receipt)
    const updated = run(prefix.map((x) => (x === old ? amended : x)))
    const earlier = run(prefix)
    const corrected = run(prefix.map((x) => (x === old ? { ...old, level: amended.level } : x)))
    expect(updated[0].targets).toEqual(earlier[0].targets)
    expect(updated[1].targets).toEqual(corrected[1].targets)
    expect(updated[1].targets[0].eta.M1).not.toEqual(earlier[1].targets[0].eta.M1)
  })
  it('同刻新一轮及晚到的环境变更无法影响刚结束的实测', () => {
    const before = replay(history(a, b, c), t(7))
    const start = read(7, 1, { id: 'new-cycle', sequence: 2 })
    const latest = read(7, 3e7, { id: 'future', sequence: 4 })
    const data = history(a, b, latest, start, c)
    data.events.push({
      type: 'realm_change',
      id: 'other',
      sequence: 3,
      source: 'manual',
      realmName: '新秘境',
      time: start.time,
      firstKnownAt: t(8),
    })
    const after = replay(data, t(10))
    expect(after.slice(0, 3)).toEqual(before)
    expect(receipt(after[3]).targets[0].eta.M1).toBeNull()
    expect(receipt(after[3]).inputs.map((x) => x[0])).not.toContain('other')
  })
  it('更换玩家后停止学习和评分，保留此前独立完成的样本', () => {
    const old = { ...b, playerId: '001' }
    const data = history(a, c, read(8, 2.1e6), read(12, 3.1e6, { playerId: '002' }))
    data.deletions.push({
      id: old.id,
      source: 'manual',
      kind: 'observation',
      row: old,
      deletedAt: t(10),
    })
    const all = replay(data, t(12))
    const r = report(data, t(12), all)
    expect(receipt(all.at(-1)!).edges).toHaveLength(0)
    expect(r.origins[1].targets[0]).toMatchObject({ usable: true, bracket: { right: t(8) } })
    expect(r.origins[1].targets[1]).toMatchObject({ basis: '玩家身份冲突', bracket: null })
  })
})

describe('验证报告', () => {
  it('仅限制首次跨越的单段时长，实测、插值、等待、过宽与迟录分列', () => {
    const data = history(read(0, 1), read(5, 1700000))
    const entry = requireEntry(freeze(data, t(5)))
    data.observations.push(read(25, 1900000), read(42, 3000000), read(67, 4500000))
    const result = (h: number) => report(data, t(h), [entry]).origins[0].targets
    expect(result(30)[0].basis).toMatch(/等待/)
    expect(result(67).map((x) => x.basis)).toEqual([
      '神力插值',
      '实测命中',
      '间隔为零或超过 24 小时',
    ])
    const late = requireEntry(freeze(data, t(15)))
    data.observations[2].level = '2000000'
    const o = report(data, t(25), [late]).origins[0]
    expect(o.targets[0].basis).toMatch(/包含生成时刻/)
    expect(o.levels[1].status).toMatch(/过期/)
  })
  it('按玩家目标筛选导出，重算分母并屏蔽编号、身份、来源、截图及备注', () => {
    const data = history(
      read(0, 4.2e6, {
        playerId: 'private-id',
        playerName: 'private-player',
        note: 'private-note',
      }),
    )
    const a = requireEntry(freeze(data, t(0)))
    data.observations.push(read(6, 5730000, { screenshotText: 'private-ocr' }))
    const b = requireEntry(freeze(data, t(6), '8000000', [a]))
    data.observations.push(read(18, 8200000))
    const c = requireEntry(freeze(data, t(18), '12000000', [a, b]))
    const result = filterReport(report(data, t(18), [a, b, c]), { target: 'player' })
    expect(result.origins.map((x) => x.level)).toEqual(['5730000', '8200000'])
    expect(result.summary.all[1]).toMatchObject({ total: 2, count: 1 })
    expect(validationFile(result, 'csv').trim().split('\n')).toHaveLength(11)
    for (const kind of ['csv', 'json'] as const)
      expect(validationFile(result, kind)).not.toMatch(/read-|private-|playerId|screenshotText/)
  })
  it('整批无环境导入按轮计算与逐条完整截断的全部结果一致，含同刻、下降、跨轮', () => {
    const rows: Observation[] = []
    for (let n = 0; n < 95; n++) {
      const level = n % 8 === 0 ? 1 : ((n % 7) + 1) * 242119
      const h = Math.floor(n / 2)
      rows.push(read(h, level, { id: 'batch-' + n, sequence: n, firstKnownAt: t(50) }))
    }
    const data = history(...rows.reverse())
    const worker = replayReport(data, t(51))
    const expected = report(data, t(51), replay(data, t(51)))
    expect(worker).toEqual(expected)
    expect(worker.origins).toHaveLength(95)
  })

  it('上海时间 12 月 10 日 10:22 的 341 条记录，按先前整轮训练并逐毫秒复核五种 ETA', async () => {
    const data = history(...(await parseText(source, 'txt', 'Asia/Shanghai')).rows)
    data.events.push(confirmedRealm())
    const cutoff = Date.parse('2026-12-10T10:22:00+08:00')
    const runs = replay(data, cutoff)
    expect(runs).toHaveLength(341)
    const r = report(data, cutoff, runs)
    expect(r.origins.at(-1)).toMatchObject({ round: 17, at: cutoff, level: '14281142' })
    for (const item of reference.cases)
      if (item.observedAt) {
        const at = Date.parse(
          item.observedAt.replaceAll('.', '-').replace(' ', 'T') + ':00+08:00',
        )
        expect(r.origins.some((o) => o.at === at && o.level === item.level)).toBe(true)
      }
    expect(validationFile(replayReport(data, cutoff), 'csv')).toBe(validationFile(r, 'csv'))
    const all = r.summary.all
    expect(all.map((m) => m.total)).toEqual(Array(5).fill(1023))
    expect(all.map((m) => m.outputs)).toEqual([963, 1005, 1005, 1005, 1005])
    expect(all.map((m) => m.count)).toEqual([437, 473, 473, 473, 473])
    expect(all[1]).toMatchObject({
      early: 29,
      late: 444,
      inBracket: 279,
      intervals: 73,
      missingWithFollowup: 9,
    })
    expect(all.map((m) => m.maeMs)).toEqual([
      29653897.5812357, 37627107.773784354, 37501986.81395349, 37876505.63213531,
      37751305.30655391,
    ])
    // SHA-256 of the public eta-1.0 history.csv. Pins all 5115 projected ETAs,
    // their scoring evidence, calibration, weights and level errors.
    expect(createHash('sha256').update(validationFile(r, 'csv')).digest('hex')).toEqual(
      '72fc23020bb56ab3360a28a194a6785845fd3288bef347155308ef5331ab68c2',
    )
    expect(r.summary.common.map((m) => m.count)).toEqual(Array(5).fill(437))
    expect(r.origins.filter((o) => o.calibration.factor).map((o) => o.round)).toEqual([
      15, 16, 17,
    ])
  }, 30000)
})
