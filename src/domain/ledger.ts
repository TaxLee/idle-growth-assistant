import {
  attributes,
  type Archive,
  type Attribute,
  type Balance,
  type Fact,
  type GrowthEvent,
  type History,
  type LedgerHistory,
  type Instant,
  type Observation,
  type Panel,
  type Phase,
} from './model'
import { parseLevel, parsePower } from './power'
import {
  compareOrder,
  historyAt,
  rebirthPairs,
  timeline,
  transactionEnvironment,
} from './timeline'
import { nextDay, parseDay, parseLocal, startOfDay } from './time'
import { fields, workbookZone } from './workbook'

type Upgrade = Extract<GrowthEvent, { type: 'upgrade' }>
type Rebirth = Extract<GrowthEvent, { type: 'rebirth' }>
export type Transaction = Upgrade | Rebirth
type Through = { id: string; sequence: number; at?: number }
export type Proof = { id: string; knownAt?: number; at: number; version: number }
export type Receipt = { id: string; before: Panel; after: Panel; cost: bigint; proof: Proof }
export type Settlement = {
  id: string
  level: string
  amount: bigint
  panel: Panel
  proof: Proof
}
export type ReadingAt = Proof & {
  eventId: string
  phase: Phase
  time: Instant
  powerRaw: string
  source: 'manual'
  sequence: number
  firstKnownAt: number
}
export type Ledger = {
  balance?: bigint
  balanceIssue?: { observationId: string; message: string }
  environment?: string
  panel: Panel
  balanceEvidence: Proof[]
  panelEvidence: Partial<Record<Attribute, Proof>>
  panelIssues: Partial<Record<Attribute, string>>
  quotes: Receipt[]
  settlements: Settlement[]
  warnings: Map<string, string[]>
  panels: Map<string, Panel>
  opening: Map<string, { panel: Panel; ids: string[] }>
}

export function isTransaction(event: GrowthEvent): event is Transaction {
  return event.type === 'upgrade' || event.type === 'rebirth'
}
export const phaseLabels: Record<Phase, string> = {
  beforeSettlement: '结算前余额',
  afterSettlement: '结算后余额',
  afterPurchase: '购买后余额',
}

function valueAt(row: Fact, at: number): Proof {
  return {
    id: row.id,
    at,
    version: row.revisions?.length ?? 0,
    knownAt: row.editedAt ?? row.firstKnownAt,
  }
}
function proofOf({ id, at, version, knownAt }: Proof): Proof {
  return { id, at, version, knownAt }
}

// Determine the known version before filtering on the time it happened.
// A correction can move an event across either end of the occurrence window.
function prefix(data: History, asOf: number, through?: Through) {
  const h = historyAt(data, asOf)
  const limit = Math.min(asOf, through?.at ?? asOf)
  const visible = (f: Fact) => {
    if (f.time.precision === 'date') return startOfDay(f.time) <= limit
    const when = f.time.timestamp
    if (when !== limit) return when < limit
    return !through || (through.at ?? asOf) > asOf || compareOrder(f, through) <= 0
  }
  h.events = h.events.filter(visible)
  h.observations = h.observations.filter(visible)
  return h
}
function knownReadings(events: GrowthEvent[], balances: Balance[], asOf: number) {
  const owners = new Map(events.map((e) => [e.id, e]))
  const result: ReadingAt[] = []
  for (const b of balances) {
    const event = owners.get(b.eventId)
    if (!event || event.time.precision === 'date') continue
    const version = b.versions.findLastIndex((v) => v.knownAt <= asOf)
    if (version < 0) continue
    const { time, powerRaw, knownAt } = b.versions[version]
    if (powerRaw === null || time.timestamp !== event.time.timestamp) continue
    result.push({
      id: b.id,
      phase: b.phase,
      eventId: b.eventId,
      source: b.source,
      sequence: event.sequence,
      at: time.timestamp,
      time,
      powerRaw,
      knownAt,
      version,
      firstKnownAt: b.versions[0].knownAt,
    })
  }
  return result.sort(
    (a, b) =>
      a.at - b.at ||
      compareOrder(
        { id: a.eventId, sequence: a.sequence },
        { id: b.eventId, sequence: b.sequence },
      ) ||
      Number(b.phase === 'beforeSettlement') - Number(a.phase === 'beforeSettlement'),
  )
}
export function balancesAt(data: Archive, asOf: number, through?: Through): ReadingAt[] {
  return knownReadings(prefix(data, asOf, through).events, data.balances, asOf)
}

function previousPanel(row: Observation, start?: number): Panel | undefined {
  const scenario = row.calculator
  if (!scenario) return
  try {
    if (
      parseLevel(scenario.level).toString() !== row.level ||
      parseLocal(scenario.observedAt, workbookZone).timestamp !== row.time.timestamp ||
      (start !== undefined && parseLocal(scenario.rebirthAt, workbookZone).timestamp !== start)
    )
      return
    const panel: Panel = {}
    for (const [index, key] of attributes.entries())
      panel[key] = BigInt(scenario.current[index]).toString()
    return panel
  } catch {
    // An earlier archive may retain a snapshot after its observation was corrected.
    return
  }
}

function beforePurchase(row: Observation, purchase: Upgrade) {
  return (
    purchase.time.precision !== 'date' &&
    (row.time.timestamp < purchase.time.timestamp ||
      (row.time.timestamp === purchase.time.timestamp && compareOrder(row, purchase) < 0))
  )
}

type Original = { row: Observation; deletedAt?: number }
function linkedVersion(purchase: Upgrade, origin?: Original) {
  const source = purchase.beforeMeasurement
  if (!source) return true
  if (!origin || source.asOf > (origin.deletedAt ?? Infinity)) return false
  const { row } = origin
  // Two commits can share a clock tick. In that case either visible version
  // can be the witness, but the measurement must precede the purchase in game.
  function valid(fact: Fact) {
    if (
      !('level' in fact) ||
      !source ||
      !beforePurchase(fact, purchase) ||
      (fact.editedAt ?? fact.firstKnownAt ?? -Infinity) > source.asOf
    )
      return false
    const panel = previousPanel(fact)
    return !!panel && attributes.every((key) => purchase.before?.[key] === panel[key])
  }
  if (valid(row)) return true
  return row.revisions?.some((v) => v.until >= source.asOf && valid(v.row)) ?? false
}
export function purchaseEvidenceValid(data: History, purchase: Upgrade): boolean {
  const id = purchase.beforeMeasurement?.observationId
  if (!id) return !purchase.beforeMeasurement
  const row = data.observations.find((r) => r.id === id)
  if (row) return linkedVersion(purchase, { row })
  const old = data.deletions.find((d) => d.id === id)
  return (
    !!old?.row &&
    'level' in old.row &&
    linkedVersion(purchase, { row: old.row, deletedAt: old.deletedAt })
  )
}

function isWholePrice(before: Panel | undefined, after: Panel | undefined) {
  return (
    !!before &&
    !!after &&
    attributes.every((k) => {
      const a = before[k],
        b = after[k]
      return a !== undefined && b !== undefined && BigInt(b) >= BigInt(a)
    }) &&
    attributes.some((k) => before[k] !== after[k])
  )
}

type Step = { row: Observation | Transaction; at: number }
function steps(h: History) {
  const result: Step[] = h.observations.map((row) => ({ row, at: row.time.timestamp }))
  for (const row of h.events) {
    if (isTransaction(row))
      result.push({
        row,
        at: row.time.precision === 'date' ? startOfDay(row.time) : row.time.timestamp,
      })
  }
  return result.sort(
    (a, b) =>
      a.at - b.at ||
      Number(b.row.time.precision === 'date') - Number(a.row.time.precision === 'date') ||
      compareOrder(a.row, b.row),
  )
}

// Panel objects are never mutated after assignment. This allows one snapshot to
// serve many thousands of observations between purchases without copying it.
export function ledger(data: LedgerHistory, asOf: number, through?: Through): Ledger {
  const h = prefix(data, asOf, through)
  const view: Ledger = {
    balance: undefined,
    panel: {},
    balanceEvidence: [],
    panelEvidence: {},
    panelIssues: {},
    quotes: [],
    settlements: [],
    warnings: new Map(),
    panels: new Map(),
    opening: new Map(),
  }
  function warn(id: string, message: string) {
    const messages = view.warnings.get(id) ?? []
    messages.push(message)
    view.warnings.set(id, messages)
  }
  const players = new Set(h.observations.map((o) => o.playerId).filter(Boolean))
  if (players.size > 1) {
    warn('', '本档有不同玩家 ID，暂不合并神力和属性。')
    return view
  }
  const context = transactionEnvironment(h, Math.min(asOf, through?.at ?? asOf))
  view.environment = context.environment
  const readings = new Map<string, Partial<Record<Phase, ReadingAt>>>()
  for (const r of knownReadings(h.events, data.balances, asOf)) {
    const byPhase = readings.get(r.eventId) ?? {}
    byPhase[r.phase] = r
    readings.set(r.eventId, byPhase)
  }
  const paired = rebirthPairs(h)
  const ends = new Map<string, Observation>()
  for (const o of h.observations) {
    const parent = paired.get(o.id)
    if (parent) ends.set(parent, o)
  }
  const origins = new Map<string, Original>()
  if (h.events.some((e) => e.type === 'upgrade' && e.beforeMeasurement)) {
    for (const row of data.observations)
      if (row.calculator || row.revisions) origins.set(row.id, { row })
    for (const d of data.deletions)
      if (d.row && 'level' in d.row) origins.set(d.id, { row: d.row, deletedAt: d.deletedAt })
  }
  let start: number | undefined
  let uncertainUntil = -Infinity
  // Keep the point-in-time panel intact. A purchase immediately following the
  // reset can instead supply the starting attributes for that round's growth.
  let openingIds: string[] = []
  function opening() {
    if (!openingIds.length) return
    const ids = [...new Set(Object.values(view.panelEvidence).map((source) => source.id))]
    const value = { panel: view.panel, ids }
    for (const id of openingIds) view.opening.set(id, value)
  }
  function forgetBalance() {
    view.balance = undefined
    view.balanceEvidence = []
    delete view.balanceIssue
  }
  function readBalance(id: string, name: string, amount: bigint, source: Proof) {
    const expected = view.balance
    view.balance = amount
    view.balanceEvidence = [source]
    delete view.balanceIssue
    if (expected !== undefined && expected !== amount) {
      const message = name + '按收支应为 ' + expected + '，实录 ' + amount + '。'
      warn(id, message)
      return message
    }
  }
  function setPanel(panel: Panel, proof: Proof, replace = false) {
    view.panel = replace ? { ...panel } : { ...view.panel, ...panel }
    if (replace) {
      view.panelEvidence = {}
      view.panelIssues = {}
    }
    for (const k of attributes)
      if (panel[k] !== undefined) {
        view.panelEvidence[k] = proof
        delete view.panelIssues[k]
      }
  }
  function dispute(id: string, key: Attribute, message: string) {
    delete view.panel[key]
    delete view.panelEvidence[key]
    view.panelIssues[key] = message
    warn(id, message)
  }
  for (const { row, at } of steps(h)) {
    const proof = valueAt(row, at)
    if (start !== at) openingIds = []
    if (row.time.precision === 'date') {
      uncertainUntil = Math.max(uncertainUntil, nextDay(row.time))
      warn(row.id, '仅知道购买日期，请补充时刻或在之后核对余额和面板。')
      forgetBalance()
      setPanel({}, proof, true)
      continue
    }
    if ('level' in row) {
      if (row.level === '1') {
        start = at
        const pair = paired.get(row.id)
        openingIds = pair ? [row.id, pair] : [row.id]
        if (!pair) forgetBalance()
      } else openingIds = []
      if (at >= uncertainUntil) {
        const measured = start === undefined ? undefined : previousPanel(row, start)
        if (measured || row.observedPanel) {
          setPanel({ ...measured, ...row.observedPanel }, proof)
          if (measured && row.observedPanel)
            for (const key of attributes) {
              const value = row.observedPanel[key]
              if (value === undefined || value === measured[key]) continue
              dispute(
                row.id,
                key,
                fields[key] +
                  '的手填值 ' +
                  value +
                  ' 与计算器实测 ' +
                  measured[key] +
                  ' 不一致，请核对等级记录。',
              )
            }
        }
        if (row.observedBalanceRaw !== undefined) {
          const message = readBalance(row.id, '可用余额', BigInt(row.observedBalanceRaw), proof)
          if (message) {
            forgetBalance()
            view.balanceIssue = { observationId: row.id, message }
          }
        }
      }
      view.panels.set(row.id, view.panel)
      opening()
      continue
    }
    const phases = readings.get(row.id)
    const comparable = at >= uncertainUntil && context.matching.has(row.id)
    let conflict = false
    function observed(value?: ReadingAt) {
      if (!value) return
      if (readBalance(row.id, phaseLabels[value.phase], BigInt(value.powerRaw), proofOf(value)))
        conflict = true
    }
    function change(delta?: bigint) {
      if (delta === undefined) {
        forgetBalance()
        return
      }
      if (view.balance === undefined) return
      view.balance += delta
      if (view.balance < 0n) {
        warn(row.id, '支付后推算余额为 ' + view.balance + '，请核对收支。')
        conflict = true
      }
      view.balanceEvidence.push(proof)
    }
    if (row.type === 'rebirth') {
      start = at
      const boundary = ends.get(row.id)
      openingIds = boundary ? [row.id, boundary.id] : [row.id]
      const level =
        boundary?.confirmedFinalLevel === undefined
          ? row.confirmedFinalLevel
          : boundary.confirmedFinalLevel
      const amount =
        row.actualSettledPowerRaw === undefined ? undefined : BigInt(row.actualSettledPowerRaw)
      observed(phases?.beforeSettlement)
      change(amount)
      observed(phases?.afterSettlement)
      if (level && amount !== undefined && comparable && !conflict)
        view.settlements.push({ id: row.id, level, amount, panel: view.panel, proof })
      view.panels.set(row.id, view.panel)
    } else {
      const cost = row.costPowerRaw === undefined ? undefined : BigInt(row.costPowerRaw)
      change(cost === undefined ? undefined : -cost)
      observed(phases?.afterPurchase)
      const source = row.beforeMeasurement
      const valid = !source || linkedVersion(row, origins.get(source.observationId))
      if (!valid) warn(row.id, '购买前面板与实测版本或顺序不符，未采用这笔报价。')
      if (at >= uncertainUntil) {
        const previous = view.panel
        setPanel(row.after ?? {}, proof, true)
        for (const key of attributes) {
          const saved = previous[key],
            before = valid ? row.before?.[key] : undefined
          if (saved !== undefined && before !== undefined && before !== saved)
            dispute(
              row.id,
              key,
              fields[key] + '上次记录为 ' + saved + '，购买前为 ' + before + '。',
            )
        }
        if (
          valid &&
          comparable &&
          !conflict &&
          !Object.keys(view.panelIssues).length &&
          cost !== undefined &&
          row.before &&
          row.after &&
          isWholePrice(row.before, row.after)
        )
          view.quotes.push({ id: row.id, before: row.before, after: row.after, cost, proof })
      }
    }
    opening()
    if (conflict || at < uncertainUntil) forgetBalance()
  }
  return view
}

// The overview shortcut is only for an unfilled settlement on this round.
// Corrections always use the explicit transaction editor.
export function settlement(data: History, eventId: string, raw: string, asOf: number): Rebirth {
  const current = timeline(data, asOf).current?.points[0]?.event
  if (!current || current.type !== 'rebirth' || current.id !== eventId)
    throw Error('本轮转生已改变，请重新核对。')
  if (current.actualSettledPowerRaw !== undefined)
    throw Error('本轮已记录实际到账，请到交易记录中修正。')
  return { ...current, actualSettledPowerRaw: parsePower(raw, '').toString() }
}

type Draft = Record<string, string>
type Amounts = Partial<Record<Phase, string | null>>

function readAmount(form: Draft, key: 'amount' | Phase) {
  const input = form[key]?.trim()
  if (!input) return
  try {
    return parsePower(input, form[key + 'Unit'] ?? '').toString()
  } catch (e) {
    const title =
      key === 'amount' ? (form.kind === 'upgrade' ? '实际花费' : '实际到账') : phaseLabels[key]
    throw Error(title + '的' + (e instanceof Error ? e.message : '神力数值无效。'), {
      cause: e,
    })
  }
}
function panelValues(form: Draft, side: 'before' | 'after') {
  const result: Panel = {}
  for (const key of attributes) {
    const value = form[side + '.' + key]?.trim()
    if (!value) continue
    const norm = value.replace(/[０-９，]/g, (c) =>
      String.fromCharCode(c.charCodeAt(0) - 0xfee0),
    )
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(norm))
      throw Error((side === 'before' ? '购买前' : '购买后') + fields[key] + '应为非负整数。')
    result[key] = BigInt(norm.replaceAll(',', '')).toString()
  }
  if (Object.keys(result).length) return result
}

export function transactionTime(form: Draft, zone: string) {
  const text = form.time?.trim()
  if (!text) throw Error('请填写交易时刻。')
  if (/^\d{4}-\d\d-\d\d$/.test(text) && form.kind === 'upgrade') return parseDay(text, zone)
  return parseLocal(text + (form.offset ?? ''), zone)
}

export function unpairedStarts(data: History) {
  const pairs = rebirthPairs(data)
  return data.observations
    .filter((o) => o.level === '1' && !pairs.has(o.id))
    .sort((a, b) => b.time.timestamp - a.time.timestamp || compareOrder(b, a))
}

export function transactionInput(
  data: Archive,
  form: Draft,
  editId?: string,
): { fact: Transaction; balances: Amounts; beforeId?: string } {
  const old = editId ? data.events.find((e) => e.id === editId) : undefined
  if (editId && (!old || old.id !== form.id || old.type !== form.kind))
    throw Error('原交易已变更，请重新打开。')
  if (
    !form.id ||
    (!editId &&
      [data.events, data.observations, data.deletions].some((rows) =>
        rows.some((r) => r.id === form.id),
      ))
  )
    throw Error('这笔交易已提交或编号重复，请核对历史。')
  // A backfill must actually be adjacent to that level-one observation, even
  // when a purchase at the same instant already occupies the last position.
  const beforeId = !editId && form.kind === 'rebirth' ? form.startId : undefined
  const marker = beforeId ? unpairedStarts(data).find((o) => o.id === beforeId) : undefined
  if (beforeId && !marker) throw Error('所选的 1 级实测已变更或已有转生，请重新核对。')
  const time =
    marker?.time ?? transactionTime(form, old?.time.timeZone ?? data.settings.timeZone)
  const note = form.note?.trim() || undefined
  const amount = readAmount(form, 'amount')
  const base = old ?? { id: form.id, sequence: 0, source: 'manual' as const }
  const balances: Amounts = {}
  function reading(phase: Phase) {
    const value = readAmount(form, phase)
    if (time.precision === 'date' && value !== undefined)
      throw Error('记录余额前请补充购买时刻。')
    const prior =
      data.balances.find((b) => b.eventId === form.id && b.phase === phase)?.versions.at(-1)
        ?.powerRaw ?? undefined
    if (prior !== value) balances[phase] = value ?? null
  }
  if (form.kind === 'rebirth') {
    if (time.precision === 'date') throw Error('请填写转生时刻。')
    const final = form.final?.trim()
    const confirmedFinalLevel = final
      ? parseLevel(final).toString()
      : old?.type === 'rebirth' && old.confirmedFinalLevel === null
        ? null
        : undefined
    reading('beforeSettlement')
    reading('afterSettlement')
    return {
      beforeId: marker?.id,
      fact: {
        ...base,
        type: 'rebirth',
        time,
        note,
        actualSettledPowerRaw: amount,
        confirmedFinalLevel,
      },
      balances,
    }
  }
  if (form.kind !== 'upgrade') throw Error('请选择转生或购买。')
  const upgradeName = form.name?.trim()
  if (!upgradeName) throw Error('请填写强化名称。')
  const rebirthId = form.rebirthId || undefined
  if (rebirthId) {
    const parent = data.events.find((e) => e.id === rebirthId)
    if (!parent || parent.type !== 'rebirth') throw Error('关联转生不存在，请重新选择。')
    if (time.precision === 'date') throw Error('关联转生前请补充购买时刻。')
    if (parent.time.timestamp > time.timestamp) throw Error('购买时刻不能早于关联转生。')
  }
  const before = panelValues(form, 'before')
  const after = panelValues(form, 'after')
  const beforeMeasurement = form.measurementId
    ? { observationId: form.measurementId, asOf: Number(form.measuredAt) }
    : undefined
  if (
    beforeMeasurement &&
    (!form.measuredAt ||
      !Number.isSafeInteger(beforeMeasurement.asOf) ||
      time.precision === 'date')
  )
    throw Error('请核对购买时刻与实测面板。')
  reading('afterPurchase')
  return {
    fact: {
      ...base,
      type: 'upgrade',
      time,
      note,
      upgradeName,
      before,
      after,
      beforeMeasurement,
      costPowerRaw: amount,
      rebirthId,
    },
    balances,
  }
}

export function latestMeasurement(history: History, time: Instant, edit?: Transaction) {
  const same = edit?.time.precision !== 'date' && edit?.time.timestamp === time.timestamp
  const current = timeline(history, time.timestamp)
  if (current.mixedPlayers) return
  for (let i = current.points.length - 1; i >= 0; i--) {
    const point = current.points[i]
    const row = point.observation
    if (
      !row?.calculator ||
      (same && edit && point.at === time.timestamp && compareOrder(row, edit) >= 0)
    )
      continue
    const start = current.rounds[point.round - 1]?.start
    if (start === undefined) continue
    const panel = previousPanel(row, start)
    if (
      panel &&
      attributes.every(
        (key) =>
          row.observedPanel?.[key] === undefined || row.observedPanel[key] === panel[key],
      )
    )
      return { row, panel }
  }
}
