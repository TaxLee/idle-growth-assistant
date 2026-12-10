import { expect, it } from 'vitest'
import fixture from '../../fixtures/level_history_2026.txt?raw'
import {
  reviseRecord,
  type HistoryEvent,
  type Observation,
} from '../domain/history'
import { previewImport } from '../import/records'
import {
  replayWindowStudy,
  roundMean,
  scoreCandidateWindows,
  windowGroup,
} from './windowScorer'

const history = previewImport(fixture, {
  format: 'txt',
  timeZone: 'Asia/Shanghai',
  includeKnownRealmChange: true,
})
const cutoff = Date.parse('2026-08-16T20:35:00+08:00')
const task = { distanceLevels: 692800n }
it('独立回放非默认选择：后来的随访、修订及同刻靠后事件均不改变切点可见的选择和误差', async () => {
  const h = await history
  const observations = h.observations.filter((o) => o.time.timestamp <= cutoff)
  const origin = observations.find((r) => r.time.timestamp === cutoff)!
  const prefix = { observations, events: [] }
  const before = scoreCandidateWindows(prefix, cutoff, task, origin)
  expect(before.selected).toBe('adjacent-12')
  expect(before.candidates.find((r) => r.id === before.selected)).toMatchObject(
    {
      pairedRounds: expect.any(Number),
      available: true,
      sampleIds: expect.arrayContaining([origin.id]),
    },
  )
  expect(before.candidates[0].pairedRounds).toBeGreaterThanOrEqual(3)
  const changed = h.observations.map((row) =>
    row.time.timestamp < cutoff
      ? reviseRecord({ ...row, level: '7' }, row, cutoff + 3600000)
      : row,
  )
  const event: HistoryEvent = {
    id: 'later',
    sequence: origin.sequence + 1,
    time: origin.time,
    source: 'manual',
    type: 'upgrade',
    upgradeName: '强化',
  }
  const future = { observations: changed, events: [...h.events, event] }
  expect(scoreCandidateWindows(future, cutoff, task, origin)).toEqual(before)
  const after = scoreCandidateWindows(future, cutoff, task)
  expect(after.selected).toBe('AUTO')
  expect(after.candidates.every((c) => !c.available)).toBe(true)
  const laterCutoff = cutoff + 24 * 3600000
  const frozen = replayWindowStudy(future, laterCutoff).adaptive.find(
    (r) => r.originId === origin.id && r.horizon === 'ETA',
  )
  expect(frozen).toMatchObject({
    mode: before.selected,
    reason: before.reason,
    status: 'conditions_changed',
  })
})

it('右端随访与转生出现在同一分钟时，按来源顺序确认已结束的完整轮', () => {
  const at = (hours: number, sequence: number, level: string): Observation => ({
    id: String(sequence),
    sequence,
    level,
    source: 'manual',
    time: {
      timestamp: hours * 3600000,
      precision: 'minute',
      timeZone: 'Asia/Shanghai',
    },
  })
  const observations = [
    at(0, 0, '1'),
    at(12, 1, '3000000'),
    at(24, 2, '4000000'),
    at(36, 3, '5000000'),
    at(36, 4, '1'),
  ]
  const h = { observations, events: [] }
  const t = observations[3].time.timestamp
  const before = scoreCandidateWindows(h, t, { hours: 12 }, observations[3])
  expect(before.candidates[0].origins).toBe(0)
  const after = scoreCandidateWindows(h, t, { hours: 12 }, observations[4])
  expect(after.candidates[0].scored).toBeGreaterThan(0)
  expect(after.reason).toBe('共同切点覆盖的完整轮不足')
  expect(after.candidates[0].sampleIds).toEqual([])
  expect(scoreCandidateWindows(h, t, { hours: 96 }).reason).toContain(
    '尚未评估',
  )
})

it('跨度与起点目标距离分组；同轮的稠密记录只占一轮的权重', () => {
  expect(
    [1n, 250000n, 250001n, 750000n, 750001n, 1000001n].map((distanceLevels) =>
      windowGroup({ distanceLevels }),
    ),
  ).toEqual([
    'eta-to-250000',
    'eta-to-250000',
    'eta-to-750000',
    'eta-to-750000',
    'eta-to-1000000',
    undefined,
  ])
  const row = {
    originId: 'x',
    originLevel: '100',
    originAt: 0,
    levelBand: '<1M',
    mode: 'AUTO',
    horizon: 24,
    status: 'exact' as const,
    environmentKey: '[]',
  }
  expect(
    roundMean(
      [0, 2, 4]
        .map((errorLevel) => ({ ...row, cycleId: 'a', errorLevel }))
        .concat([{ ...row, cycleId: 'b', errorLevel: 10 }]),
      'errorLevel',
    ),
  ).toBe(6)
})

it('缺少切点旧版本时，单次选样和整段研究都保留不可回放原因与覆盖分母', async () => {
  const h = await history
  const origin = h.observations.find((p) => p.time.timestamp === cutoff)!
  const missing = {
    ...origin,
    id: 'legacy',
    editedAt: cutoff + 1,
    level: '2000000',
  }
  const data = { observations: [origin, missing], events: [] }
  expect(scoreCandidateWindows(data, cutoff, task).reason).toContain(
    '缺少可回放',
  )
  const study = replayWindowStudy(data, cutoff)
  expect(study.adaptive).toHaveLength(4)
  for (const row of study.adaptive)
    expect(row).toMatchObject({
      mode: 'AUTO',
      status: 'unreplayable_history',
      reason: '缺少可回放的旧版本',
      errorLevel: undefined,
      errorEtaHours: undefined,
    })
})

it('RP-02 补录的重置及其派生 1 级、后来删除的样本不改写旧切点的选窗证据', async () => {
  const h = await history
  const origin = h.observations.find((o) => o.time.timestamp === cutoff)!
  const expected = scoreCandidateWindows(h, cutoff, task, origin)
  const prior = h.observations.findLast((o) => o.time.timestamp < cutoff)!
  const late: HistoryEvent = {
    id: 'late-reset',
    sequence: 0,
    type: 'rebirth',
    source: 'manual',
    time: prior.time,
    firstKnownAt: cutoff + 1,
  }
  const changed = {
    observations: h.observations.filter((o) => o.id !== prior.id),
    events: [...h.events, late],
    deletions: [
      {
        id: prior.id,
        source: prior.source,
        kind: 'observation' as const,
        row: prior,
        deletedAt: cutoff + 1,
      },
    ],
  }
  expect(scoreCandidateWindows(changed, cutoff, task, origin)).toEqual(expected)
  expect(replayWindowStudy(changed, cutoff).adaptive).toEqual(
    replayWindowStudy(h, cutoff).adaptive,
  )
})
