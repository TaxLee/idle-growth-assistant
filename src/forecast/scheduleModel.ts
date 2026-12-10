import {
  cubePayout,
  payoutAt,
  combatFields,
  type Prices,
  type Spending,
} from '../domain/attributeBudget'
import { panelFields, type AttributePanel } from '../domain/history'
import { integerCubeRoot } from '../domain/power'
import { type PayoutSource } from './attributePlan'
import { currentRoundRate, projectForecast } from './predict'
import { pairedCurve, type PlanningFacts } from './planningFacts'
import { dayMs } from './rates'
import { type Growth, type Objective, type ScheduleModel } from './schedule'
import { scheduleEconomy } from './scheduleEconomy'
import { sameAgeCurves } from './scheduleEvidence'
import { operationWindows } from './scheduleWindows'

export type PlanOptions = {
  horizon: number
  objective: Objective
  priority: Spending
  cost: Prices['kind']
  payout: PayoutSource
  overhead: number
  zone: string
  daily?: [string, string]
  carriedFallback?: boolean
  fallbackRawPerDay?: bigint
}
export function prepareSchedule(
  facts: PlanningFacts,
  o: PlanOptions,
  rate = currentRoundRate(facts.timeline),
): ScheduleModel {
  const anchor = rate.lastObservedAt
  if (anchor === undefined || rate.lastObservedLevel === undefined)
    throw Error('先记录本档等级，再到计算器填写三维原值。')
  // Timed AUTO declines unsafe numeric projections. An exact observed integer
  // is still valid for a zero-wait settlement under the same verified context.
  if (!rate.anchorUsable)
    throw Error(rate.warnings.join(' ') || '请在当前环境补记等级。')
  if (combatFields.some((k) => facts.panel[k] === undefined))
    throw Error('请在计算器填写攻击力、暴击伤害和物理／法术加成原值。')
  if (facts.balance === undefined) throw Error(facts.balanceIssue)
  if (
    (o.priority.exp !== undefined && facts.panel.exp === undefined) ||
    (o.priority.other !== undefined && facts.panel.other === undefined)
  )
    throw Error('请在计算器填写优先加点项目的原值。')
  if (
    o.cost === 'receipt' &&
    (!facts.quotes.length ||
      panelFields.some((k) => facts.panel[k] === undefined))
  )
    throw Error(
      '回执费用需要当前五项面板和同环境的已确认购买明细。可改用工作簿费用情景。',
    )
  if (
    !Number.isSafeInteger(o.horizon) ||
    o.horizon <= 0 ||
    o.horizon > 366 * dayMs ||
    !Number.isSafeInteger(o.overhead) ||
    o.overhead < 0 ||
    (o.fallbackRawPerDay !== undefined && o.fallbackRawPerDay < 0n)
  )
    throw Error('规划期限须大于零且至多 366 天，操作耗时和情景增量须为非负数。')
  const pairs = new Map<string, ReturnType<typeof pairedCurve>>()
  function paired(panel: AttributePanel) {
    const key = JSON.stringify(panel)
    if (!pairs.has(key)) pairs.set(key, pairedCurve(facts, panel))
    return pairs.get(key)
  }
  const curve = (panel: AttributePanel) =>
    o.payout === 'cube'
      ? cubePayout
      : o.payout === 'paired'
        ? paired(panel)?.curve
        : undefined
  const empirical = sameAgeCurves(facts)
  const cache = new Map<string, Growth>()
  const start = facts.timeline.grouping.cycles.at(-1)?.startTime
  const fit = rate.timed ?? rate
  const conflicting = fit.observationIds.filter((id) => {
    const panel = facts.measured.get(id)?.panel
    return (
      panel &&
      panelFields.some(
        (k) =>
          panel[k] !== undefined &&
          facts.panel[k] !== undefined &&
          panel[k] !== facts.panel[k],
      )
    )
  })
  return {
    ...scheduleEconomy(
      o.objective,
      o.priority,
      o.cost === 'receipt'
        ? { kind: 'receipt', quotes: facts.quotes }
        : { kind: 'workbook' },
      curve,
    ),
    anchor,
    age: start === undefined ? undefined : anchor - start,
    level: BigInt(rate.lastObservedLevel),
    panel: facts.panel,
    balance: facts.balance,
    horizon: o.horizon,
    overhead: o.overhead,
    objective: o.objective,
    windows: operationWindows(anchor, o.horizon, o.zone, o.daily),
    context: [
      rate.environment.realmName ?? '秘境未记',
      rate.environment.gameVersion ?? '版本未记',
      rate.environment.talentTier ?? '异能未记',
      rate.environment.expBonusDisplay ?? '经验显示未记',
    ].join(' · '),
    settle(panel, level) {
      const raw = payoutAt(level, curve(panel))
      const fit = o.payout === 'paired' ? paired(panel) : undefined
      return {
        raw,
        basis:
          raw === undefined
            ? '缺少覆盖当前面板和等级的结算依据。'
            : fit
              ? '实结比例情景，留后误差 ' + fit.error + ' 原始神力'
              : '按等级立方结算的情景',
        ids: fit ? [...fit.training, fit.check].map((e) => e.id) : [],
      }
    },
    grow(q) {
      const key = JSON.stringify([
        q.observed,
        q.fromReset,
        q.age,
        String(q.startLevel),
        q.elapsed,
        q.panel,
      ])
      const hit = cache.get(key)
      if (hit) return hit
      let growth: Growth
      if (q.observed && !conflicting.length) {
        const p = projectForecast(rate, {
          kind: 'time',
          timestamp: anchor + q.elapsed,
        })
        growth = {
          level: p.estimatedLevel ? BigInt(p.estimatedLevel) : undefined,
          basis: '本轮自动定时预测 · ' + (p.modelId ?? '无有效速率'),
          ids: [...p.observationIds, ...p.eventIds],
          samples: [
            {
              label: '本轮定时取样',
              points: p.observationIds.flatMap((id) => {
                const row = facts.measured.get(id)?.row
                return row
                  ? [{ id, time: row.time.timestamp, level: row.level }]
                  : []
              }),
            },
          ],
          warning: [...p.warnings, '本轮由最后实测向前外推。'].join(' '),
        }
      } else if (q.fromReset) growth = empirical(q.panel, q.elapsed)
      else if (q.age === undefined)
        growth = {
          basis: '轮中购买后',
          ids: [],
          warning: '轮中购买后的轮龄未知，请补记重置起点或自定增量。',
        }
      else {
        const increment = empirical(q.panel, q.age + q.elapsed, q.age)
        growth = {
          ...increment,
          level:
            increment.raw === undefined
              ? undefined
              : integerCubeRoot(q.startLevel ** 3n + increment.raw),
          basis: '轮中购买后 · ' + increment.basis,
        }
      }
      if (q.observed && conflicting.length)
        growth = {
          ...growth,
          warning: '本轮定时样本含不同的已确认面板。' + (growth.warning ?? ''),
          ids: [...new Set([...growth.ids, ...conflicting])],
        }
      if (growth.level === undefined && o.fallbackRawPerDay !== undefined) {
        growth = {
          ...growth,
          level: integerCubeRoot(
            q.startLevel ** 3n +
              (o.fallbackRawPerDay * BigInt(q.elapsed)) / BigInt(dayMs),
          ),
          basis:
            (o.carriedFallback
              ? '沿用本轮预计日增量 · '
              : '自填恒定增量情景 · ') +
            o.fallbackRawPerDay +
            ' 原始神力／天',
          warning:
            (growth.warning ?? '缺少实测覆盖。') +
            (o.carriedFallback
              ? ' 此段沿用本轮预计日增量。'
              : ' 此段采用自填增量。'),
        }
      }
      if (cache.size < 4096) cache.set(key, growth)
      return growth
    },
  }
}
