import { describe, expect, it } from 'vitest'
import raw from '../../fixtures/level_history_2026.txt?raw'
import { check, checkTarget, checks, validateCheck } from './checks'
import { blank, type GrowthEvent, type Journal, type Observation } from './model'
import { sameAge } from './reports'
import { DAY, HOUR, parseInstant } from './time'
import { confirmedRealm, timeline } from './timeline'
import { example } from './workbook'

const start = Date.UTC(2026, 10, 21)
const target = start + DAY
const instant = (timestamp: number) => ({
  timestamp,
  precision: 'second' as const,
  timeZone: 'UTC',
})
function row(id: string, at: number, level: string, sequence = 1): Observation {
  return { id, time: instant(at), level, sequence, source: 'manual' }
}
const first = row('first', start, '4')
const before = row('before', target - HOUR, '8')
const after = row('after', target + HOUR, '12')
const actual = row('at', target, '11', 2)
const realm: GrowthEvent = {
  id: 'realm',
  time: instant(target),
  sequence: 1,
  source: 'manual',
  type: 'realm_change',
  realmName: '第二境',
}
const reading = { at: target, level: '12', model: 'segment_average_v1' }
function journal(...later: Observation[]): Journal {
  const data = blank('UTC')
  data.observations = [first, ...later]
  const issue = timeline(data, start + 10_000)
  data.entries = [check(issue, reading, 'forecast', start + 12_000)]
  return data
}
const score = (data: Journal, at = target + HOUR) => checks(data, at)[0]

describe('手动保存次日结果', () => {
  it('概览以页面显示分钟起算，预测以末笔时刻起算，同一显示可重复提交', () => {
    const data = journal()
    const issuedAt = start + HOUR + 59_999
    const line = timeline(data, issuedAt)
    expect(checkTarget(line, 'overview')).toBe(target + HOUR)
    expect(checkTarget(line, 'forecast')).toBe(target)
    const later = check(line, reading, 'forecast', issuedAt + 1)
    expect(later.id).toBe(data.entries[0].id)
    data.entries.push(check(line, { ...reading, at: target + HOUR }, 'overview', issuedAt + 5))
    expect(checks(data, issuedAt + 6)).toMatchObject([
      {
        scope: 'overview',
        originAt: start,
        level: '12',
        model: reading.model,
        issuedAt,
        createdAt: issuedAt + 5,
        targetAt: target + HOUR,
      },
      { scope: 'forecast', targetAt: target, status: '等待目标时刻' },
    ])
    expect(() => check(line, reading, 'overview')).toThrow()
    expect(() => check(line, reading, 'forecast', target)).toThrow()
    expect(() => check(line, reading, 'forecast', issuedAt - 1)).toThrow()
    expect(() => check(timeline(data, target), reading, 'forecast')).toThrow()
    expect(() => check(line, { ...reading, level: undefined }, 'forecast')).toThrow()
    expect(() => check(timeline(blank(), start), reading, 'forecast')).toThrow()
    for (const stale of [
      { asOf: issuedAt - 1 },
      { originAt: start - 1000 },
      { originLevel: '3' },
    ]) {
      expect(() => check(line, { ...reading, ...stale }, 'forecast')).toThrow(/起点|时刻/)
    }
  })

  it('恢复核对编号、目标口径、规范等级和时间，不允许用实测覆盖冻结值', () => {
    const original = journal().entries[0]
    validateCheck(original)
    for (const bad of [
      { kind: 'plan' as const },
      { id: 'other' },
      { createdAt: target },
      { payload: '{' },
      { payload: '[]' },
    ]) {
      expect(() => validateCheck({ ...original, ...bad })).toThrow(/对账/)
    }
    const fields: unknown = JSON.parse(original.payload)
    if (!fields || typeof fields !== 'object') throw Error('缺少对账数据')
    for (const bad of [
      { level: '10' },
      { level: 12 },
      { originAt: 1 },
      { targetAt: target + 1 },
      { model: '' },
      { playerId: 1 },
      { actual: '6' },
    ]) {
      expect(() =>
        validateCheck({ ...original, payload: JSON.stringify({ ...fields, ...bad }) }),
      ).toThrow(/对账/)
    }
  })
})

describe('按当前可见记录对账', () => {
  it('签发、修订、后补和删除各有截点，事件说明与目标读数同步恢复', () => {
    const original = { ...actual, level: '10', firstKnownAt: target }
    const change = start + 40 * HOUR
    const revised = {
      ...original,
      level: '333',
      editedAt: change,
      revisions: [{ until: change, row: original }],
    }
    const data = journal(revised, {
      ...actual,
      id: 'added',
      sequence: 3,
      firstKnownAt: change + 1,
    })
    data.events.push({ ...realm, firstKnownAt: change })
    expect.soft(checks(data, start + 11_999)).toEqual([])
    expect(score(data, start + 30 * HOUR)).toMatchObject({ actual: '10', notes: [] })
    expect(score(data, change)).toMatchObject({ actual: '333', notes: ['秘境变化'] })
    expect(score(data, change + 1).actual).toBe('11')
    data.observations.splice(1, 1)
    data.deletions.push({
      id: revised.id,
      source: revised.source,
      kind: 'observation',
      row: revised,
      deletedAt: change,
    })
    expect(score(data, start + 30 * HOUR).actual).toBe('10')
    expect(score(data, change).actual).toBeUndefined()
  })

  it('对账与同轮龄插值核对同一环境证据和五项原值，优先使用实测字段', () => {
    const data = blank('UTC')
    const left = { ...before }
    const right = { ...after }
    data.observations = [
      { ...first, level: '1' },
      left,
      right,
      row('next', start + 2 * DAY, '1'),
      row('latest', start + 3 * DAY, '12'),
    ]
    data.entries = [check(timeline(data, start), reading, 'forecast')]
    const values = () => [score(data).actual, sameAge(timeline(data, start + 3 * DAY)).previous]
    const blocked = [undefined, undefined]
    expect.soft(values()).toEqual(['10', 10n])
    right.observedRealm = '新境'
    expect.soft(values()).toEqual(blocked)
    delete right.observedRealm
    left.observedPanel = { exp: '1' }
    right.observedPanel = { exp: '2' }
    expect.soft(values()).toEqual(blocked)
    right.observedPanel = { crit: '0' }
    right.calculator = { ...example, current: ['2', '0', '0', '0', '0'] }
    expect.soft(values()).toEqual(blocked)
    right.observedPanel.exp = '1'
    expect.soft(values()).toEqual(['10', 10n])
    delete right.observedPanel.exp
    right.calculator = { ...example, current: ['0001', '0', '0', '0', '0'] }
    expect.soft(values()).toEqual(['10', 10n])
    left.observedPanel.other = '9007199254740993'
    right.calculator = { ...example, current: ['1', '0', '0', '0', '9007199254740992'] }
    expect.soft(values()).toEqual(blocked)
    data.observations.push(actual)
    expect(score(data)).toMatchObject({ actual: '11', source: '实测' })
    expect(sameAge(timeline(data, start + 3 * DAY))).toMatchObject({
      previous: 11n,
      source: '实测',
    })
  })

  it('起点等级更正、改时或删除后标明差异，原预测和到点实测仍可核对', () => {
    const data = journal(actual)
    const frozen = structuredClone(data.entries)
    for (const origin of [
      { ...first, level: '6' },
      { ...first, time: instant(start + HOUR) },
      undefined,
    ]) {
      data.observations = origin ? [origin, actual] : [actual]
      const result = score(data)
      expect(result.notes.join()).toContain('起点')
      expect(result).toMatchObject({
        actual: '11',
        level: '12',
        originLevel: '4',
        difference: '-1',
      })
    }
    expect(data.entries).toEqual(frozen)
  })

  it('只认目标同刻最后一条，精确到大整数，历史修订不改签发值', () => {
    const data = journal(row('last', target, '9007199254740995', 3), actual)
    const frozen = structuredClone(data.entries)
    expect(score(data, target - 1).actual).toBeUndefined()
    expect(score(data, target)).toMatchObject({
      actual: '9007199254740995',
      difference: '9007199254740983',
      source: '实测',
      points: [{ id: 'last' }],
    })
    data.observations = [
      { ...first, level: '5' },
      { ...actual, level: '12' },
    ]
    expect(score(data)).toMatchObject({
      actual: '12',
      level: '12',
      originLevel: '4',
      difference: '0',
    })
    data.observations = [first, actual]
    expect(score(data)).toMatchObject({ actual: '11', difference: '-1' })
    expect(data.entries).toEqual(frozen)
  })

  it('取相邻左右点按 L³ 插值，含 24 小时边界，尚无右点时提示补记', () => {
    const data = journal(before, after)
    expect(score(data)).toMatchObject({
      source: '插值',
      actual: '10',
      difference: '-2',
      points: [{ id: 'before' }, { id: 'after' }],
    })
    expect(score(data, target).actual).toBeUndefined()
    const end = before.time.timestamp + DAY
    data.observations = [first, before]
    expect(score(data, end).status).toContain('等待')
    expect(score(data, end + 1).status).toContain('需补录历史')
    data.observations.push(row('right', end, '80'))
    expect(score(data, end)).toMatchObject({ source: '插值', actual: '27' })
    data.observations[2] = row('late', end + 1000, '80')
    expect(score(data, end + 1000).actual).toBeUndefined()
    data.observations[2] = row('down', target + HOUR, '7')
    expect(score(data).actual).toBeUndefined()
  })

  it('换境、转生、日期级不确定性和同刻事件先后分别处理', () => {
    const data = journal(before, after)
    data.events = [realm]
    expect(score(data).status).toContain('无法插值')
    expect(score(data).notes.join()).toContain('秘境')
    data.observations.push(actual)
    expect(score(data)).toMatchObject({ source: '实测', actual: '11', notes: ['秘境变化'] })
    data.events = [{ ...realm, sequence: 3 }]
    expect(score(data).notes).toEqual([])
    data.events = [
      { ...realm, time: { date: '2026-11-22', precision: 'date', timeZone: 'UTC' } },
    ]
    expect(score(data).notes.join()).toContain('具体时间待核实')
    data.events = [
      { type: 'rebirth', id: 'reset', source: 'manual', time: instant(target), sequence: 3 },
    ]
    expect(score(data)).toMatchObject({
      source: '转生起点',
      actual: '1',
      difference: '-11',
      notes: ['中途转生'],
    })
    data.events = []
    data.observations = [first, before, row('one', target + 1000, '1')]
    expect(score(data).actual).toBeUndefined()
  })

  it('途中变化仅作提示，目标两侧本身仍在同一新段时允许插值', () => {
    const data = journal(before, after)
    data.events = [{ ...realm, time: instant(target - 2 * HOUR) }]
    expect(score(data)).toMatchObject({ source: '插值', notes: ['秘境变化'] })
    data.events = []
    data.observations = [
      { ...first, observedRealm: '第一境' },
      { ...before, observedRealm: '第二境' },
      actual,
    ]
    expect(score(data).notes.join()).toContain('秘境')
  })

  it('保存时的玩家编号跨修订和删除保持有效，前导零不可丢失', () => {
    const data = journal()
    const known = { ...row('player', start - HOUR, '2'), playerId: '001' }
    data.observations.push(known)
    data.entries = [check(timeline(data, start), reading, 'forecast')]
    data.observations = [{ ...actual, playerId: '1' }]
    expect(score(data).status).toContain('玩家 ID')
    expect(score(data).difference).toBeUndefined()
    data.observations = [{ ...actual, playerId: '001' }]
    expect(score(data).difference).toBe('-1')
    data.observations.push({ ...known, playerId: '1' })
    expect(score(data).actual).toBeUndefined()
    expect(() =>
      check(timeline(data, target), { ...reading, at: target + DAY }, 'forecast'),
    ).toThrow(/玩家 ID/)
  })

  it('旧版对账取签发时已知的玩家，忽略已删除或后补的身份，不改写旧行', () => {
    const data = journal({ ...actual, playerId: '1' })
    data.entries = []
    data.forecastChecks = [
      {
        id: JSON.stringify(['observation', target, first.id, start, '4', reading.model, '12']),
        originId: first.id,
        originLevel: '4',
        originAt: start,
        model: reading.model,
        basis: 'observation',
        issuedAt: start,
        savedAt: start + 1,
        targetAt: target,
        predictedLevel: '12',
      },
    ]
    const old = structuredClone(data.forecastChecks)
    expect(checks(data, start)).toEqual([])
    const known = {
      ...row('identity', start - HOUR, '2'),
      playerId: '001',
      firstKnownAt: start - 1000,
    }
    data.deletions = [
      {
        kind: 'observation',
        source: 'manual',
        id: known.id,
        row: known,
        deletedAt: start + 2000,
      },
    ]
    expect(score(data).status).toContain('玩家 ID')
    data.deletions[0].deletedAt = start - 1
    expect(score(data)).toMatchObject({ scope: 'forecast', source: '实测', difference: '-1' })
    data.deletions[0].deletedAt = start + 2000
    data.deletions[0].row = { ...known, firstKnownAt: start + 1 }
    expect(score(data).difference).toBe('-1')
    data.deletions = []
    data.observations.push({
      ...known,
      playerId: '1',
      editedAt: start + 1000,
      revisions: [{ until: start + 1000, row: known }],
    })
    expect(score(data).status).toContain('玩家 ID')
    expect(data.forecastChecks).toEqual(old)
  })

  it('目标时刻前的转生和强化只提示可见变化，不暴露后来的记录', () => {
    const data = journal(row('reset', start + 2 * HOUR, '1'), actual)
    data.events = [
      { ...realm, time: instant(start), sequence: 0 },
      {
        type: 'upgrade',
        source: 'manual',
        id: 'upgrade',
        time: instant(start),
        sequence: 2,
        upgradeName: '攻击',
      },
      {
        type: 'talent_change',
        source: 'manual',
        id: 'talent',
        time: instant(start + 5 * HOUR),
        sequence: 3,
        talentTier: 'IV',
      },
    ]
    const pending = score(data, start + 3 * HOUR)
    expect(pending.status).toContain('等待')
    expect(pending.notes).toEqual(['中途强化', '中途转生'])
    expect(pending.actual).toBeUndefined()
    expect(score(data).notes).toContain('异能变化')
    expect(score(data).notes).not.toContain('秘境变化')
  })

  it('插值仍用相邻原始点，接近超过安全整数的立方边界时不丢精度', () => {
    const n = 9_007_199_254_740_993n
    const data = journal(
      row('earlier', target - HOUR, '6', 0),
      row('left', target - HOUR, String(n - 1n), 1),
      row('right', target + HOUR, String(n + 1n), 0),
      row('later', target + HOUR, String(n * 3n), 1),
    )
    // ((n−1)³ + (n+1)³) / 2 = n³ + 3n, still strictly below (n+1)³.
    expect(score(data)).toMatchObject({
      source: '插值',
      actual: String(n),
      difference: String(n - 12n),
      points: [{ id: 'left' }, { id: 'right' }],
    })
  })

  it('完整备份中旧版和新版同时保留，再次合并幂等，损坏的对账拒绝恢复', async () => {
    const { encodeBackup, decodeBackup, combine } = await import('./archive')
    const data = journal(actual)
    const old = {
      id: JSON.stringify(['view', target, first.id, start, '4', reading.model, '13']),
      originId: first.id,
      originLevel: '4',
      originAt: start,
      model: reading.model,
      basis: 'view',
      issuedAt: start,
      savedAt: start + 1,
      targetAt: target,
      predictedLevel: '13',
    }
    data.forecastChecks = [old]
    const native = encodeBackup(data)
    const restored = await decodeBackup(native)
    expect(checks(restored, target)).toMatchObject([
      { scope: 'forecast', difference: '-1' },
      { scope: 'overview', id: old.id, difference: '-2' },
    ])
    expect(combine(restored, data, 'merge').added).toBe(0)
    const legacy = await decodeBackup(encodeBackup(data, true))
    expect(legacy.forecastChecks).toEqual([old])
    expect(legacy.entries).toEqual([])
    restored.entries[0].id = 'bad'
    await expect(
      decodeBackup(native.replace(JSON.stringify(data.entries[0].id), '"bad"')),
    ).rejects.toThrow(/对账/)
    expect(() => encodeBackup(restored)).toThrow(/对账/)
  })

  it('公开历史 12 月 8 日同一次签发，两种次日口径分别命中与插值', async () => {
    const { parseText } = await import('./text')
    const { forecast } = await import('./forecast')
    const data = blank()
    data.observations = (await parseText(raw, 'txt', data.settings.timeZone)).rows
    data.events = [confirmedRealm()]
    const issue = parseInstant('2026-12-08 15:45:47').timestamp
    const line = timeline(data, issue)
    expect(line.latest?.level).toBe('12904900')
    const overview = parseInstant('2026-12-09 15:45').timestamp
    const fromObservation = parseInstant('2026-12-09 10:02').timestamp
    data.entries = [
      check(line, forecast(line, { kind: 'hours', hours: 24 }), 'forecast'),
      check(
        line,
        forecast(line, { kind: 'time', timestamp: checkTarget(line, 'overview') }),
        'overview',
        issue + 1,
      ),
    ]
    expect(checks(data, overview - 1).every((r) => r.actual === undefined)).toBe(true)
    expect(checks(data, overview)).toMatchObject([
      {
        source: '实测',
        targetAt: overview,
        level: '13777743',
        actual: '13797260',
        difference: '19517',
      },
      {
        source: '插值',
        targetAt: fromObservation,
        level: '13618410',
        actual: '13628827',
        difference: '10417',
      },
    ])
  })
})

describe('个人对账的输入与答案隔离', () => {
  function legacy(originId = first.id) {
    return {
      id: JSON.stringify(['observation', target, originId, start, '4', reading.model, '12']),
      basis: 'observation',
      targetAt: target,
      originId,
      originAt: start,
      originLevel: '4',
      model: reading.model,
      predictedLevel: '12',
      issuedAt: start + 10_000,
      savedAt: start + 12_000,
    }
  }
  it.each([0, 1, -1])(
    '已参与预测的记录移到目标时刻附近（%i 小时），不能充当答案或插值端点',
    async (offset) => {
      const { decodeBackup, encodeBackup } = await import('./archive')
      const { apply } = await import('./actions')
      const input = { ...row('input', start - HOUR, '2'), firstKnownAt: start - HOUR }
      const data = journal(input)
      data.forecastChecks = [legacy()]
      const changed = target + 2 * HOUR
      apply(
        data,
        {
          type: 'put',
          fact: { ...input, time: instant(target + offset * HOUR), level: '12' },
          allowRisk: true,
        },
        changed,
      )
      if (offset !== 0) data.observations.push(offset > 0 ? before : after)
      const restored = await decodeBackup(encodeBackup(data))
      for (const result of checks(restored, changed)) {
        expect(result.actual).toBeUndefined()
        expect(result.difference).toBeUndefined()
        expect(result.notes.join()).toContain('独立')
      }
      restored.observations.push({ ...actual, sequence: 1, firstKnownAt: changed + 1 })
      for (const result of checks(restored, changed + 1)) {
        expect(result).toMatchObject({ actual: '11', points: [{ id: actual.id }] })
      }
    },
  )

  it('旧凭据只保留修订时间时不猜测来源，明确晚于签发的独立记录仍可修订', () => {
    const data = journal({ ...actual, editedAt: target + 1 })
    expect(score(data).actual).toBeUndefined()
    expect(score(data).notes.join()).toContain('独立')
    data.observations[1].firstKnownAt = target
    expect(score(data).actual).toBe('11')
  })

  it('起点自身移到预测时刻不能命中，原起点仍可作合法左端', () => {
    const data = journal()
    const minute = start + 59_000
    const origin = { ...first, time: instant(minute) }
    data.observations = [origin]
    data.entries = [check(timeline(data, minute), reading, 'overview')]
    data.observations.push(row('future', target + 30_000, '8'))
    expect(score(data).source).toBe('插值')
    data.observations = [{ ...origin, time: instant(target) }]
    expect(score(data).actual).toBeUndefined()
  })

  it('旧版签发原文保留，合并后按别名找回起点及同刻事件', async () => {
    const { combine, encodeBackup, decodeBackup } = await import('./archive')
    const local = blank(),
      remote = blank()
    const reading = { ...first, calculatorReading: {} }
    local.observations = [reading]
    remote.observations = [{ ...reading, id: 'remote' }]
    remote.forecastChecks = [legacy('remote')]
    const imported = await decodeBackup(encodeBackup(remote, true))
    const { data } = combine(local, imported, 'merge')
    data.events = [{ ...realm, time: instant(start), sequence: 2 }]
    expect(score(data).notes).toEqual(['秘境变化'])
    expect((await decodeBackup(encodeBackup(data, true))).forecastChecks).toEqual(
      remote.forecastChecks,
    )
  })

  it.each(['input', 'remote'])(
    '合并时保留本机较晚的获知时间，不能让签发设备的旧输入 %s 充当答案',
    async (remoteId) => {
      const { combine, encodeBackup, decodeBackup } = await import('./archive')
      const { apply } = await import('./actions')
      const prior = { ...row('input', start - HOUR, '2'), calculatorReading: {} }
      const local = blank('UTC')
      const input = { ...prior, firstKnownAt: start + HOUR }
      local.observations = [input]
      const remote = journal({ ...prior, id: remoteId, firstKnownAt: start - HOUR })
      remote.forecastChecks = [legacy()]
      const { data } = combine(local, remote, 'merge')
      expect(data.observations[0].firstKnownAt).toBe(input.firstKnownAt)
      const changed = target + HOUR
      apply(
        data,
        {
          type: 'put',
          fact: { ...input, time: instant(target), level: '12' },
          allowRisk: true,
        },
        changed,
      )
      const restored = await decodeBackup(encodeBackup(data))
      expect(checks(restored, changed).map((c) => c.actual)).toEqual([undefined, undefined])
      const old = await decodeBackup(encodeBackup(data, true))
      expect(score(old, changed).actual).toBeUndefined()
    },
  )

  it('签发时只看当时已知的版本，签发前就已移到未来的记录仍然独立', () => {
    const input = { ...row('input', start - HOUR, '2'), firstKnownAt: start - HOUR }
    const checkpoint = start + 1000
    const future = {
      ...actual,
      id: input.id,
      firstKnownAt: input.firstKnownAt,
      editedAt: checkpoint,
    }
    const changed = target + 1000
    const data = journal({
      ...future,
      editedAt: changed,
      level: '13',
      revisions: [
        { until: checkpoint, row: input },
        { until: changed, row: future },
      ],
    })
    expect(score(data, target).actual).toBe('11')
    expect(score(data, changed).actual).toBe('13')
  })

  it('手动速率与取样参数均进入幂等判定，等级取整相同也可独立保存', async () => {
    const { forecast } = await import('./forecast')
    const { decodeBackup, encodeBackup } = await import('./archive')
    const data = blank()
    data.observations = [{ ...first, level: '1000000' }]
    const line = timeline(data, start)
    function issue(rate: string, windowHours = 48) {
      const predicted = forecast(
        line,
        { kind: 'hours', hours: 24 },
        { mode: 'MANUAL_SCENARIO', manualRateAaPerDay: rate, windowHours },
      )
      expect(predicted.level).toBe('2000000')
      return check(line, predicted, 'forecast')
    }
    const a = issue('7')
    expect(issue('7.000').id).toBe(a.id)
    data.entries = [a, issue('7.00001'), issue('7', 24), issue('7.0000000000000000001')]
    expect(new Set(data.entries.map((e) => e.id)).size).toBe(4)
    const restored = await decodeBackup(encodeBackup(data))
    expect(restored.entries).toEqual(data.entries)
    expect(checks(restored, start)).toMatchObject([
      { model: 'manual_scenario_v1', scenario: { rate: '7', windowHours: 48 } },
      { scenario: { rate: '7.00001' } },
      { scenario: { rate: '7', windowHours: 24 } },
      { scenario: { rate: '7.0000000000000000001' } },
    ])
  })
})
