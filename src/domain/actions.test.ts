import { describe, expect, it } from 'vitest'
import { apply, preview, type Command } from './actions'
import { blank, type Fact, type GrowthEvent, type Observation } from './model'
import { historyAt, timeline } from './timeline'

const base = Date.parse('2026-12-01T10:00:00+08:00')
const saved = base + 3_600_000
const time = (offset: number) => ({
  timestamp: base + offset * 60_000,
  timeZone: 'Asia/Shanghai',
  precision: 'minute' as const,
})
const read = (id: string, level: string, minute = 0): Observation => ({
  id,
  level,
  source: 'manual',
  sequence: 0,
  time: time(minute),
})
const put = (fact: Fact): Command => ({ type: 'put', fact })
const reset: GrowthEvent = {
  id: 'reset',
  type: 'rebirth',
  source: 'manual',
  sequence: 0,
  time: time(30),
  actualSettledPowerRaw: '0',
}
const purchase: GrowthEvent = {
  id: 'purchase',
  type: 'upgrade',
  source: 'manual',
  sequence: 0,
  time: time(30),
  rebirthId: reset.id,
  upgradeName: '加点',
  costPowerRaw: '2',
}

describe('同一事务内提交已核对的事实', () => {
  it('两笔、修正和撤销均能按各自获知时刻复算，调用者无法事后篡改原文', () => {
    const data = blank()
    const second = read('b', '12', 30)
    apply(data, put(read('a', '10')), saved)
    expect(preview(data, put(second), saved)).toMatchObject({
      added: 1,
      ids: ['b'],
      warnings: [],
    })
    expect(data.observations).toHaveLength(1)
    apply(data, put(second), saved)
    second.time.timestamp = base
    const before = structuredClone(data)
    expect(timeline(data, saved).intervals[0]).toMatchObject({ delta: 728n, perHour: 1456 })
    const change = put({ ...data.observations[1], level: '11' })
    expect(preview(data, change, saved + 1)).toMatchObject({ added: 0, updated: 1 })
    expect(data).toEqual(before)
    apply(data, change, saved + 1)
    expect(timeline(data, saved + 1).intervals[0]).toMatchObject({ delta: 331n, perHour: 662 })
    expect(data.observations[1].revisions).toEqual([
      { until: saved + 1, row: before.observations[1] },
    ])
    apply(data, { type: 'undo', id: 'b' }, saved + 2)
    expect(data.observations[1].level).toBe('12')
    expect(data.observations[1].revisions?.[1].row).not.toHaveProperty('revisions')
    expect(historyAt(data, saved - 1).observations).toHaveLength(0)
    expect(historyAt(data, saved).observations[1].level).toBe('12')
    expect(historyAt(data, saved + 1).observations[1].level).toBe('11')
    expect(historyAt(data, saved + 2).observations[1].level).toBe('12')
  })

  it('旧版本修订、时钟回拨和删除后重试均拒绝，失败不改变操作前的值', () => {
    const data = blank()
    apply(data, put(read('a', '10')), saved)
    const stale = { ...data.observations[0], level: '12' }
    apply(data, put({ ...stale, level: '11' }), saved + 100)
    const before = structuredClone(data)
    expect(() => apply(data, put(stale), saved + 101)).toThrow(/刷新|过期/)
    expect(() => apply(data, { type: 'delete', id: 'a' }, saved + 50)).toThrow(/时钟|时间/)
    expect(data).toEqual(before)
    apply(data, { type: 'delete', id: 'a' }, saved + 200)
    expect(data.observations).toEqual([])
    expect(data.deletions[0].row).toEqual(before.observations[0])
    expect(historyAt(data, saved + 199).observations[0].level).toBe('11')
    expect(historyAt(data, saved + 200).observations).toHaveLength(0)
    expect(() => apply(data, put(stale), saved + 201)).toThrow(/删除/)
    expect(() => apply(data, { type: 'undo', id: 'a' }, saved + 201)).toThrow()
    expect(data.observations).toHaveLength(0)
  })

  it('玩家前导零严格保留，拒绝异号、非法等级、非法时区，切换时区不移动旧记录', () => {
    const data = blank()
    apply(data, put({ ...read('a', '10'), playerId: '0005' }), saved)
    const before = structuredClone(data)
    expect(() => apply(data, put({ ...read('b', '11', 30), playerId: '5' }), saved)).toThrow(
      /0005.*5/,
    )
    expect(() => apply(data, put(read('b', '0', 30)), saved)).toThrow()
    expect(() => apply(data, { type: 'zone', timeZone: 'Bad/Zone' }, saved)).toThrow(/时区/)
    expect(data).toEqual(before)
    apply(data, { type: 'zone', timeZone: 'America/New_York' }, saved)
    expect(data.settings.timeZone).toBe('America/New_York')
    expect(data.observations).toEqual(before.observations)
  })

  it('十分钟内正增长和下降需核对，包括补录与下一笔之间的间隔', () => {
    const data = blank()
    apply(data, put(read('a', '10')), saved)
    apply(data, put(read('b', '12', 10)), saved)
    const near = { type: 'put' as const, fact: read('c', '11', 9) }
    expect(preview(data, near, saved).warnings.join()).toMatch(/10 分钟/)
    expect(() => apply(data, near, saved)).toThrow(/核对/)
    expect(data.observations).toHaveLength(2)
    apply(data, { ...near, allowRisk: true }, saved)
    const declined = { type: 'put' as const, fact: read('d', '9', 30) }
    expect(preview(data, declined, saved).warnings.join()).toMatch(/下降/)
    expect(() => apply(data, declined, saved)).toThrow(/下降/)
    expect(data.observations).toHaveLength(3)
    apply(data, { ...declined, allowRisk: true }, saved)
    expect(timeline(data, saved).mistakes).toHaveLength(1)
  })

  it('同刻重复提示对应或独立，保留同一张图的证据并拒绝重复写入', () => {
    const data = blank()
    apply(data, put(read('a', '1')), saved)
    const shot: Observation = {
      ...read('shot', '1'),
      source: 'screenshot',
      screenshotText: '原图',
      playerId: '05',
    }
    const cmd = { type: 'put' as const, fact: shot }
    expect(preview(data, cmd, saved).candidates?.[0].peers[0].id).toBe('a')
    expect(() => apply(data, cmd, saved)).toThrow(/同一时刻|同刻/)
    apply(data, { ...cmd, matchId: 'a' }, saved + 1)
    expect(data.observations).toMatchObject([
      { id: 'a', source: 'manual', battleScreenshotText: '原图', playerId: '05' },
    ])
    expect(apply(data, cmd, saved + 2)).toMatchObject({ skipped: 1 })
    expect(data.observations).toHaveLength(1)
    const another: Observation = { ...shot, id: 'other', screenshotText: '另一图' }
    apply(data, { ...cmd, fact: another, matchId: null }, saved + 3)
    expect(timeline(data, saved + 4).rounds).toHaveLength(2)
    expect(apply(data, put(another), saved + 5).skipped).toBe(1)
  })
})

describe('同刻顺序、转生与实录', () => {
  it('插入时锚点必须仍相邻，换位不改变原件，前一轮的确认值跟随转生', () => {
    const data = blank()
    apply(data, put(read('high', '42', 30)), saved)
    apply(data, put(read('one', '1', 30)), saved)
    const between = { type: 'put' as const, fact: reset, afterId: 'high', beforeId: 'one' }
    apply(data, between, saved + 1)
    expect(timeline(data, saved + 1).rounds).toHaveLength(2)
    expect(() => apply(data, { ...between, fact: { ...reset, id: 'bad' } }, saved + 2)).toThrow(
      /位置|重新/,
    )
    apply(data, put({ ...data.observations[1], confirmedFinalLevel: '42' }), saved + 2)
    expect(data.events[0]).toMatchObject({
      confirmedFinalLevel: '42',
      actualSettledPowerRaw: '0',
    })
    apply(data, { type: 'move', id: 'one', direction: -1 }, saved + 3)
    expect(data.observations[1].sequence).toBeLessThan(data.events[0].sequence)
    expect(historyAt(data, saved + 2).observations[1].sequence).toBeGreaterThan(
      historyAt(data, saved + 2).events[0].sequence,
    )
    apply(data, { type: 'delete', id: 'one' }, saved + 4)
    expect(data.events[0]).toMatchObject({
      confirmedFinalLevel: '42',
      actualSettledPowerRaw: '0',
    })
    expect(timeline(data, saved + 4).rounds).toHaveLength(2)
  })

  it('重排挤满的同刻记录，保留别处原顺序和当时可见的顺序', () => {
    const data = blank()
    apply(data, put(read('first', '10')), saved)
    apply(data, put(read('left', '11', 30)), saved)
    apply(data, put(read('right', '12', 30)), saved)
    const unrelated = structuredClone(data.observations[0])
    for (let i = 0; i < 6; i++) {
      apply(
        data,
        {
          type: 'put',
          fact: { ...purchase, id: 'u' + i, rebirthId: undefined },
          beforeId: 'right',
        },
        saved + i + 1,
      )
    }
    expect(data.events.map((r) => r.sequence)).toEqual(
      [...data.events.map((r) => r.sequence)].sort((a, b) => a - b),
    )
    expect(
      new Set([...data.events, ...data.observations.slice(1)].map((r) => r.sequence)).size,
    ).toBe(8)
    expect(data.observations[0]).toEqual(unrelated)
    expect(historyAt(data, saved).observations[2].sequence).toBe(4)
    expect(historyAt(data, saved).events).toHaveLength(0)
  })

  it('余额原样保存为十进制，撤回、修时与删除均可追溯，禁止购买早于转生或悬空', () => {
    const data = blank()
    apply(data, put(reset), saved)
    apply(data, put(purchase), saved + 1)
    const balance = {
      type: 'balance' as const,
      eventId: reset.id,
      phase: 'afterSettlement' as const,
      powerRaw: '9007199254740993123456789',
    }
    apply(data, balance, saved + 2)
    apply(data, { ...balance, powerRaw: '0' }, saved + 3)
    expect(data.balances[0].versions.map((v) => v.powerRaw)).toEqual([balance.powerRaw, '0'])
    const before = structuredClone(data)
    expect(() => apply(data, { ...balance, powerRaw: '-1' }, saved + 4)).toThrow()
    expect(() => apply(data, { ...balance, phase: 'afterPurchase' }, saved + 4)).toThrow()
    expect(() =>
      apply(data, { type: 'move', id: 'purchase', direction: -1 }, saved + 4),
    ).toThrow()
    expect(() => apply(data, { type: 'delete', id: 'reset' }, saved + 4)).toThrow(/关联|引用/)
    expect(data).toEqual(before)
    apply(data, put({ ...data.events[0], time: time(20) }), saved + 5)
    expect(data.balances[0].versions.at(-1)).toMatchObject({ time: time(20), powerRaw: '0' })
    apply(data, { type: 'delete', id: 'purchase' }, saved + 6)
    apply(data, { type: 'delete', id: 'reset' }, saved + 7)
    expect(data.balances[0].versions.at(-1)).toEqual({
      time: time(20),
      knownAt: saved + 7,
      powerRaw: null,
    })
  })
})

describe('补充证据只改变已确认的那一条', () => {
  it('同一截图改文件名后重新选择，按摘要、时间、等级与唯一目标识别，另一张图仍能独立保留', () => {
    const data = blank()
    const shot = (id: string, digest: string): Observation => ({
      ...read(id, '33'),
      source: 'screenshot',
      screenshotText: 'SHA-256 ' + digest.repeat(64) + '\n截图 ' + id + '.png\n原始读数',
    })
    apply(data, put(shot('one', 'a')), saved)
    expect(apply(data, put(shot('renamed', 'a')), saved + 1)).toMatchObject({
      skipped: 1,
      ids: ['one'],
    })
    expect(data.observations[0].screenshotText).toContain('one.png')
    expect(preview(data, put(shot('different', 'b')), saved + 2).candidates).toHaveLength(1)
    apply(data, { type: 'put', fact: shot('different', 'b'), matchId: null }, saved + 2)
    expect(data.observations).toHaveLength(2)
  })

  it('同刻两笔调换后，撤销依据修订前的顺序而非编号的字典排序', () => {
    const data = blank()
    apply(data, put(read('z', '40')), saved)
    apply(data, put(read('a', '42')), saved)
    apply(data, { type: 'move', id: 'z', direction: 1 }, saved + 1)
    expect(timeline(data, saved + 1).points.map((p) => p.id)).toEqual(['a', 'z'])
    apply(data, { type: 'undo', id: 'z' }, saved + 2)
    expect(timeline(data, saved + 2).points.map((p) => p.id)).toEqual(['z', 'a'])
    expect(timeline(historyAt(data, saved + 1), saved + 1).points.map((p) => p.id)).toEqual([
      'a',
      'z',
    ])
  })

  it('撤销配对起点的补记时同时找回既有的转生前等级，绝不覆盖实际到账', () => {
    const data = blank()
    apply(data, put({ ...reset, confirmedFinalLevel: '55' }), saved)
    apply(data, { type: 'put', fact: read('one', '1', 30), matchId: null }, saved + 1)
    apply(data, put({ ...data.observations[0], confirmedFinalLevel: '99' }), saved + 2)
    expect(data.events[0]).toMatchObject({
      confirmedFinalLevel: '99',
      actualSettledPowerRaw: '0',
    })
    apply(data, { type: 'undo', id: 'one' }, saved + 3)
    expect(data.observations[0].confirmedFinalLevel).toBeUndefined()
    expect(data.events[0]).toMatchObject({
      confirmedFinalLevel: '55',
      actualSettledPowerRaw: '0',
    })
    apply(data, put({ ...data.events[0], confirmedFinalLevel: null }), saved + 4)
    expect(data.events[0]).toMatchObject({
      confirmedFinalLevel: null,
      actualSettledPowerRaw: '0',
    })
  })

  it('旧版及本机已签发的预测只保护其引用的版本，同毫秒允许修订', () => {
    const data = blank()
    apply(data, put(read('old', '10')), saved)
    apply(data, put(read('other', '12', 30)), saved)
    const run = { inputs: [['old', 0, saved]], issued: saved + 100 }
    data.entries.push({
      id: 'freeze',
      kind: 'validation',
      createdAt: saved + 100,
      payload: JSON.stringify(run),
    })
    expect(() => apply(data, { type: 'delete', id: 'old' }, saved + 99)).toThrow(/预测|时钟/)
    apply(data, put({ ...data.observations[1], level: '13' }), saved + 99)
    data.entries = []
    data.validationRuns = [run]
    expect(() => apply(data, { type: 'delete', id: 'old' }, saved + 99)).toThrow(/预测|时钟/)
    apply(data, put({ ...data.observations[0], level: '11' }), saved + 100)
    expect(data.observations[0].revisions?.[0].row).toMatchObject({ level: '10' })
  })
})

it('末段既明显变慢又短于十分钟，仍须核对', () => {
  const data = blank()
  for (const [id, n] of ['0', '133', '503'].entries()) {
    const fact = {
      ...read('point' + id, String(2 + id)),
      time: { ...time(0), timestamp: base + Number(n) * 1000, precision: 'second' as const },
    }
    if (id === 2) expect(preview(data, put(fact), saved).warnings.join()).toMatch(/10 分钟/)
    apply(data, { type: 'put', fact, allowRisk: true }, saved)
  }
  expect(timeline(data, saved).intervals.at(-1)?.issue).toBe('slowdown')
})

it('购买必须晚于关联面板，同刻通过插入、换位或时钟回拨都不能破坏旧凭据', () => {
  const data = blank()
  const fact: Observation = {
    ...read('panel', '10', 30),
    calculator: {
      level: '10',
      rebirthAt: '2026-12-01T10:00',
      observedAt: '2026-12-01T10:30',
      experiencePerMinute: '1',
      experienceUnit: 'K',
      current: ['1', '2', '3', '4', '5'],
      targets: ['', '', '', ''],
    },
  }
  const buy = {
    ...purchase,
    rebirthId: undefined,
    before: { exp: '1', attack: '2', bonus: '3', crit: '4', other: '5' },
    beforeMeasurement: { observationId: 'panel', asOf: saved + 20 },
  }
  apply(data, put(fact), saved)
  expect(() => apply(data, { type: 'put', fact: buy, beforeId: 'panel' }, saved + 21)).toThrow(
    /面板|购买|顺序/,
  )
  apply(data, put(buy), saved + 21)
  expect(() => apply(data, { type: 'move', id: buy.id, direction: -1 }, saved + 22)).toThrow(
    /面板|购买|顺序/,
  )
  apply(data, { type: 'delete', id: buy.id }, saved + 23)
  const before = structuredClone(data)
  expect(() => apply(data, put({ ...data.observations[0], level: '11' }), saved + 19)).toThrow(
    /面板|购买|顺序/,
  )
  expect(data).toEqual(before)
  apply(data, put({ ...data.observations[0], level: '11' }), saved + 20)
})

it.each(['本机', '兼容'])(
  '%s日程冻结后，回拨设备不能让生成时所用的余额或观测版本失效',
  (kind) => {
    const data = blank()
    apply(data, put(reset), saved)
    const funds = {
      type: 'balance' as const,
      eventId: 'reset',
      phase: 'afterSettlement' as const,
      powerRaw: '20',
    }
    apply(data, funds, saved + 1)
    const plan = {
      id: 'plan',
      cutoff: saved + 50,
      sources: [{ id: 'reset' }, { id: data.balances[0].id }],
    }
    if (kind === '本机')
      data.entries.push({
        id: 'p',
        kind: 'plan',
        createdAt: saved + 60,
        payload: JSON.stringify(plan),
      })
    else data.planTrials.push(plan)
    const before = structuredClone(data)
    expect(() => apply(data, { ...funds, powerRaw: null }, saved + 40)).toThrow(/日程|规划/)
    expect(() => apply(data, { type: 'delete', id: 'reset' }, saved + 40)).toThrow(/日程|规划/)
    const owner = data.events[0]
    if (owner.type !== 'rebirth') throw Error('缺少转生')
    expect(() =>
      apply(data, put({ ...owner, actualSettledPowerRaw: '20' }), saved + 40),
    ).toThrow(/日程|规划/)
    expect(data).toEqual(before)
    apply(data, { ...funds, powerRaw: '21' }, saved + 50)
    expect(data.balances[0].versions.map((v) => v.powerRaw)).toEqual(['20', '21'])
  },
)

it('预览中的候选副本与原档隔离，存量损坏的重复编号不能被写操作折叠', () => {
  const data = blank()
  apply(data, put(read('a', '10')), saved)
  const cmd = put(read('b', '10'))
  const change = preview(data, cmd, saved)
  change.candidates![0].peers[0].note = '预览临时值'
  expect(data.observations[0]).not.toHaveProperty('note')
  data.observations.push(read('a', '12', 30))
  const before = structuredClone(data)
  expect(() => apply(data, put(read('new', '13', 60)), saved)).toThrow(/编号/)
  expect(data).toEqual(before)
})

it('旧档截图没有首次获知时间时仍可编辑并保留来源', () => {
  const data = blank()
  const shot: Observation = {
    ...read('s', '15'),
    sequence: 2,
    source: 'screenshot',
    screenshotText: '旧图',
  }
  data.observations.push(shot)
  apply(data, put({ ...shot, level: '16' }), saved)
  expect(data.observations[0]).toMatchObject({
    level: '16',
    screenshotText: '旧图',
    revisions: [{ row: shot, until: saved }],
  })
  expect(data.observations[0].firstKnownAt).toBeUndefined()
})

it('对应实测可补齐缺少的经验、时间、面板和截图，不以新值覆盖旧值', () => {
  const data = blank()
  const first: Observation = {
    ...read('p', '33'),
    calculatorReading: {},
    observedPanel: { attack: '8' },
  }
  apply(data, put(first), saved)
  const supplement: Observation = {
    ...read('q', '33'),
    observedPanel: { attack: '10', crit: '400' },
    calculatorReading: { experiencePerMinute: '8', experienceUnit: 'CC' },
    attributeOcr: {
      attack: { text: '攻击新值', value: '10' },
      crit: { text: '暴击图', value: '400' },
    },
  }
  apply(data, { type: 'put', fact: supplement, matchId: 'p' }, saved + 1)
  expect(data.observations[0]).toMatchObject({
    observedPanel: { attack: '8', crit: '400' },
    calculatorReading: supplement.calculatorReading,
    attributeOcr: { crit: { text: '暴击图', value: '400' } },
  })
  expect(data.observations[0].attributeOcr?.attack).toBeUndefined()
  const calculator = {
    observedAt: '2026-12-01T10:00',
    rebirthAt: '2026-12-01T09:30',
    experiencePerMinute: '8',
    experienceUnit: 'CC' as const,
    level: '33',
    current: ['1', '8', '3', '400', '5'],
    targets: ['', '', '', ''],
  }
  apply(
    data,
    { type: 'put', fact: { ...read('z', '33'), calculator }, matchId: 'p' },
    saved + 2,
  )
  expect(data.observations[0].calculator).toEqual(calculator)
  expect(data.observations[0].calculatorReading).toBeUndefined()
  expect(data.observations[0].attributeOcr?.crit?.text).toBe('暴击图')
  expect(data.observations[0].revisions).toHaveLength(2)
})

it('把截图对应到显式转生时原文跟随同刻实测，保留实际到账而且只重置一次', () => {
  const data = blank()
  apply(data, put({ ...reset, confirmedFinalLevel: '99' }), saved)
  const fact: Observation = {
    ...read('shot', '1', 30),
    playerId: '007',
    source: 'screenshot',
    screenshotText: '新图',
  }
  apply(data, { type: 'put', fact, matchId: reset.id }, saved + 1)
  expect(data.observations).toMatchObject([{ playerId: '007', screenshotText: '新图' }])
  expect(data.events[0]).toMatchObject({
    actualSettledPowerRaw: '0',
    confirmedFinalLevel: '99',
  })
  expect(timeline(data, saved + 2).rounds).toHaveLength(1)
})
