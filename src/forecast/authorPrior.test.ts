import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { URL } from 'node:url'
import {
  knownRealmChange,
  type Observation,
  type HistoryEvent,
} from '../domain/history'
import { historyAt } from '../domain/timeline'
import { migrateBackup } from '../storage/validation'
import { fitAuthorPrior } from './authorPrior'
import artifact from './author-prior.json'
import { liveRoundRate } from './liveForecast'
import { currentRoundRate, projectForecast } from './predict'
import { hourMs } from './rates'
import { runBacktest } from './backtest'

function observation(id: string, hours: number, level: string): Observation {
  return {
    id,
    level,
    sequence: 0,
    source: 'manual',
    time: {
      timestamp: hours * hourMs,
      precision: 'second',
      timeZone: 'Asia/Shanghai',
    },
  }
}
function rate(
  rows: Observation[],
  events: HistoryEvent[] = [],
  at = rows.at(-1)?.time.timestamp ?? 0,
) {
  return liveRoundRate(historyAt(rows, events, at))
}
const atLevel = (level: string) => ({ kind: 'level' as const, level })
const tomorrow = { kind: 'hours' as const, hours: 24 }
const archive = new URL(
  '../../fixtures/无限升级-档位1-历史备份.json',
  import.meta.url,
)

describe('作者先验与玩家当前连续实测', () => {
  it('无起点或未覆盖等级不输出猜测；单条未知环境实测能给出 ETA 与定时预测', () => {
    expect(projectForecast(rate([]), tomorrow).estimatedLevel).toBeUndefined()
    for (const level of ['50000000', '99999999'])
      expect(
        projectForecast(rate([observation('x', 0, level)]), tomorrow)
          .estimatedLevel,
      ).toBeUndefined()
    const early = rate([observation('novice', 2, '400')])
    expect(early.priorEvidence?.band.basis).toBe('reset_span_average')
    expect(projectForecast(early, tomorrow)).toMatchObject({
      risk: 'high',
      lastObservedLevel: '400',
      status: 'ok',
    })
    const r = rate([observation('anchor', 3, '1000000')])
    expect(r).toMatchObject({
      modelId: 'author_adaptive_v1',
      environment: {},
      observationIds: [],
      lastObservationId: 'anchor',
      priorEvidence: { authorWeight: 1 },
    })
    expect(projectForecast(r, tomorrow)).toMatchObject({
      risk: 'high',
      estimatedAt: 27 * hourMs,
    })
    expect(projectForecast(r, atLevel('1500000')).etaHours).toBeGreaterThan(0)
    expect(
      rate([observation('old', 0, '1000000')], [], 80 * hourMs),
    ).toMatchObject({ status: 'stale', lastObservedAt: 0 })
  })
  it('不同玩家的新增实测重配权重，充足样本切回本机，手动情景独立', () => {
    const a = observation('a', 0, '1000000')
    const b = observation('b', 6, '1500000')
    const c = observation('c', 12, '1600000')
    const d = observation('d', 18, '1700000')
    const blended = rate([a, b])
    expect(blended.priorEvidence!.authorWeight).toBeLessThan(1 / 7)
    const slow = rate([
      observation('early-a', 0, '100'),
      observation('early-b', 6, '200'),
    ])
    // Even an extreme difference cannot lift the six-hour measured pace by more than 1/6.
    expect(slow.rateAaPerDay!).toBeLessThanOrEqual(
      (8e-12 - 1e-12) * 4 * (1 + 1 / 6),
    )
    expect(projectForecast(blended, tomorrow).modelId).toBe(
      'latest_interval_v1',
    )
    expect(blended.observationIds).toEqual(['a', 'b'])
    expect(rate([a, { ...b, level: '1400000' }]).rateAaPerDay).not.toBe(
      blended.rateAaPerDay,
    )
    const mature = rate([a, b, c, d])
    expect(mature.modelId).toBe('recent_theil_sen_v1')
    expect(projectForecast(mature, tomorrow).modelId).toBe('latest_interval_v1')
    const timeline = historyAt([a, b], [], b.time.timestamp)
    expect(
      liveRoundRate(timeline, {
        mode: 'MANUAL_SCENARIO',
        manualRateAaPerDay: 5,
      }),
    ).toMatchObject({ modelId: 'manual_scenario_v1', rateAaPerDay: 5 })
  })
  it('同刻不产生速率；零增长不被先验冲掉；疑似转生后不借用旧速度', () => {
    const a = observation('a', 0, '1300000')
    expect(
      rate([a, { ...a, id: 'b', level: '1400000' }]).priorEvidence
        ?.authorWeight,
    ).toBe(1)
    const flat = rate([a, observation('b', 1, '1300000')])
    expect(projectForecast(flat, tomorrow)).toMatchObject({
      estimatedLevel: '1300000',
      rateAaPerDay: 0,
    })
    expect(projectForecast(flat, atLevel('1400000')).unreachable).toBe(true)
    expect(rate([a, observation('b', 2, '1000000')]).status).toBe(
      'insufficient_data',
    )
    const reset = rate([a, observation('reset', 2, '1')])
    expect(reset.observationIds).toEqual([])
    expect(reset.priorEvidence?.band.minLevel).toBe(1)
  })
  it('已知秘境只匹配同名样本；变更后无实测、未知日期边界均拒绝外推', () => {
    const realm: HistoryEvent = {
      id: 'r',
      type: 'realm_change',
      realmName: '遗忘 IV',
      source: 'manual',
      sequence: 0,
      time: { ...observation('r', 0, '1').time },
    }
    const a = observation('a', 1, '4800000')
    expect(rate([a], [realm]).priorEvidence?.realm).toBe('遗忘 IV')
    expect(
      rate([a], [{ ...realm, realmName: 'toString' }]).priorEvidence?.realm,
    ).toBeUndefined()
    expect(
      rate([a], [{ ...realm, time: observation('r', 2, '1').time }], 3 * hourMs)
        .anchorUsable,
    ).toBe(false)
    const date = knownRealmChange()
    const time = Date.parse('2026-10-19T15:00:00+08:00')
    expect(
      rate([{ ...a, time: { ...a.time, timestamp: time } }], [date], time)
        .anchorUsable,
    ).toBe(false)
  })
  it.skipIf(!existsSync(archive))(
    '正式拟合可从已验证备份重建；严格回放及未注入参数的分析始终隔离成品',
    () => {
      const original = migrateBackup(JSON.parse(readFileSync(archive, 'utf8')))
      const source = {
        observations: original.observations,
        events: [...original.events, knownRealmChange()],
      }
      expect(fitAuthorPrior(source, artifact.sourceSha256)).toEqual(artifact)
      const known = runBacktest(original, ['AUTO']).filter(
        (r) => r.horizon === 24,
      )
      expect(known).toHaveLength(343)
      expect(known.every((r) => r.status === 'unreplayable_origin')).toBe(true)
      expect(
        currentRoundRate(historyAt([observation('new', 0, '1000000')], [], 0))
          .modelId,
      ).toBeUndefined()
      const eligible = artifact.bands
        .filter((b) => b.basis !== 'reset_span_average')
        .reduce((sum, band) => sum + band.intervals, 0)
      expect(eligible).toBe(319)
    },
  )
})
