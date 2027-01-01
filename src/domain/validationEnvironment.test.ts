import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import { decodeBackup, encodeBackup } from './archive'
import { blank, type GrowthEvent, type Journal } from './model'
import { HOUR } from './time'
import { freeze, receipt, replay, replayReport, report, validateReceipts } from './validation'
import { encode } from './validation/receipt'

const at = (n: number) => Date.parse('2026-12-15T00:00:00+08:00') + HOUR * n
const time = (n: number) => ({
  timestamp: at(n),
  timeZone: 'Asia/Shanghai',
  precision: 'minute' as const,
})
const realm = '遗忘次元 · 异能 IV'
const change = (n: number, id: string, realmName = realm, known = 5): GrowthEvent => ({
  id,
  sequence: 0,
  type: 'realm_change',
  realmName,
  source: 'manual',
  time: time(n),
  firstKnownAt: at(known),
})
function sample(...events: GrowthEvent[]) {
  const data = blank()
  data.observations = [1, 1e6, 1.5e6, 2e6].map((x, i) => ({
    id: 'x' + 2 * i,
    sequence: 0,
    level: String(x),
    source: 'manual',
    firstKnownAt: at(i * 2),
    time: time(i * 2),
    ...(i === 0 && { observedRealm: realm }),
  }))
  data.events = events
  for (const n of [0, 2, 4, 6]) data.entries.push(freeze(data, at(n), undefined, data.entries)!)
  return data
}
const returned = () => sample(change(2.5, 'env0', '遗忘次元 · 异能 V'), change(3, 'env1'))

function check(data: Journal) {
  validateReceipts(data, data.entries)
  const restored = replay(data, at(6))
  for (const entries of [data.entries, restored]) {
    const last = receipt(entries.at(-1)!)
    expect.soft(last.edges).toEqual([])
    expect.soft(last.weights).toEqual({ M3: 1, M4: 1 })
  }
  const replayed = replayReport(data, at(6))
  expect(replayed).toEqual(report(data, at(6), restored))
  for (const result of [report(data, at(6), data.entries), replayed]) {
    const old = result.origins.find((o) => o.at === at(4))!
    expect.soft(old.targets[0]).toMatchObject({
      basis: '起点环境已修订',
      usable: false,
      bracket: null,
    })
    expect.soft(old.levels[0]).toMatchObject({ status: '起点环境已修订', actual: null })
    expect.soft(result.origins.at(-1)!.learning).toEqual([])
  }
}

it('补录换境后返回原名，保留原预测和获知前结果，停止评分和学习', () => {
  const data = returned()
  expect(data.entries.slice(0, 3)).toEqual(sample().entries.slice(0, 3))
  expect(replayReport(data, at(4))).toEqual(replayReport(sample(), at(4)))
  check(data)
})

it('同名显式切换或在已有切换之前补录也改变环境依据', () => {
  check(sample(change(3, 'same')))
  check(sample(change(0.5, 'before'), change(1, 'already', realm, 1)))
})

it('补录相同的实测标签不等于发生切换，后续同环境可以继续随访', () => {
  const data = sample()
  data.observations.push({
    ...data.observations[0],
    id: 'note',
    time: time(3),
    firstKnownAt: at(5),
    level: '1200000',
  })
  data.entries.pop()
  data.entries.push(freeze(data, at(6), undefined, data.entries)!)
  validateReceipts(data, data.entries)
  expect(receipt(data.entries.at(-1)!).edges.at(-1)).toMatchObject({ from: 'x4', to: 'x6' })
  expect(report(data, at(6), data.entries).origins[2].targets[0].basis).toBe('实测命中')
})

it('2026-12-30.1 的 v15 旧权重和目标可原样恢复，后续不沿用错误的区间', async () => {
  const data = returned()
  // Values captured from the original .1 writer. Rebuild just the fields that
  // differed and pin the full synthetic archive, including the historical ETAs.
  const older = receipt(data.entries.pop()!)
  older.edges = [
    {
      from: 'x4',
      to: 'x6',
      issued: at(4),
      ms: 7200000,
      predicted: [14021053, 14021053, 14021053],
      loss: [0.6664789597540599, 0.6664789597540599, 0.6664789597540599],
    },
  ]
  older.weights = { M3: 0.5, M4: 0.5 }
  for (const [i, t] of older.targets.entries()) {
    t.eta.M3 = t.eta.M4 = [1797315178379, 1797368719510, 1797454541077][i]
  }
  data.entries.push(encode(older))
  const original = encodeBackup(data)
  expect(createHash('sha256').update(original).digest('hex')).toBe(
    'dc30537e8b6daea456759fbab4c01a5b0d6816f5e81d54d2e0daad00c8a7fc74',
  )
  const loaded = await decodeBackup(original)
  expect(encodeBackup(loaded)).toBe(original)
  expect(report(loaded, at(6), loaded.entries).origins[2].targets[0].usable).toBe(false)
  loaded.observations.push({
    ...loaded.observations[3],
    id: 'x8',
    time: time(8),
    firstKnownAt: at(8),
    level: '3000000',
  })
  const next = freeze(loaded, at(8), undefined, loaded.entries)!
  expect(receipt(next).edges).toMatchObject([{ from: 'x6', to: 'x8' }])
  validateReceipts(loaded, [...loaded.entries, next])
  older.edges[0].ms++
  older.edges[0].loss = older.edges[0].predicted.map((p) =>
    Math.abs(Math.log(p / older.edges[0].ms)),
  )
  expect(() => validateReceipts(data, [...data.entries.slice(0, 3), encode(older)])).toThrow(
    /预测验证/,
  )
})
