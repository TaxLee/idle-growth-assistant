import { measuredErrors } from './planAccuracy'
import {
  compatible,
  panelBand,
  timeTolerance,
  type Candidate,
  type PlanTrial,
  type TrialContext,
} from './planTrial'
import {
  legalReset,
  simulateSchedule,
  floorStat,
  type ScheduleModel,
} from './schedule'
import type { Followup, JointDeviation } from './planFollowup'

export type Advice = {
  status: 'insufficient' | 'projection' | 'observed' | 'qualified'
  reason: string
  windows: (number | null)[]
  accepted: string[]
  rounds: number
  eligible: number
  checked: number
  gap?: bigint
  accuracy: ReturnType<typeof measuredErrors>
  matching: number
  unit: '点' | '毫秒'
}
const abs = (x: bigint) => (x < 0n ? -x : x)
type TrialReview = { trial: PlanTrial; follow: Followup }
export function firstActionAdvice(
  c: TrialContext,
  model: ScheduleModel,
  paths: Candidate[],
  reports: TrialReview[],
  cancelled: boolean,
): Advice {
  const matching = reports
    .filter(
      ({ trial }) =>
        compatible(c, trial) &&
        trial.frozenAt < c.cutoff &&
        trial.cutoff <= trial.frozenAt &&
        trial.anchor <= trial.cutoff,
    )
    .filter(({ follow }) =>
      follow.links.every((l) => l.known <= c.cutoff && l.at <= c.cutoff),
    )
  const eligible = matching
    .filter(
      ({ follow }) =>
        follow.status === 'complete' &&
        follow.through <= c.anchor &&
        follow.links.length > 0,
    )
    .sort(
      (a, b) =>
        a.follow.through - b.follow.through ||
        a.trial.frozenAt - b.trial.frozenAt ||
        a.trial.id.localeCompare(b.trial.id),
    )
  const used = new Set<string>(),
    accepted: TrialReview[] = []
  let through = -Infinity
  for (const r of eligible) {
    if (r.trial.anchor < through || r.follow.rounds.some((id) => used.has(id)))
      continue
    through = r.follow.through
    r.follow.rounds.forEach((id) => used.add(id))
    accepted.push(r)
  }
  const observed = matching.some(
    (r) => r.follow.deviations.length > 0 && r.follow.links.length > 0,
  )
  const result: Advice = {
    status: observed ? 'observed' : 'projection',
    reason: '',
    windows: [],
    accepted: accepted.map((r) => r.trial.id),
    rounds: used.size,
    eligible: eligible.length,
    matching: matching.length,
    accuracy: measuredErrors(accepted.map((r) => r.follow)),
    checked: 0,
    unit: c.goals ? '毫秒' : '点',
  }
  const stop = (reason: string): Advice => ({ ...result, reason })
  if (cancelled) return stop('搜索已停止，请完成搜索后再核对首转。')
  if (c.cutoff - c.anchor > timeTolerance)
    return stop('起点距资料截点超过 5 分钟。请补记当前等级、面板和余额后重算。')
  if (accepted.length < 2)
    return stop(
      (reports.some(
        (r) =>
          compatible({ ...r.trial, horizon: c.horizon }, c) &&
          r.trial.horizon < c.horizon &&
          r.follow.status === 'complete' &&
          r.follow.through <= c.anchor &&
          r.trial.frozenAt <= c.cutoff &&
          r.follow.links.every((l) => l.known <= c.cutoff),
      )
        ? '已有随访的期限较短。'
        : '') +
        '同期限、配点、环境及属性范围还需 ' +
        (2 - accepted.length) +
        ' 次互不重叠的完整计划随访。请在转生前冻结日程。',
    )
  if (
    matching.some(
      ({ follow: f }) =>
        f.status === 'missing' &&
        f.endpoint &&
        f.deviations.some(
          (d) => d.levelError || d.costError || d.settlementError,
        ),
    )
  )
    return stop(
      '另有已执行路径出现实测误差，尚缺完整费用对照。请核对这份随访后再判断首转。',
    )
  if (matching.some((r) => r.follow.status === 'missed'))
    return stop('同条件下出现未按期购齐的实录，请补充新的达标对照并核对模型。')
  if (
    eligible.some((r) =>
      r.follow.deviations.some(
        (d) => d.elapsed > 0 && d.predictedGain === 0n && d.actualGain !== 0n,
      ),
    )
  )
    return stop('实测出现增长而冻结模型给出平台，无法用已测增量比例重放。')
  if (c.cost !== 'workbook' || c.payout !== 'cube')
    return stop(
      '当前误差回放已校验工作簿费用及立方结算。此费用或结算模型仍待独立核对。',
    )
  if (paths.some((p) => !p.complete))
    return stop(
      '有候选在途中缺少成长或作价依据，无法排除其他首转。请补记缺少轮龄的实测。',
    )
  if (paths.some((p) => p.direct))
    return stop('现款即可按所选费用购齐，请在首个可操作时刻核对购买。')
  const work =
    paths.reduce((n, p) => n + 1 + p.offsets.length, 0) *
    eligible.reduce((n, r) => n + r.follow.deviations.length, 0)
  if (work > 150000)
    return stop(
      '完整误差回放超过本机单次比较预算。此期限保留条件推演，可改用较短期限重新比较。',
    )
  const available = paths.filter((p) => p.complete)
  const earliest = Math.min(
    ...model.windows
      .filter((w) => w.end - w.start >= model.overhead)
      .map((w) => Math.max(0, w.start)),
  )
  const marks = new Set(
    available
      .filter((p) => !c.goals || p.hit !== undefined)
      .map((p) => p.offsets[0]),
  )
  if (
    !marks.has(earliest) ||
    ![...marks].some((t) => t !== undefined && t > earliest)
  )
    return stop('还需能在相同条件下评分的首个可操作时刻与延后转生方案。')
  const margin =
    eligible.reduce((m, { follow }) => {
      const err = c.goals ? BigInt(follow.etaErrorMs!) : follow.panelError!
      return abs(err) > m ? abs(err) : m
    }, 0n) * 2n
  const first = (p: Candidate) => (p.direct ? null : (p.offsets[0] ?? null))
  const score = (p: Candidate) =>
    c.goals
      ? p.hit === undefined
        ? undefined
        : -BigInt(p.hit)
      : BigInt(p.floor)
  const viable = new Set<number | null>()
  const rank = (scores: Map<number | null, bigint>) => {
    const ordered = [...scores].sort((a, b) =>
      a[1] > b[1] ? -1 : Number(a[1] < b[1]),
    )
    if (!ordered.length) return false
    for (const [w, v] of ordered) if (ordered[0][1] - v <= margin) viable.add(w)
    if (ordered.length > 1) {
      const gap = ordered[0][1] - ordered[1][1]
      if (result.gap === undefined || gap < result.gap) result.gap = gap
    }
    return true
  }
  const add = (
    scores: Map<number | null, bigint>,
    w: number | null,
    v: bigint | undefined,
  ) => {
    if (v !== undefined && (scores.get(w) === undefined || v > scores.get(w)!))
      scores.set(w, v)
  }
  const nominal = new Map<number | null, bigint>()
  available.forEach((p) => add(nominal, first(p), score(p)))
  rank(nominal)
  // Two distinct executions must support a state. A long schedule cannot
  // substitute several of its own steps for a second independent execution.
  const supported = (match: (d: JointDeviation) => boolean) =>
    accepted.filter((r) => r.follow.deviations.some(match)).length >= 2
  const family = (basis: string) =>
    basis
      .split(' · ')
      .slice(0, basis.startsWith('本轮自动') ? 2 : 1)
      .join(' · ')
  let uncovered = false,
    noHit = false,
    changedBy = ''
  const omitted = new Set<number>()
  for (const { trial, follow } of eligible) {
    const measured = follow.deviations
    // Rotate measured tuples within this execution so no observed adverse
    // transaction disappears in a path average. Never mix independent tickets.
    for (let shift = 0; shift < measured.length; shift++) {
      const scores = new Map<number | null, bigint>()
      const atRound = (i: number): ScheduleModel => {
        const d = measured[(i + shift) % measured.length]
        const priced =
          d.basketPrice > 0n ? d : measured.find((x) => x.basketPrice > 0n)!
        return {
          ...model,
          overhead: d.operationMs,
          grow(q) {
            const g = model.grow(q)
            if (g.level === undefined) return g
            const supports = (x: JointDeviation) =>
              x.band === panelBand(q.panel) &&
              x.resetGrowth === q.fromReset &&
              family(x.basis) === family(g.basis) &&
              x.elapsed + timeTolerance >= q.elapsed &&
              x.predictedGain > 0n
            if (!supported(supports)) uncovered = true
            // Coverage is a union of held-out durations. Perturbations remain
            // joint within a ticket even when it tested only one growth phase.
            const local = measured.filter(
              (x) => x.predictedGain > 0n && x.resetGrowth === q.fromReset,
            )
            const positive = local.length
              ? local
              : measured.filter((x) => x.predictedGain > 0n)
            const x = positive[(i + shift) % positive.length]
            if (!x) {
              uncovered = true
              return g
            }
            return {
              ...g,
              level:
                q.startLevel +
                ((g.level - q.startLevel) * x.actualGain) / x.predictedGain,
            }
          },
          settle(panel, level) {
            const v = model.settle(panel, level)
            if (
              !supported(
                (x) =>
                  x.band === panelBand(panel) &&
                  level ** 3n * 1000n >= x.predictedSettlement * 512n &&
                  level ** 3n * 1000n <= x.predictedSettlement * 1728n,
              )
            )
              uncovered = true
            return {
              ...v,
              raw:
                v.raw === undefined
                  ? undefined
                  : (v.raw * d.actualSettlement) / d.predictedSettlement,
            }
          },
          buy(panel, funds) {
            const equivalent = (funds * priced.basketPrice) / priced.paid
            const bought = model.buy(panel, equivalent)
            if (!bought) return
            const spent =
              (bought.spent * priced.paid + priced.basketPrice - 1n) /
              priced.basketPrice
            if (
              bought.spent &&
              !supported(
                (x) =>
                  x.paid > 0n &&
                  x.band === panelBand(panel) &&
                  x.afterBand === panelBand(bought.panel),
              )
            )
              uncovered = true
            return { ...bought, spent, balance: funds - spent }
          },
        }
      }
      const openingModel = atRound(0)
      for (const p of available) {
        const offsets: number[] = [],
          rounds: ScheduleModel[] = []
        for (const [i, offset] of p.offsets.entries()) {
          const m = atRound(i)
          const d = measured[(i + shift) % measured.length]
          const at = Math.max(0, offset + d.timingMs)
          if (
            !legalReset(m, at) ||
            (offsets.length && at <= offsets.at(-1)! + rounds.at(-1)!.overhead)
          ) {
            if (i === 0) omitted.add(offset)
            continue
          }
          offsets.push(at)
          rounds.push(m)
        }
        // A residual round contributes no score. It needs no growth evidence.
        const out = simulateSchedule(
          openingModel,
          offsets,
          'firstHit',
          (i) => rounds[i] ?? model,
        )
        if (out.status !== 'complete') {
          uncovered = true
          continue
        }
        add(
          scores,
          first(p),
          c.goals
            ? out.reachedAt === undefined
              ? undefined
              : -BigInt(out.reachedAt - model.anchor)
            : floorStat(out.panel),
        )
      }
      result.checked++
      const prev = viable.size
      if (!rank(scores)) noHit = true
      if (viable.size > prev) {
        const d = measured[shift]
        const ratio = (n: bigint, base: bigint) =>
          base ? String(Number((n * 10000n) / base) / 100) + '%' : '待核对'
        changedBy =
          trial.id +
          '（实结为等级立方的 ' +
          ratio(d.actualSettlement, d.predictedSettlement) +
          '，实付为同篮报价的 ' +
          ratio(d.paid, d.basketPrice) +
          '，转生偏移 ' +
          d.timingMs / 60000 +
          ' 分钟）'
      }
    }
  }
  result.windows = [...viable].sort((a, b) => (a ?? Infinity) - (b ?? Infinity))
  if (uncovered && !changedBy)
    return stop(
      '候选经过缺少两份独立随访支持的属性、增长方式或轮龄。请在这些状态下冻结并完成匹配随访。',
    )
  if (noHit) return stop('实测误差回放中有一组情景未能按期购齐。')
  if (
    viable.size === 1 &&
    result.windows[0] !== null &&
    omitted.has(result.windows[0])
  )
    return stop(
      '在实际操作偏移下，领先首转可能错过可操作窗口。请核对执行时刻后重算。',
    )
  if (viable.size !== 1 || viable.has(null))
    return stop(
      changedBy
        ? '随访 ' +
            changedBy +
            ' 的增长、到账、实付与操作偏差改变了首转排序。' +
            (uncovered ? '部分路径还缺同属性、同轮龄的实测覆盖。' : '')
        : '不同首转并列，或分差落在两侧已测终点误差之内。',
    )
  return {
    ...result,
    status: 'qualified',
    reason:
      '同条件的独立随访已覆盖，所评估首转在各次实测误差回放中均单独领先。',
  }
}
