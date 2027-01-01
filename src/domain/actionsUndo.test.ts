import { expect, it } from 'vitest'
import { apply, preview } from './actions'
import { combine, decodeBackup, encodeBackup } from './archive'
import { balancesAt, ledger } from './ledger'
import { blank, type Journal, type Observation } from './model'
import { historyAt, timeline } from './timeline'

const at = Date.parse('2026-11-19T08:00:00+08:00')
const saved = at + 3600000
function row(id: string, level: string, seconds = 0): Observation {
  return {
    id,
    level,
    source: 'manual',
    sequence: 0,
    time: { timestamp: at + seconds * 1000, timeZone: 'Asia/Shanghai', precision: 'second' },
  }
}
const points = (data: Journal, cut: number) =>
  timeline(historyAt(data, cut), cut).points.map((point) => point.id)
function ordered() {
  const data = blank()
  apply(data, { type: 'put', fact: row('z', '40') }, saved)
  apply(data, { type: 'put', fact: row('a', '42') }, saved)
  apply(data, { type: 'move', id: 'z', direction: 1 }, saved + 1)
  return data
}
function paired() {
  const data = blank()
  apply(
    data,
    {
      type: 'put',
      fact: {
        id: 'reset',
        sequence: 0,
        time: row('x', '1').time,
        type: 'rebirth',
        source: 'manual',
        actualSettledPowerRaw: '0',
        confirmedFinalLevel: '55',
      },
    },
    saved,
  )
  apply(data, { type: 'put', fact: row('one', '1'), matchId: null }, saved + 1)
  apply(
    data,
    { type: 'put', fact: { ...data.observations[0], confirmedFinalLevel: '99' } },
    saved + 2,
  )
  return data
}
async function compatible(data: Journal) {
  const restored = await decodeBackup(encodeBackup(data, true))
  expect(restored.observations).toEqual(data.observations)
  expect(restored.events).toEqual(data.events)
  expect(restored.balances).toEqual(data.balances)
  expect(restored.aliases).toEqual(data.aliases)
  expect(combine(data, restored, 'merge').added).toBe(0)
  return restored
}

it.each([1, 2])(
  '同刻调换后对方在 +%i 毫秒补备注，撤销原行须恢复两者的顺序并保留新备注',
  async (delay) => {
    const data = ordered()
    apply(
      data,
      { type: 'put', fact: { ...data.observations[1], note: '核对备注' }, allowRisk: true },
      saved + delay,
    )
    const restored = await compatible(data)
    expect(points(restored, saved + 2)).toEqual(['a', 'z'])
    const undo = { type: 'undo' as const, id: 'z' }
    expect(preview(restored, undo, saved + 3)).toMatchObject({ updated: 2, skipped: 0 })
    expect(apply(restored, undo, saved + 3)).toMatchObject({
      updated: 2,
      skipped: 0,
      ids: ['z', 'a'],
    })
    expect(restored.observations[1].note).toBe('核对备注')
    const final = await compatible(restored)
    expect(points(final, saved + 2)).toEqual(['a', 'z'])
    expect(points(final, saved + 3)).toEqual(['z', 'a'])
  },
)

it.each([2, 3])(
  '补记上一轮 99 级后，转生于 +%i 毫秒补备注，撤销起点时恢复 55 级',
  async (delay) => {
    const data = paired()
    apply(data, { type: 'put', fact: { ...data.events[0], note: '到账核对' } }, saved + delay)
    const restored = await compatible(data)
    expect(apply(restored, { type: 'undo', id: 'one' }, saved + 4)).toMatchObject({
      updated: 2,
      skipped: 0,
    })
    expect(restored.observations[0].confirmedFinalLevel).toBeUndefined()
    expect(restored.events[0]).toMatchObject({
      confirmedFinalLevel: '55',
      actualSettledPowerRaw: '0',
      note: '到账核对',
    })
    const final = await compatible(restored)
    expect(historyAt(final, saved + 3).events[0]).toMatchObject({ confirmedFinalLevel: '99' })
    expect(historyAt(final, saved + 4).events[0]).toMatchObject({ confirmedFinalLevel: '55' })
  },
)

it('同刻顺序被第三条记录占用时明确拒绝，原有版本全部保留', () => {
  const data = ordered()
  apply(data, { type: 'put', fact: row('x', '41'), beforeId: 'a' }, saved + 2)
  apply(data, { type: 'move', id: 'a', direction: -1 }, saved + 3)
  const before = structuredClone(data)
  expect(() => apply(data, { type: 'undo', id: 'z' }, saved + 4)).toThrow(/顺序|撤销/)
  expect(data).toEqual(before)
})

it('配对被替换时不能把旧转生的撤销结果写到另一条转生', () => {
  const data = paired()
  apply(data, { type: 'delete', id: 'reset' }, saved + 3)
  apply(
    data,
    {
      type: 'put',
      beforeId: 'one',
      fact: {
        id: 'replacement',
        time: row('x', '1').time,
        type: 'rebirth',
        source: 'manual',
        sequence: 0,
      },
    },
    saved + 4,
  )
  const before = structuredClone(data)
  expect(() => apply(data, { type: 'undo', id: 'one' }, saved + 5)).toThrow(/配对|转生|撤销/)
  expect(data).toEqual(before)
})

it('短间隔提醒直接显示触发段秒数，两个邻段均不足十分钟时显示更短的一段', () => {
  const data = blank()
  apply(data, { type: 'put', fact: row('left', '10') }, saved)
  const insert = { type: 'put' as const, fact: row('next', '11', 16) }
  expect(preview(data, insert, saved + 1).warnings.join()).toMatch(/相隔 16 秒.*不足 10 分钟/)
  apply(data, { type: 'put', fact: row('right', '12', 705) }, saved + 2)
  expect(
    preview(data, { type: 'put', fact: row('middle', '11', 405) }, saved + 3).warnings.join(),
  ).toMatch(/相隔 5 分钟.*不足 10 分钟/)
  expect(
    preview(data, { type: 'put', fact: row('middle', '11', 404) }, saved + 3).warnings.join(),
  ).toMatch(/相隔 5 分钟 1 秒.*不足 10 分钟/)
})

it('同刻换位的另一条已移时，原槽位空出也不能把一次单项改号报成恢复顺序', () => {
  const data = ordered()
  apply(
    data,
    { type: 'put', fact: { ...data.observations[1], time: row('new', '42', 1200).time } },
    saved + 2,
  )
  const before = structuredClone(data)
  expect(() => apply(data, { type: 'undo', id: 'z' }, saved + 3)).toThrow(/顺序|撤销/)
  expect(data).toEqual(before)
})

it('撤销转生前等级时只恢复配对字段，保留另一次核对的实结和备注', async () => {
  const data = paired()
  const event = data.events[0]
  if (event.type !== 'rebirth') throw Error('缺少转生')
  apply(
    data,
    { type: 'put', fact: { ...event, actualSettledPowerRaw: '9007199254740993' } },
    saved + 3,
  )
  apply(data, { type: 'put', fact: { ...data.events[0], note: '再次核对' } }, saved + 4)
  apply(data, { type: 'undo', id: 'one' }, saved + 5)
  expect((await compatible(data)).events[0]).toMatchObject({
    confirmedFinalLevel: '55',
    actualSettledPowerRaw: '9007199254740993',
    note: '再次核对',
  })
})

const reset = {
  id: 'reset',
  type: 'rebirth' as const,
  source: 'manual' as const,
  time: row('x', '1').time,
  sequence: 0,
  confirmedFinalLevel: '333',
  actualSettledPowerRaw: '10',
}

function booked() {
  const data = blank()
  apply(data, { type: 'put', fact: reset }, saved)
  balance(data, '100', saved, 'beforeSettlement')
  balance(data, '110', saved)
  data.aliases = [{ id: 'old-reset', recordId: 'reset' }]
  return data
}

function balance(
  data: Journal,
  powerRaw: string | null,
  knownAt: number,
  phase: 'beforeSettlement' | 'afterSettlement' = 'afterSettlement',
) {
  apply(data, { type: 'balance', eventId: 'reset', phase, powerRaw }, knownAt)
}

function editReceipt(data: Journal, knownAt: number, seconds = 0) {
  const event = data.events[0]
  if (event.type !== 'rebirth') throw Error('缺少转生')
  apply(
    data,
    {
      type: 'put',
      fact: { ...event, actualSettledPowerRaw: '20', time: row('x', '1', seconds).time },
    },
    knownAt,
  )
  balance(data, '120', knownAt)
}

it('普通实测改成同刻 1 级，未作答时保留已确认的 333 级和到账，仍可明确改答或跳过', async () => {
  const data = booked()
  const event = structuredClone(data.events[0])
  apply(data, { type: 'put', fact: row('reading', '20') }, saved + 1)
  apply(data, { type: 'put', fact: { ...data.observations[0], level: '1' } }, saved + 2)
  expect(data.events[0]).toEqual(event)
  expect(data.aliases).toEqual([{ id: 'old-reset', recordId: 'reset' }])
  expect(timeline(data, saved + 2).rounds).toHaveLength(1)
  apply(data, { type: 'undo', id: 'reading' }, saved + 3)
  expect(data.events[0]).toEqual(event)
  for (const [i, answer] of ['444', null].entries()) {
    apply(
      data,
      {
        type: 'put',
        fact: { ...data.observations[0], level: '1', confirmedFinalLevel: answer },
      },
      saved + 4 + i,
    )
    expect(data.events[0]).toMatchObject({
      confirmedFinalLevel: answer,
      actualSettledPowerRaw: '10',
    })
  }
  await compatible(data)
})

it.each([true, false])(
  '插到最前挤满同刻顺序，撤销还原 10 → 1 和两轮，附备注 %s',
  async (note) => {
    const data = blank()
    apply(data, { type: 'put', fact: { ...row('one', '1'), confirmedFinalLevel: null } }, saved)
    apply(data, { type: 'put', fact: row('high', '10'), beforeId: 'one' }, saved + 1)
    const original = data.observations.map((r) => r.sequence)
    apply(
      data,
      {
        type: 'put',
        fact: { ...data.observations[0], ...(note && { note: '先后' }) },
        beforeId: 'high',
      },
      saved + 2,
    )
    expect(points(data, saved + 2)).toEqual(['one', 'high'])
    expect(timeline(data, saved + 2).rounds).toHaveLength(1)
    apply(
      data,
      { type: 'put', fact: { ...data.observations[1], note: '另一次核对' } },
      saved + 3,
    )
    const restored = await compatible(data)
    apply(restored, { type: 'undo', id: 'one' }, saved + 4)
    expect(points(restored, saved + 4)).toEqual(['high', 'one'])
    expect(restored.observations.map((r) => r.sequence)).toEqual(original)
    expect(restored.observations[0].note).toBeUndefined()
    expect(restored.observations[1].note).toBe('另一次核对')
    expect(timeline(restored, saved + 4).rounds).toHaveLength(2)
    expect(points(await compatible(restored), saved + 3)).toEqual(['one', 'high'])
  },
)

it.each([0, 2])('旧档两条顺序都是 %i，前移再撤销恢复同号和编号先后', async (sequence) => {
  const data = blank()
  data.observations = [
    { ...row('a', '10'), sequence },
    { ...row('b', '1'), sequence },
  ]
  apply(data, { type: 'move', id: 'b', direction: -1 }, saved)
  expect(points(data, saved)).toEqual(['b', 'a'])
  apply(data, { type: 'undo', id: 'b' }, saved + 1)
  expect(points(data, saved + 1)).toEqual(['a', 'b'])
  expect(data.observations.map((r) => r.sequence)).toEqual([sequence, sequence])
  expect(timeline(data, saved + 1).rounds).toHaveLength(2)
  await compatible(data)
})

it.each([0, 60])(
  '转生改到账和结算后余额（移时 %i 秒）整体撤销，保留三个截点的凭据',
  async (seconds) => {
    const data = booked()
    editReceipt(data, saved + 1, seconds)
    const old = structuredClone(data)
    const undo = { type: 'undo' as const, id: 'reset' }
    expect(preview(data, undo, saved + 2)).toMatchObject({ updated: 1, ids: ['reset'] })
    expect(data).toEqual(old)
    apply(data, undo, saved + 2)
    expect(data.events[0]).toMatchObject({
      actualSettledPowerRaw: '10',
      time: row('x', '1').time,
    })
    expect(data.balances[1].versions.at(-1)?.powerRaw).toBe('110')
    const restored = await compatible(data)
    for (const [step, amount] of [110n, 120n, 110n].entries()) {
      const view = ledger(restored, saved + step)
      expect(view.balance).toBe(amount)
      expect(view.warnings.size).toBe(0)
      expect(balancesAt(restored, saved + step).map((b) => b.powerRaw)).toEqual([
        '100',
        String(amount),
      ])
    }
  },
)

it('只改余额也可撤销，新增或清空按阶段还原，后续再改不连带撤回旧到账', async () => {
  const data = booked()
  const undo = { type: 'undo' as const, id: 'reset' }
  expect(() => apply(data, undo, saved + 1)).toThrow(/没有可撤销/)
  balance(data, null, saved + 1)
  expect(apply(data, undo, saved + 2)).toMatchObject({ updated: 1, ids: ['reset'] })
  expect(data.balances[1].versions.map((v) => v.powerRaw)).toEqual(['110', null, '110'])
  editReceipt(data, saved + 3)
  balance(data, '125', saved + 4)
  balance(data, '105', saved + 4, 'beforeSettlement')
  apply(data, undo, saved + 5)
  expect(data.events[0]).toMatchObject({ actualSettledPowerRaw: '20' })
  expect(balancesAt(data, saved + 5).map((v) => v.powerRaw)).toEqual(['100', '120'])
  apply(data, { type: 'put', fact: { ...data.events[0], note: '单改备注' } }, saved + 6)
  const balances = structuredClone(data.balances)
  apply(data, undo, saved + 7)
  expect(data.balances).toEqual(balances)
  expect(data.events[0].note).toBeUndefined()
  await compatible(data)
})

it('同毫秒同一阶段连续改值，无法区分批次时拒绝部分撤销并保留全部凭据', () => {
  const data = booked()
  editReceipt(data, saved + 1)
  balance(data, '130', saved + 1)
  const before = structuredClone(data)
  expect(() => apply(data, { type: 'undo', id: 'reset' }, saved + 2)).toThrow(/余额|撤销/)
  expect(data).toEqual(before)
})

it('同毫秒先新建再改到账并首次补余额，无法确认余额属于哪一版就不撤销', () => {
  const data = blank()
  apply(data, { type: 'put', fact: reset }, saved)
  editReceipt(data, saved)
  const before = structuredClone(data)
  expect(() => apply(data, { type: 'undo', id: 'reset' }, saved + 1)).toThrow(/余额|撤销/)
  expect(data).toEqual(before)
})

it.each([true, false])(
  '旧修订只给邻项改号，邻项仍在 %s，则还原完整顺序或明确拒绝',
  async (present) => {
    const data = blank()
    const one = { ...row('one', '1'), sequence: 2 }
    const high = { ...row('high', '10'), sequence: 1 }
    data.observations = [
      { ...one, note: '先后', editedAt: saved, revisions: [{ until: saved, row: one }] },
      { ...high, sequence: 4, editedAt: saved, revisions: [{ until: saved, row: high }] },
    ]
    const undo = { type: 'undo' as const, id: 'one' }
    if (present) {
      apply(data, undo, saved + 1)
      expect(points(data, saved + 1)).toEqual(['high', 'one'])
    } else {
      apply(data, { type: 'delete', id: 'high' }, saved + 1)
      const before = structuredClone(data)
      expect(() => apply(data, undo, saved + 2)).toThrow(/顺序|撤销/)
      expect(data).toEqual(before)
    }
    await compatible(data)
  },
)

it('同毫秒独立调整两处同刻顺序，不把后一组带入前一组撤销', () => {
  const data = blank()
  for (const [i, id] of ['a', 'b', 'c', 'd'].entries())
    apply(data, { type: 'put', fact: row(id, String(10 + i)) }, saved)
  apply(data, { type: 'move', id: 'a', direction: 1 }, saved + 1)
  apply(data, { type: 'move', id: 'c', direction: 1 }, saved + 1)
  const before = structuredClone(data)
  expect(() => apply(data, { type: 'undo', id: 'a' }, saved + 2)).toThrow(/顺序|撤销/)
  expect(data).toEqual(before)
})

it('同毫秒单改备注与另一条独立移位，撤销备注不能带走独立移位', () => {
  const data = blank()
  apply(data, { type: 'put', fact: row('a', '10') }, saved)
  apply(data, { type: 'put', fact: row('b', '1') }, saved)
  apply(data, { type: 'put', fact: { ...data.observations[0], note: '修订' } }, saved + 1)
  apply(data, { type: 'put', fact: data.observations[1], beforeId: 'a' }, saved + 1)
  apply(data, { type: 'undo', id: 'a' }, saved + 2)
  expect(points(data, saved + 2)).toEqual(['b', 'a'])
  expect(data.observations[0].note).toBeUndefined()
})

it('同毫秒另录占用原顺序值时，撤销不能制造新并列', () => {
  const data = blank()
  apply(data, { type: 'put', fact: row('a', '10') }, saved)
  apply(data, { type: 'put', fact: row('b', '1') }, saved)
  apply(data, { type: 'put', fact: data.observations[0], afterId: 'b' }, saved + 1)
  apply(data, { type: 'put', fact: row('c', '20'), beforeId: 'b' }, saved + 1)
  const before = structuredClone(data)
  expect(() => apply(data, { type: 'undo', id: 'a' }, saved + 2)).toThrow(/顺序|撤销/)
  expect(data).toEqual(before)
})

it('转生同时改顺序和转生前等级，撤销两处修订并保留后来单改的到账和余额', async () => {
  const data = blank()
  apply(data, { type: 'put', fact: row('one', '1') }, saved)
  apply(data, { type: 'put', fact: reset, beforeId: 'one' }, saved + 1)
  apply(
    data,
    {
      type: 'put',
      fact: { ...data.observations[0], confirmedFinalLevel: '444' },
      beforeId: 'reset',
    },
    saved + 2,
  )
  editReceipt(data, saved + 3)
  apply(data, { type: 'undo', id: 'one' }, saved + 4)
  expect(data.events[0]).toMatchObject({
    confirmedFinalLevel: '333',
    actualSettledPowerRaw: '20',
    sequence: 1,
  })
  expect(data.observations[0]).toMatchObject({ sequence: 2 })
  expect(data.observations[0].confirmedFinalLevel).toBeUndefined()
  expect(data.balances[0].versions.map((v) => v.powerRaw)).toEqual(['120'])
  await compatible(data)
})

it('购买由仅日期补到准确时刻并新增零余额，撤销后可按旧截点查回凭据', async () => {
  const data = blank()
  const purchase = {
    id: 'upgrade',
    type: 'upgrade' as const,
    upgradeName: '强化',
    time: { date: '2026-11-19', precision: 'date' as const, timeZone: 'Asia/Shanghai' },
    source: 'manual' as const,
    sequence: 0,
  }
  apply(data, { type: 'put', fact: purchase }, saved)
  apply(data, { type: 'put', fact: { ...purchase, time: row('x', '1').time } }, saved + 1)
  apply(
    data,
    { type: 'balance', eventId: 'upgrade', phase: 'afterPurchase', powerRaw: '0' },
    saved + 1,
  )
  apply(data, { type: 'undo', id: 'upgrade' }, saved + 2)
  expect(data.events[0].time).toEqual(purchase.time)
  expect(data.balances[0].versions.map((v) => v.powerRaw)).toEqual(['0', null])
  const restored = await compatible(data)
  expect(balancesAt(restored, saved + 1)[0].powerRaw).toBe('0')
  expect(balancesAt(restored, saved + 2)).toEqual([])
})

it('冻结日程保护余额凭据，时钟回拨时整笔撤销回滚', () => {
  const data = booked()
  editReceipt(data, saved + 1)
  data.planTrials = [{ cutoff: saved + 100, sources: [{ id: data.balances[1].id }] }]
  const before = structuredClone(data)
  expect(() => apply(data, { type: 'undo', id: 'reset' }, saved + 2)).toThrow(/日程|时钟/)
  expect(data).toEqual(before)
})
