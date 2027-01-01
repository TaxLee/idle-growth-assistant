import { describe, expect, it, vi } from 'vitest'
import { commitFacts } from '../app/transaction'
import type { Command } from './actions'
import { blank, type Observation, type Snapshot } from './model'
import { parseText } from './text'
import { HOUR } from './time'
import { timeline } from './timeline'
import { receipt, replay, replayReport, report, validateReceipts } from './validation'
import { playerPrefix } from './validation/evidence'
import { historicalRuns } from './validation/freeze'

const at = (hour: number) => Date.parse('2026-12-12T00:00:00+08:00') + HOUR * hour
const time = (hour: number) => ({
  timestamp: at(hour),
  timeZone: 'Asia/Shanghai',
  precision: 'minute' as const,
})
const reading = (hour: number, level: number, playerId?: string): Observation => ({
  id: 'r' + hour,
  sequence: 0,
  source: 'manual',
  time: time(hour),
  level: String(level),
  ...(playerId && { playerId }),
})
const put = (
  hour: number,
  level: number,
  playerId?: string,
): Extract<Command, { type: 'put' }> => ({
  type: 'put',
  fact: reading(hour, level, playerId),
  allowRisk: true,
})
const reset: Command = {
  type: 'put',
  fact: { id: 'reset', source: 'manual', sequence: 0, time: time(3), type: 'rebirth' },
  allowRisk: true,
}

// Exercise the transaction's actual latest-only issuance and original TXT checks
// without depending on IndexedDB in domain tests.
function session() {
  let head: Snapshot = { slot: '1', generation: 0, revision: 0, data: blank() }
  const store: Parameters<typeof commitFacts>[0] = {
    read: vi.fn(),
    markBackup: vi.fn(),
    canReview: vi.fn(),
    close: vi.fn(),
    subscribe: vi.fn(),
    writeDraft: vi.fn(),
    async commit(expected, update) {
      const data = structuredClone(expected.data)
      update(data)
      return { ...expected, data, revision: expected.revision + 1 }
    },
  }
  return async (hour: number, ...commands: Command[]) => {
    head = (await commitFacts(store, head, commands, at(hour))).next
    return head.data
  }
}
async function followups(): Promise<Command> {
  const { source, rows, issues } = await parseText(
    '2026.12.12\n04:00 2100000\n07:00 2200000',
    'txt',
    'Asia/Shanghai',
  )
  expect(issues).toEqual([])
  return { type: 'import', source, rows }
}

describe('冻结曲线与当前实测的轮次', () => {
  it.each([put(3, 1), reset])(
    '补录转生后，原曲线保留但不再评分或学习（$fact.id）',
    async (change) => {
      const save = session()
      await save(0, put(0, 1))
      await save(2, put(2, 1e6))
      const initial = await save(4, put(4, 1.5e6))
      await save(5, change)
      const data = await save(7, put(7, 2.2e6))
      expect(data.entries.slice(0, 3)).toEqual(initial.entries)
      validateReceipts(data, data.entries)
      expect.soft(receipt(data.entries.at(-1)!).edges).toEqual([])
      for (const result of [report(data, at(7), data.entries), replayReport(data, at(7))]) {
        const old = result.origins.find((r) => r.at === at(4))!
        expect
          .soft(old.targets[0])
          .toMatchObject({ usable: false, basis: '起点轮次已修订', bracket: null })
        expect.soft(old.levels[0].actual).toBeNull()
        expect.soft(result.origins.at(-1)!.learning).toEqual([])
      }
    },
  )
  it('删除中间的轮首后，不能把旧起点并入上轮', async () => {
    const save = session()
    await save(0, put(0, 1))
    await save(3, put(3, 1))
    await save(4, put(4, 1.5e6))
    await save(5, { type: 'delete', id: 'r3' })
    const data = await save(7, put(7, 2.2e6))
    validateReceipts(data, data.entries)
    expect.soft(receipt(data.entries.at(-1)!).edges).toEqual([])
    const old = report(data, at(7), data.entries).origins.find((o) => o.at === at(4))!
    expect(old.targets[0]).toMatchObject({
      usable: false,
      basis: '起点轮次已修订',
      bracket: null,
    })
  })
  it('新增更早的轮次以及为显式转生补录同刻 1 级，原轮次仍可评分与学习', async () => {
    const save = session()
    await save(3, reset)
    await save(4, put(4, 1.5e6))
    await save(5, put(0, 1), { ...put(3, 1), matchId: null })
    const data = await save(7, put(7, 2.2e6))
    validateReceipts(data, data.entries)
    expect(timeline(data, at(7)).current?.points[0]).toMatchObject({
      id: 'r3',
      synthetic: false,
      event: { id: 'reset' },
    })
    expect(receipt(data.entries.at(-1)!).edges).toMatchObject([{ from: 'r4', to: 'r7' }])
    expect(report(data, at(7), data.entries).origins[0].targets[0]).toMatchObject({
      usable: true,
      basis: '神力插值',
      round: 2,
    })
  })
})

describe('批量随访的获知前缀', () => {
  it('同批同刻的后续身份不能提前进入匿名行的前缀', () => {
    const prefix = playerPrefix({
      ...blank(),
      observations: [
        { ...reading(4, 2.2e6, '002'), sequence: 2, firstKnownAt: at(7) },
        { ...reading(0, 1, '001'), firstKnownAt: at(0) },
      ],
    })
    const anonymous = { ...reading(4, 2.1e6), id: 'anonymous', firstKnownAt: at(7) }
    expect(prefix({ ...anonymous, sequence: 1 })).toEqual(['001'])
    expect(prefix({ ...anonymous, sequence: 3 })).toEqual(['001', '002'])
  })
  it('玩家已更换，不能将无独立签发的匿名首行计作原玩家的达标实测', async () => {
    const save = session()
    await save(0, put(0, 1, '001'))
    await save(2, put(2, 1e6))
    await save(3, put(0, 1, '002'))
    const data = await save(7, await followups())
    validateReceipts(data, data.entries)
    expect(data.entries.map((e) => receipt(e).at)).toEqual([at(0), at(2), at(7)])
    for (const result of [replayReport(data, at(7)), report(data, at(7), data.entries)]) {
      const old = result.origins.find((o) => o.at === at(2))!
      expect
        .soft(old.targets[0])
        .toMatchObject({ basis: '玩家身份冲突', usable: false, bracket: null })
      expect.soft(old.levels[0]).toMatchObject({ status: '玩家身份冲突', actual: null })
    }
  })
  it('换号前已经完成的同身份随访仍可计分', async () => {
    const save = session()
    await save(0, put(0, 1, '001'))
    await save(2, put(2, 1e6))
    await save(7, await followups())
    const data = await save(8, put(0, 1, '002'))
    validateReceipts(data, data.entries)
    for (const result of [replayReport(data, at(8)), report(data, at(8), data.entries)]) {
      const old = result.origins.find((o) => o.at === at(2))!
      expect(old.targets[0]).toMatchObject({
        basis: '神力插值',
        usable: true,
        bracket: { right: at(4) },
      })
      expect(old.levels[0]).toMatchObject({ status: '实测', actual: '2100000' })
    }
  })
  it('批量第一行实测之后、导入前才换号，事后删除身份记录也保留冲突', async () => {
    const save = session()
    await save(0, put(0, 1))
    await save(1, put(1, 5e5, '001'))
    await save(2, put(2, 1e6))
    await save(5, put(1, 5e5, '002'))
    await save(7, await followups())
    const data = await save(8, { type: 'delete', id: 'r1' })
    validateReceipts(data, data.entries)
    for (const result of [
      report(data, at(7), data.entries),
      report(data, at(8), data.entries),
      replayReport(data, at(8)),
    ]) {
      const old = result.origins.find((o) => o.at === at(2))!
      expect(old.targets[0]).toMatchObject({ basis: '玩家身份冲突', usable: false })
    }
  })
})

describe('仅补备注的历史回放', () => {
  it('所有版本的预测条件相同，精简的临时报告仍与完整签发结果一致', () => {
    const rows = [1, 1e6, 1.5e6, 2e6, 1, 1e6, 1.5e6].map((level, n) => ({
      ...reading(2 * n, level),
      firstKnownAt: at(2 * n),
    }))
    const seed = rows[1]
    const edited = { ...seed, note: '只改备注', editedAt: at(5) }
    const data = {
      ...blank(),
      observations: rows.map((o) =>
        o !== seed
          ? o
          : {
              ...edited,
              note: '再次修订',
              editedAt: at(9),
              revisions: [
                { until: at(5), row: seed },
                { until: at(9), row: edited },
              ],
            },
      ),
    }
    for (const h of [4, 6, 12]) {
      const full = replay(data, at(h))
      const compact = historicalRuns(data, at(h), true)
      expect(compact.every((run) => !run.inputs.length)).toBe(true)
      expect(replayReport(data, at(h))).toEqual(report(data, at(h), full))
      expect(receipt(full.at(-1)!).inputs.find(([id]) => id === seed.id)?.[1]).toBe(
        h < 5 ? 0 : h < 9 ? 1 : 2,
      )
    }
    // A reverted level edit still changed the issue-time training prefix.
    edited.level = '1200000'
    const full = replay(data, at(12))
    const compact = historicalRuns(data, at(12), true)
    expect(compact[3].inputs).toContainEqual([seed.id, 1, at(2)])
    expect(replayReport(data, at(12))).toEqual(report(data, at(12), full))
  })
})
