import { measurementMismatch } from '../domain/calculatorMeasurement'
import { environmentCursor, observedChanges } from '../domain/environments'
import {
  compareTimed,
  panelFields,
  type AttributePanel,
  type BalanceObservation,
  type Deletion,
  type HistoryEvent,
  type HistoryRecord,
  type Instant,
  type Observation,
} from '../domain/history'
import { dateBounds } from '../domain/historyTime'
import { balanceVersionAt, phaseNames } from '../domain/rebirthLedger'
import { timelineAt } from '../domain/timeline'
import {
  samePanel,
  type Quote,
  type PayoutCurve,
} from '../domain/attributeBudget'
import { attributeNames } from '../domain/workbookScenario'

type SlotHistory = {
  observations: Observation[]
  events: HistoryEvent[]
  balances: BalanceObservation[]
  deletions: Deletion[]
}
type Row = HistoryRecord & { time: Instant }
export type Evidence = {
  id: string
  time: number
  sequence: number
  knownAt?: number
  label: string
  value: string
}
type MeasuredPoint = {
  row: Observation
  panel: AttributePanel
  environment?: string
  panelSources: Evidence[]
}
type PairedSettlement = {
  id: string
  level: bigint
  raw: bigint
  panel: AttributePanel
  environment: string
  evidence: Evidence
}

const sourceNames = {
  manual: '手动',
  txt_import: 'TXT',
  csv_import: 'CSV',
  screenshot: '已确认截图',
  confirmed_history: '已确认历史',
}
function evidence(row: Row, label: string, value: string): Evidence {
  return {
    id: row.id,
    time: row.time.timestamp,
    sequence: row.sequence,
    knownAt: row.editedAt ?? row.firstKnownAt,
    label: label + ' · ' + sourceNames[row.source],
    value,
  }
}
export function planningFacts(
  history: SlotHistory,
  asOf: number,
  through?: Pick<Observation, 'id' | 'sequence'>,
) {
  const timeline = timelineAt(history, asOf, through)
  const { grouping } = timeline
  const starts = new Map(
    grouping.cycles.flatMap((c) =>
      c.observations.map((o) => [o.id, c] as const),
    ),
  )
  const readings = new Map<string, Map<string, Evidence>>()
  for (const b of history.balances) {
    const v = balanceVersionAt(b, asOf)
    if (!v || v.powerRaw === null) continue
    const phases = readings.get(b.eventId) ?? new Map<string, Evidence>()
    phases.set(b.phase, {
      id: b.id,
      label: phaseNames[b.phase] + ' · 手动',
      time: v.time.timestamp,
      sequence: 0,
      knownAt: v.knownAt,
      value: v.powerRaw,
    })
    readings.set(b.eventId, phases)
  }
  const dated = timeline.known.flatMap((e) =>
    e.type === 'upgrade' && e.time.precision === 'date'
      ? [dateBounds(e.time.date, e.time.timeZone)]
      : [],
  )
  const rows: Row[] = [
    ...timeline.obs,
    ...timeline.known.flatMap((e) =>
      e.time.precision === 'date' ? [] : [{ ...e, time: e.time }],
    ),
  ].sort(compareTimed)
  const external = environmentCursor(
    observedChanges(timeline.obs, timeline.known).filter(
      (e) => e.type !== 'upgrade',
    ),
  )
  let previous = -Infinity
  let balance: bigint | undefined,
    balanceEvidence: Evidence[] = []
  let balanceIssue = '尚无可用余额实测。'
  let panel: AttributePanel = {},
    sources: Partial<Record<keyof AttributePanel, Evidence>> = {}
  let panelIssues: Partial<Record<keyof AttributePanel, string>> = {}
  const measured = new Map<string, MeasuredPoint>()
  const pairs: PairedSettlement[] = []
  const quotes: (Quote & { environment: string; evidence: Evidence })[] = []
  function unknownBalance(note: string, refs: Evidence[] = []) {
    balance = undefined
    balanceIssue = note
    balanceEvidence = refs
  }
  function interruptDate(at: number) {
    if (dated.some((d) => d.start <= at && d.end > previous)) {
      unknownBalance('只有日期的强化使收支顺序不确定，请补记之后的可用余额。')
      panel = {}
      sources = {}
      panelIssues = {}
    }
    previous = at
  }
  function reading(ref: Evidence) {
    const observed = BigInt(ref.value)
    if (balance !== undefined && balance !== observed) {
      unknownBalance(
        '收支待核对：按上笔余额和已记收支应余 ' +
          balance +
          '，余额实测为 ' +
          observed +
          '。',
        [...balanceEvidence, ref],
      )
      return false
    }
    balance = observed
    balanceEvidence = [ref]
    balanceIssue = ''
    return true
  }
  function money(delta: bigint | undefined, ref: Evidence) {
    if (delta === undefined) {
      unknownBalance(ref.label + '的金额未记录，请补记该笔金额或之后的余额。', [
        ref,
      ])
      return
    }
    if (balance === undefined) return
    balanceEvidence = [...balanceEvidence, ref]
    balance += delta
    if (balance < 0n) {
      unknownBalance('已记支出超过余额，请核对期间收支。', balanceEvidence)
      return false
    }
  }
  for (const row of rows) {
    interruptDate(row.time.timestamp)
    const context = external.at(row)
    const environment = context.uncertain
      ? undefined
      : JSON.stringify(context.eventIds)
    if ('level' in row) {
      const cycle = starts.get(row.id)!
      if (row.level === '1' && !cycle.startEventId)
        unknownBalance('这次 1 级重置缺少结算收支，请补记余额。')
      const calc =
        row.calculator && !measurementMismatch(row, cycle.startTime)
          ? row.calculator.current
          : undefined
      for (const [i, k] of panelFields.entries()) {
        const direct = row.observedPanel?.[k],
          saved = calc && String(BigInt(calc[i]))
        if (direct === undefined && saved === undefined) continue
        const value = direct ?? saved!
        if (direct !== undefined && saved !== undefined && direct !== saved) {
          delete panel[k]
          delete sources[k]
          panelIssues[k] =
            attributeNames[i] +
            '的面板实测与计算器实测不一致，请核对记录 ' +
            row.id
        } else {
          panel[k] = value
          delete panelIssues[k]
          sources[k] = evidence(
            row,
            (direct !== undefined ? '手动核对面板' : '计算器实测') +
              ' · ' +
              attributeNames[i],
            value,
          )
        }
      }
      if (row.observedBalanceRaw !== undefined)
        reading(evidence(row, '手动核对可用余额', row.observedBalanceRaw))
      measured.set(row.id, {
        row,
        panel: { ...panel },
        environment,
        panelSources: Object.values(sources),
      })
    } else if (row.type === 'rebirth' || row.type === 'upgrade') {
      const phases = readings.get(row.id)
      function readPhase(name: string) {
        const ref = phases?.get(name)
        if (ref && ref.time === row.time.timestamp)
          return reading({ ...ref, sequence: row.sequence })
      }
      if (row.type === 'rebirth') {
        let consistent = readPhase('beforeSettlement') !== false
        if (consistent) {
          money(
            row.actualSettledPowerRaw === undefined
              ? undefined
              : BigInt(row.actualSettledPowerRaw),
            evidence(row, '转生实结', row.actualSettledPowerRaw ?? '未知'),
          )
          consistent = readPhase('afterSettlement') !== false
        }
        if (
          consistent &&
          environment !== undefined &&
          context.state.gameVersion &&
          context.state.realmName &&
          row.confirmedFinalLevel &&
          row.actualSettledPowerRaw !== undefined
        )
          pairs.push({
            id: row.id,
            level: BigInt(row.confirmedFinalLevel),
            raw: BigInt(row.actualSettledPowerRaw),
            panel: { ...panel },
            environment,
            evidence: evidence(
              row,
              '确认最终等级／实际结算',
              row.confirmedFinalLevel + ' 级／' + row.actualSettledPowerRaw,
            ),
          })
        const level = grouping.rebirthLevels.get(row.id)
        if (level?.id === row.id)
          measured.set(row.id, {
            row: level,
            panel: { ...panel },
            environment,
            panelSources: Object.values(sources),
          })
      } else {
        const ref = evidence(row, '实际购买', row.costPowerRaw ?? '未知')
        const affordable = money(
          row.costPowerRaw === undefined
            ? undefined
            : -BigInt(row.costPowerRaw),
          ref,
        )
        const consistent =
          affordable !== false && readPhase('afterPurchase') !== false
        const conflicts = panelFields.filter(
          (k) =>
            row.before?.[k] !== undefined &&
            panel[k] !== undefined &&
            row.before[k] !== panel[k],
        )
        panel = { ...row.after }
        sources = {}
        panelIssues = {}
        for (const [i, k] of panelFields.entries()) {
          if (conflicts.includes(k)) {
            delete panel[k]
            panelIssues[k] =
              attributeNames[i] +
              '的购买前面板与之前实测不符，请核对记录 ' +
              row.id
          } else if (panel[k] !== undefined)
            sources[k] = evidence(
              row,
              '购买后 · ' + attributeNames[i],
              panel[k]!,
            )
        }
        if (
          consistent &&
          !conflicts.length &&
          environment !== undefined &&
          row.before &&
          row.after &&
          row.costPowerRaw !== undefined &&
          samePanel(row.before, row.before) &&
          samePanel(row.after, row.after)
        )
          quotes.push({
            id: row.id,
            before: row.before,
            after: row.after,
            cost: BigInt(row.costPowerRaw),
            environment,
            evidence: ref,
          })
      }
    }
  }
  interruptDate(asOf)
  const cutoff = {
    id: through?.id ?? '',
    sequence: through?.sequence ?? Infinity,
    time: { precision: 'second' as const, timeZone: 'UTC', timestamp: asOf },
  }
  const context = external.at(cutoff)
  const environment = context.uncertain
    ? undefined
    : JSON.stringify(context.eventIds)
  return {
    history,
    timeline,
    panel,
    panelIssues,
    sources,
    balance,
    balanceIssue,
    balanceEvidence,
    measured,
    environment,
    quotes: quotes.filter((q) => q.environment === environment),
    pairs: pairs.filter((p) => p.environment === environment),
  }
}
export type PlanningFacts = ReturnType<typeof planningFacts>

// Freeze a median ratio on previous comparable resets, then check an independently
// held-out last reset inside that training range. Keep the actual raw error visible.
export function pairedCurve(facts: PlanningFacts, panel: AttributePanel) {
  const matched = facts.pairs.filter((p) => samePanel(p.panel, panel))
  if (matched.length < 3) return
  const check = matched.at(-1)!
  // Restore the versions actually available before the validation reset. Later
  // backfills and revisions may inform today's ledger but cannot train that test.
  const past = planningFacts(facts.history, check.evidence.time - 1)
  if (past.environment !== facts.environment) return
  const training = past.pairs.filter((p) => samePanel(p.panel, panel))
  if (
    training.length < 2 ||
    new Set(training.map((p) => p.evidence.time)).size < 2
  )
    return
  const sorted = training
    .map((p) => ({ n: p.raw, d: p.level ** 3n }))
    .sort((a, b) =>
      a.n * b.d < b.n * a.d ? -1 : Number(a.n * b.d > b.n * a.d),
    )
  const a = sorted[Math.floor((sorted.length - 1) / 2)],
    b = sorted[Math.floor(sorted.length / 2)]
  const levels = training
    .map((p) => p.level)
    .sort((a, b) => (a < b ? -1 : Number(a > b)))
  const first = levels[0],
    last = levels.at(-1)!
  if (first === last || check.level < first || check.level > last) return
  const curve: PayoutCurve = {
    numerator: a.n * b.d + b.n * a.d,
    denominator: 2n * a.d * b.d,
    first,
    last,
  }
  const diff =
    (check.level ** 3n * curve.numerator) / curve.denominator - check.raw
  return {
    curve,
    training: training.map((p) => p.evidence),
    check: check.evidence,
    error: diff < 0n ? -diff : diff,
  }
}
