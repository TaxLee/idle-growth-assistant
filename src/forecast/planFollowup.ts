import { operationWindows } from './scheduleWindows'
import {
  combatFields,
  samePanel,
  workbookCost,
} from '../domain/attributeBudget'
import { environmentCursor, observedChanges } from '../domain/environments'
import {
  compareTimed,
  panelFields,
  type AttributePanel,
  type HistoryEvent,
  type HistoryRecord,
  type Instant,
} from '../domain/history'
import { dateBounds } from '../domain/historyTime'
import { timelineAt } from '../domain/timeline'
import { planningFacts, type PlanningFacts } from './planningFacts'
import { prepareSchedule, type PlanOptions } from './scheduleModel'
import { floorStat } from './schedule'
import { scheduleEconomy } from './scheduleEconomy'
import { panelBand, timeTolerance, type PlanTrial } from './planTrial'

export type JointDeviation = {
  start: string
  predictedGain: bigint
  actualGain: bigint
  predictedSettlement: bigint
  actualSettlement: bigint
  basketPrice: bigint
  paid: bigint
  timingMs: number
  operationMs: number
  elapsed: number
  band?: string
  afterBand?: string
  resetGrowth: boolean
  basis: string
  levelError: bigint
  baselineLevelError?: bigint
  settlementError: bigint
  costError: bigint
}
export interface Followup {
  id: string
  status: 'waiting' | 'deviated' | 'missing' | 'complete' | 'missed'
  reason: string
  anchor: number
  through: number
  rounds: string[]
  links: { id: string; at: number; known: number; label: string }[]
  deviations: JointDeviation[]
  endpoint?: { panel: AttributePanel; balance: string }
  panelError?: bigint
  unchangedPanelError?: bigint
  etaErrorMs?: number
  balanceError?: bigint
}
const hasPanel = (p: AttributePanel | undefined): p is AttributePanel =>
  !!p && panelFields.every((k) => p[k] !== undefined)
const prospective = (r: HistoryRecord, cut: number) =>
  r.firstKnownAt !== undefined &&
  r.firstKnownAt > cut &&
  r.time.precision !== 'date' &&
  r.time.timestamp > cut &&
  r.firstKnownAt >= r.time.timestamp
export function followPlan(
  t: PlanTrial,
  history: PlanningFacts['history'],
  asOf: number,
  slot: string,
): Followup {
  const end = t.anchor + t.horizon
  const out: Followup = {
    id: t.id,
    anchor: t.anchor,
    through: end,
    status: 'waiting',
    reason: '等待实际转生、购买和截止面板。',
    rounds: [],
    links: [],
    deviations: [],
  }
  const stop = (status: Followup['status'], reason: string): Followup => ({
    ...out,
    status,
    reason,
  })
  if (slot !== t.slot || asOf < t.frozenAt)
    return stop('missing', '这份冻结单属于另一档位或尚未生效。')
  const tl = timelineAt(history, asOf)
  const visible = new Map(
    [...tl.known, ...tl.obs].map((r) => [r.id, r] as const),
  )
  const balances = new Map(
    history.balances.map((b) => [
      b.id,
      b.versions.findLast((v) => v.knownAt <= asOf),
    ]),
  )
  if (
    t.sources.some((s) => {
      const r = visible.get(s.id)
      return r
        ? (r.editedAt ?? r.firstKnownAt ?? null) !== s.known
        : balances.get(s.id)?.knownAt !== s.known
    })
  )
    return stop('missing', '冻结时引用的记录已修订或删除，请从新实测重新冻结。')
  if (
    [...visible.values()].some(
      (r) =>
        r.firstKnownAt !== undefined &&
        r.firstKnownAt > t.frozenAt &&
        r.time.precision !== 'date' &&
        r.time.timestamp <= t.anchor,
    )
  )
    return stop('missing', '冻结后补入了起点之前的事实，请核对起点再冻结。')
  const latePurchases = tl.known.flatMap((e) => {
    if (
      e.type !== 'upgrade' ||
      e.time.precision !== 'date' ||
      (e.editedAt ?? e.firstKnownAt ?? -Infinity) <= t.frozenAt
    )
      return []
    const bounds = dateBounds(e.time.date, e.time.timeZone)
    return bounds.start <= t.anchor ? [{ bounds, time: e.time }] : []
  })
  if (latePurchases.length) {
    const frozen = planningFacts(history, t.cutoff)
    // Spending invalidates carried balances and panels independently. A later
    // direct balance reading starts a new balanceEvidence chain.
    const oldestReading = Math.min(
      frozen.balanceEvidence[0]?.time ?? -Infinity,
      ...Object.values(frozen.sources).map((s) => s.time),
    )
    const overlap = latePurchases.find((p) => p.bounds.end > oldestReading)
    if (overlap)
      return stop(
        'missing',
        `冻结后补记或修订了 ${overlap.time.date}（${overlap.time.timeZone}）的强化，起点面板或余额沿用了当天或更早的实测。`,
      )
  }
  const sorted = tl.known
    .flatMap((e) =>
      e.time.precision === 'date' ? [] : [{ ...e, time: e.time }],
    )
    .sort(compareTimed)
  type Reset = Extract<HistoryEvent, { type: 'rebirth' }>
  const resets = sorted.filter(
    (e): e is Reset =>
      e.type === 'rebirth' &&
      e.time.timestamp > t.frozenAt &&
      e.time.timestamp <= end + timeTolerance,
  )
  const link = (r: HistoryRecord & { time: Instant }, label: string) =>
    out.links.push({
      id: r.id,
      at: r.time.timestamp,
      known: r.editedAt ?? r.firstKnownAt!,
      label,
    })
  if (!t.steps.length)
    return stop('missing', '此路径无完整转生。请跟进含转生及关联购买的日程。')
  if (
    !hasPanel(t.panel) ||
    !t.environment ||
    t.context.includes('版本未记') ||
    t.context.includes('秘境未记')
  )
    return stop('missing', '请先确认秘境、版本与五项起始面板，再冻结新日程。')
  const target = t.goals
  const hit = (p: AttributePanel) =>
    !!target &&
    combatFields.every(
      (k) => p[k] !== undefined && BigInt(p[k]!) >= BigInt(target[k]),
    )
  let receiptEnd: (HistoryRecord & { time: Instant }) | undefined
  let receiptBalance: string | undefined
  let funds = BigInt(t.balance),
    actualPanel = t.panel,
    reached: number | undefined
  const windows = operationWindows(t.anchor, t.horizon, t.zone, t.daily)
  const options: PlanOptions = {
    horizon: t.horizon,
    zone: t.zone,
    daily: t.daily,
    overhead: t.overhead,
    objective: target
      ? {
          kind: 'target',
          goals: {
            attack: BigInt(target.attack),
            crit: BigInt(target.crit),
            bonus: BigInt(target.bonus),
          },
        }
      : { kind: 'deadline' },
    cost: t.cost,
    payout: t.payout,
    priority: {
      exp: t.priority.exp === undefined ? undefined : BigInt(t.priority.exp),
      other:
        t.priority.other === undefined ? undefined : BigInt(t.priority.other),
    },
    fallbackRawPerDay:
      t.fallback === undefined ? undefined : BigInt(t.fallback),
  }
  const economy = scheduleEconomy(
    options.objective,
    options.priority,
    { kind: 'workbook' },
    () => undefined,
  )
  let originalModel: ReturnType<typeof prepareSchedule> | undefined
  let readyAt = t.anchor
  const consumed = new Set<string>()
  if (t.initialSpend !== undefined) {
    const first = sorted.find(
      (e) =>
        e.type === 'upgrade' &&
        !e.rebirthId &&
        e.time.timestamp > t.frozenAt &&
        Math.abs(e.time.timestamp - t.initialAt!) <= timeTolerance,
    )
    if (
      first?.type !== 'upgrade' ||
      !prospective(first, t.frozenAt) ||
      !hasPanel(first.after) ||
      first.costPowerRaw === undefined
    )
      return stop('missing', '请在首个操作时刻记录现款购买的前后面板与实付。')
    if (
      !first.before ||
      !samePanel(first.before, t.panel) ||
      !samePanel(first.after, t.steps[0].before) ||
      first.costPowerRaw !== t.initialSpend
    )
      return stop('deviated', '首笔独立购买的面板或开支偏离冻结路径。')
    // A changed time for a mid-round purchase changes its starting level.
    // Without a level reading there we cannot isolate a growth residual.
    if (first.time.timestamp !== t.initialAt && t.initialAt !== t.anchor)
      return stop('deviated', '轮中现款购买改期，需要重新确认购买时等级。')
    link(first, '现款购买')
    if (resets[0] && compareTimed(first, resets[0]) >= 0) {
      link(resets[0], '转生')
      return stop('deviated', '冻结日程要求先用现款购买，再进行首次转生。')
    }
    readyAt = first.time.timestamp
    consumed.add(first.id)
    actualPanel = first.after
    funds -= BigInt(first.costPowerRaw)
  }
  for (const [i, s] of t.steps.entries()) {
    if (reached !== undefined) break
    const at = t.anchor + s.offset,
      reset = resets[i]
    if (!reset)
      return stop(
        asOf < at + timeTolerance ? 'waiting' : 'missing',
        '第 ' + (i + 1) + ' 次：请记录转生时刻、最终等级和实结。',
      )
    link(reset, '转生')
    if (!prospective(reset, t.frozenAt))
      return stop('missing', '转生缺少冻结后的发生与获知时刻。')
    const delta = reset.time.timestamp - at
    if (Math.abs(delta) > timeTolerance || reset.time.timestamp > end)
      return stop(
        'deviated',
        '第 ' +
          (i + 1) +
          ' 次转生较计划偏移 ' +
          (delta / 60000).toFixed(2) +
          ' 分钟，超出执行窗口。',
      )
    const cycle = tl.grouping.cycles.find((c) => c.startEventId === reset.id)
    const previous =
      cycle && tl.grouping.cycles[tl.grouping.cycles.indexOf(cycle) - 1]
    if (
      !previous ||
      previous.startTime === undefined ||
      previous.status !== 'completed'
    )
      return stop('missing', '请补齐被此次转生结束的轮次起点。')
    out.rounds.push(previous.id)
    if (!reset.confirmedFinalLevel || reset.actualSettledPowerRaw === undefined)
      return stop('missing', '请在本次转生补记最终等级和实际结算。')
    const raw = BigInt(reset.actualSettledPowerRaw),
      level = BigInt(reset.confirmedFinalLevel)
    if (
      previous.observations.some((o) => BigInt(o.level) > level) ||
      tl.grouping.suggestions.some((s) =>
        previous.observations.some((o) => o.id === s.afterId),
      )
    )
      return stop(
        'deviated',
        '本轮实测下降或超过确认最终等级，请核对轮界和等级。',
      )
    const before = actualPanel
    const opening = funds
    funds += raw
    // Deadline accounting ends at the horizon. A later purchase still breaks
    // the evidence chain if it falls before the reading used to prove that endpoint.
    const purchases = sorted.filter(
      (e) =>
        e.type === 'upgrade' &&
        e.rebirthId === reset.id &&
        (target !== undefined || e.time.timestamp <= end),
    )
    let paid = 0n,
      bought = reset.time.timestamp
    for (const p of purchases) {
      if (p.type !== 'upgrade' || reached !== undefined) continue
      link(p, '关联购买')
      if (
        !prospective(p, t.frozenAt) ||
        p.costPowerRaw === undefined ||
        !hasPanel(p.after) ||
        !hasPanel(p.before)
      )
        return stop('missing', '请补记关联购买的花费、前后五项面板与获知时刻。')
      if (
        !samePanel(actualPanel, p.before) ||
        panelFields.some((k) => BigInt(p.after![k]!) < BigInt(p.before![k]!))
      )
        return stop('deviated', '购买与前一面板不连续，请核对中途加点。')
      const nextReset = resets[i + 1]
      if (
        compareTimed(p, reset) <= 0 ||
        (nextReset && compareTimed(p, nextReset) >= 0) ||
        p.time.timestamp > end
      )
        return stop('deviated', '实际购买超出本轮或规划截止。')
      consumed.add(p.id)
      bought = p.time.timestamp
      paid += BigInt(p.costPowerRaw)
      funds -= BigInt(p.costPowerRaw)
      actualPanel = p.after
      if (hit(actualPanel)) reached ??= bought
    }

    const actualPurchases = purchases.filter((p) => consumed.has(p.id))
    if (funds < 0n)
      return stop('deviated', '实录支出超过可用余额，请核对收支。')
    if (
      !windows.some(
        (w) =>
          w.start <= reset.time.timestamp - t.anchor &&
          bought - t.anchor <= w.end,
      )
    )
      return stop('deviated', '实际转生或购齐时刻超出冻结的可操作时段。')
    const operation = bought - reset.time.timestamp
    if (purchases.length && Math.abs(operation - t.overhead) > timeTolerance)
      return stop(
        'deviated',
        '购买完成时刻偏离约定操作耗时 ' +
          ((operation - t.overhead) / 60000).toFixed(2) +
          ' 分钟。',
      )
    // A measured price multiplier describes the actual basket, independently of
    // any difference in the size of the basket predicted before the reset.
    const price = workbookCost(before, actualPanel)
    const actualGain = level - BigInt(s.start),
      predictedGain = BigInt(s.level) - BigInt(s.start)
    if (actualGain < 0n || predictedGain < 0n)
      return stop('deviated', '确认等级低于本轮起点，请核对重置记录。')
    if ((price === 0n) !== (paid === 0n))
      return stop('deviated', '实付与属性变化无法配对。')
    if (t.cost === 'workbook') {
      const basket = economy.buy(
        before,
        paid ? ((opening + raw) * price) / paid : opening + raw,
      )
      if (!purchases.length && basket && !samePanel(basket.panel, before))
        return stop(
          'missing',
          '按已记收支可购买，请补记实际购买，或核对费用和执行偏差。',
        )
      if (!basket || !samePanel(basket.panel, actualPanel))
        return stop('deviated', '实际购买偏离本计划的配点顺序或可购档位。')
    }
    for (const b of history.balances.filter(
      (b) =>
        b.eventId === reset.id ||
        actualPurchases.some((p) => p.id === b.eventId),
    )) {
      const v = b.versions.findLast((v) => v.knownAt <= asOf)
      if (!v || v.powerRaw === null) continue
      out.links.push({
        id: b.id,
        at: v.time.timestamp,
        known: v.knownAt,
        label: '余额实测',
      })
      const expected =
        b.phase === 'beforeSettlement'
          ? opening
          : b.phase === 'afterSettlement'
            ? opening + raw
            : opening +
              raw -
              purchases
                .slice(0, purchases.findIndex((p) => p.id === b.eventId) + 1)
                .reduce(
                  (a, p) =>
                    a + BigInt(p.type === 'upgrade' ? p.costPowerRaw! : '0'),
                  0n,
                )
      if (
        b.phase === 'afterPurchase' &&
        b.eventId === actualPurchases.at(-1)?.id &&
        v.time.timestamp === bought
      ) {
        receiptEnd = actualPurchases.at(-1)
        receiptBalance = v.powerRaw
      }
      if (
        v.knownAt < t.frozenAt ||
        v.knownAt < v.time.timestamp ||
        BigInt(v.powerRaw) !== expected
      )
        return stop('deviated', '余额回执与实结及购买不符。')
    }
    // Score the scheduled endpoint as frozen. For the replay multiplier, hold
    // actual exposure fixed so timing error is not also charged as growth.
    const elapsed = reset.time.timestamp - readyAt
    if (elapsed < 0) return stop('deviated', '实际重置早于上一笔购买完成。')
    let comparableGain = predictedGain,
      basis = s.basis
    if (elapsed !== s.elapsed || !samePanel(before, s.before)) {
      try {
        originalModel ??= prepareSchedule(
          planningFacts(history, t.cutoff),
          options,
        )
        const startLevel = BigInt(s.start)
        const growth =
          elapsed === 0
            ? { level: startLevel, basis: s.basis }
            : originalModel.grow({
                elapsed,
                startLevel,
                panel: before,
                age:
                  i > 0
                    ? 0
                    : t.age === undefined
                      ? undefined
                      : t.age + readyAt - t.anchor,
                observed: i === 0 && t.initialSpend === undefined,
                fromReset: i > 0,
              })
        if (growth.level === undefined)
          return stop(
            'missing',
            '冻结模型在实际操作轮龄或面板上缺少覆盖，无法拆分时间与成长偏差。',
          )
        comparableGain = growth.level - startLevel
        basis = growth.basis
      } catch {
        return stop('missing', '无法确定规划开始时的轮龄。')
      }
    }
    if (!actualPurchases.length && t.overhead > 0)
      return stop('missing', '本次没有关联购买，未能测量约定的额外操作耗时。')
    readyAt = bought
    out.deviations.push({
      start: s.start,
      actualGain,
      predictedGain: comparableGain,
      predictedSettlement: level ** 3n,
      actualSettlement: raw,
      basketPrice: price,
      paid,
      timingMs: delta,
      operationMs: purchases.length ? operation : t.overhead,
      elapsed,
      band: panelBand(before),
      afterBand: panelBand(actualPanel),
      resetGrowth: i > 0,
      basis,
      levelError: level - BigInt(s.level),
      baselineLevelError:
        s.baselineLevel === undefined
          ? undefined
          : level - BigInt(s.baselineLevel),
      settlementError: raw - BigInt(s.settled),
      costError: paid - BigInt(s.spent),
    })
  }
  const through = target && reached !== undefined ? reached : end
  out.through = through
  if (asOf < through)
    return stop('waiting', '已关联转生，等待规划截止的五项面板和余额实测。')
  // A linked after-purchase balance at the terminal purchase is a direct
  // endpoint. A later panel can bracket a deadline if no economics changed.
  const lastPurchase = sorted.findLast((e) => consumed.has(e.id))
  const direct =
    receiptEnd &&
    receiptEnd.time.timestamp === through &&
    receiptEnd.id === lastPurchase?.id
  const measurement = direct
    ? undefined
    : tl.obs
        .filter(
          (r) =>
            prospective(r, t.frozenAt) &&
            r.time.timestamp >= through &&
            r.time.timestamp <= through + 86400000 &&
            hasPanel(r.observedPanel) &&
            r.observedBalanceRaw !== undefined,
        )
        .sort(compareTimed)
        .find(
          (r) =>
            (!lastPurchase || compareTimed(r, lastPurchase) > 0) &&
            compareTimed(r, resets[out.rounds.length - 1]) > 0,
        )
  const endpoint = direct ? receiptEnd : measurement
  if (!endpoint)
    return stop(
      'missing',
      '请补记终点购买后的余额，或截止后 24 小时内、下一笔收支前的等级、五项面板和余额实测。',
    )
  if (measurement) link(measurement, '期末实测')
  const p = measurement?.observedPanel ?? actualPanel
  const endingBalance = BigInt(
    measurement?.observedBalanceRaw ?? receiptBalance!,
  )
  const last = endpoint.time.timestamp
  const external = environmentCursor(
    observedChanges(tl.obs, tl.known).filter((e) => e.type !== 'upgrade'),
  ).at(endpoint)
  if (
    external.uncertain ||
    JSON.stringify(external.eventIds) !== t.environment ||
    tl.known.some(
      (e) =>
        e.type === 'upgrade' &&
        e.time.precision === 'date' &&
        dateBounds(e.time.date, e.time.timeZone).end > t.anchor &&
        dateBounds(e.time.date, e.time.timeZone).start <= last,
    )
  )
    return stop('deviated', '执行期间环境变化或存在仅知日期的加点。')
  const origin = visible.get(t.anchorId)
  if (!origin || origin.time.precision === 'date')
    return stop('missing', '缺少规划起点的时间记录。')
  const anchor = { id: origin.id, sequence: origin.sequence, time: origin.time }
  const during = (row: Parameters<typeof compareTimed>[0]) =>
    compareTimed(row, anchor) > 0 && compareTimed(row, endpoint) <= 0
  const executed = new Set(resets.slice(0, out.rounds.length).map((r) => r.id))
  if (
    sorted.some(
      (e) => e.type === 'upgrade' && !consumed.has(e.id) && during(e),
    ) ||
    tl.grouping.cycles.some((c) => {
      if (
        c.startTime === undefined ||
        (c.startEventId && executed.has(c.startEventId))
      )
        return false
      const level = c.observations[0]
      const reset = c.startEventId && visible.get(c.startEventId)
      // An adjacent reset and level 1 open their shared cycle at its first source row.
      const first =
        reset &&
        'type' in reset &&
        reset.type === 'rebirth' &&
        compareTimed(reset, level) < 0
          ? reset
          : level
      return during(first)
    })
  )
    return stop('deviated', '期末实测前另有转生或购买，请核对实际操作顺序。')
  let recordedFunds = BigInt(t.balance),
    recordedPanel = t.panel
  const transactions = sorted.filter(
    (e) =>
      consumed.has(e.id) ||
      resets.slice(0, out.rounds.length).some((r) => r.id === e.id),
  )
  let next = 0
  for (const o of tl.obs.filter(during).sort(compareTimed)) {
    while (
      next < transactions.length &&
      compareTimed(transactions[next], o) <= 0
    ) {
      const e = transactions[next++]
      if (e.type === 'rebirth')
        recordedFunds += BigInt(e.actualSettledPowerRaw!)
      if (e.type === 'upgrade') {
        recordedFunds -= BigInt(e.costPowerRaw!)
        recordedPanel = e.after!
      }
    }
    if (
      o.observedBalanceRaw !== undefined &&
      BigInt(o.observedBalanceRaw) !== recordedFunds
    )
      return stop('deviated', '期间余额实测与实结及购买不符。')
    if (
      panelFields.some(
        (k) =>
          o.observedPanel?.[k] !== undefined &&
          o.observedPanel[k] !== recordedPanel[k],
      )
    )
      return stop('deviated', '期间另有面板实测与购买记录不符。')
    if (o.id !== measurement?.id && prospective(o, t.frozenAt))
      link(o, '期间等级实测')
  }
  const chosen = t.candidates[t.selected]
  out.endpoint = { panel: p, balance: String(endingBalance) }
  out.panelError = floorStat(p) - BigInt(chosen.floor)
  out.unchangedPanelError = floorStat(p) - floorStat(t.panel)
  out.balanceError = endingBalance - BigInt(t.steps.at(-1)!.balance)
  if (!samePanel(actualPanel, p) || endingBalance !== funds)
    return stop(
      'deviated',
      '期末实测与实录账目不一致，请核对缺少的购买或余额。',
    )
  if (target && (reached === undefined || chosen.hit === undefined))
    return stop(
      'missed',
      '实际或预计未在期限内购齐，缺少可比较的首次达标用时。',
    )
  if (reached !== undefined) out.etaErrorMs = reached - t.anchor - chosen.hit!
  if (!out.deviations.some((d) => d.paid > 0n))
    return stop('missing', '缺少已执行的正额购买，无法验证费用。')
  return stop('complete', '已按冻结日程核对实际转生、购买与期末实测。')
}
