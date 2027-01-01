import type { Prediction } from './forecast'
import { legacyCheck } from './legacy'
import type { Entry, Fact, GrowthEvent, History, Journal, Point, Timeline } from './model'
import { integerCubeRoot } from './power'
import { DAY, nextDay, startOfDay } from './time'
import {
  compareOrder,
  differentPanel,
  historyAt,
  sameEvidenceSegment,
  timeline,
} from './timeline'
import {
  check as requireField,
  integer,
  json,
  level,
  object,
  text,
  tick,
} from './validateFields'

type Scope = 'overview' | 'forecast'
type Frozen = {
  scope: Scope
  issuedAt: number
  targetAt: number
  originId: string
  originAt: number
  originLevel: string
  originSequence?: number
  playerId?: string
  model: string
  level: string
}
type Saved = Frozen & { id: string; createdAt: number }
type Evidence = Pick<Point, 'id' | 'at' | 'level'>
export type CheckResult = Saved & {
  status: string
  scenario?: Prediction['settings'] & { rate: string }
  source?: '实测' | '转生起点' | '插值'
  actual?: string
  difference?: string
  points: Evidence[]
  notes: string[]
}

function target(scope: Scope, issuedAt: number, originAt: number) {
  return DAY + (scope === 'overview' ? Math.floor(issuedAt / 60_000) * 60_000 : originAt)
}

export function checkTarget(line: Timeline, scope: Scope): number {
  if (!line.latest) throw new Error('请先记录等级，再查看次日预测。')
  return target(scope, line.asOf, line.latest.at)
}

// The same displayed forecast may be saved again after a retry or re-render.
// Issue and click times are evidence of the first save, not part of the key.
function key(row: Frozen) {
  return (
    'check:' +
    JSON.stringify([
      row.scope,
      row.targetAt,
      row.originId,
      row.originAt,
      row.originLevel,
      row.originSequence,
      row.playerId,
      row.model,
      row.level,
    ])
  )
}

function read(entry: Entry): Saved {
  try {
    requireField(entry.kind === 'check', '记录类型不符。')
    tick(entry.createdAt)
    text(entry.payload, '对账内容')
    const row = json(entry.payload)
    object(row, [
      'scope',
      'originId',
      'originAt',
      'originLevel',
      'originSequence',
      'issuedAt',
      'targetAt',
      'level',
      'model',
      'playerId',
    ])
    const {
      scope,
      originId,
      originAt,
      originLevel,
      originSequence,
      issuedAt,
      targetAt,
      model,
      playerId,
    } = row
    requireField(scope === 'overview' || scope === 'forecast', '预测入口无效。')
    text(originId, '起点编号')
    integer(originAt, '起点时刻', -8.64e15)
    integer(originSequence, '起点顺序')
    level(originLevel)
    level(row.level)
    text(model, '预测模型')
    if (playerId !== undefined)
      requireField(typeof playerId === 'string' && /^\d+$/.test(playerId), '玩家 ID 无效。')
    tick(issuedAt)
    tick(targetAt)
    requireField(
      originAt <= issuedAt && issuedAt <= entry.createdAt && entry.createdAt < targetAt,
      '预测已过期或保存时间不符。',
    )
    requireField(
      targetAt === target(scope, issuedAt, originAt),
      '请核对 24 小时预测的目标时刻。',
    )
    const saved = {
      id: entry.id,
      createdAt: entry.createdAt,
      scope,
      originId,
      originAt,
      originLevel,
      originSequence,
      issuedAt,
      targetAt,
      model,
      level: row.level,
      playerId,
    } satisfies Saved
    requireField(entry.id === key(saved), '编号与预测不符。')
    return saved
  } catch (error) {
    throw new Error(
      '预测对账无效。' + (error instanceof Error ? error.message : '请核对记录。'),
      { cause: error },
    )
  }
}

export function validateCheck(entry: Entry): void {
  read(entry)
}

/** Translate a proven cross-device origin without issuing a new check. */
export function remapCheck(entry: Entry, ids: ReadonlyMap<string, string>): Entry {
  if (entry.kind !== 'check' || !ids.size) return entry
  const saved = read(entry)
  const originId = ids.get(saved.originId)
  if (!originId || originId === saved.originId) return entry
  const payload = json(entry.payload)
  object(payload)
  payload.originId = originId
  return { ...entry, id: key({ ...saved, originId }), payload: JSON.stringify(payload) }
}

function visiblePlayer(line: Timeline) {
  return line.points.find((p) => p.observation?.playerId)?.observation?.playerId
}

const manualModel = 'manual_scenario_v1'

// v15 readers require the existing fields and derive the key from the model
// string. Qualify only new manual scenarios. Preserve the original string
// through key verification, archive replay and alias translation.
function scenarioModel(
  model: string,
  fixed?: Prediction['fixed'],
  settings?: Prediction['settings'],
) {
  const piece = fixed?.pieces[0]
  if (model !== manualModel || !piece || !settings) return model
  // flatCurve represents decimal AA/day as (digits × 10^18)/(10^places × DAY).
  // Avoid the rounded floating-point display rate when identifying a receipt.
  const places = piece.den.length - String(DAY).length
  const digits = piece.num.slice(0, -18).padStart(places + 1, '0')
  const rate = places
    ? (digits.slice(0, -places) + '.' + digits.slice(-places))
        .replace(/0+$/, '')
        .replace(/\.$/, '')
    : digits
  const {
    windowHours,
    minSpanHours,
    minPairMinutes,
    staleHours,
    highRiskHours,
    highRiskLevelFactor,
  } = settings
  return [
    model,
    rate,
    windowHours,
    minSpanHours,
    minPairMinutes,
    staleHours,
    highRiskHours,
    highRiskLevelFactor,
  ].join(':')
}

function manualScenario(model: string): CheckResult['scenario'] {
  if (!model.startsWith(manualModel + ':')) return
  const [, rate, ...parts] = model.split(':')
  if (!/^\d+(?:\.\d+)?$/.test(rate) || parts.length !== 6) return
  const values = parts.map(Number)
  if (!values.every(Number.isFinite)) return
  const [
    windowHours,
    minSpanHours,
    minPairMinutes,
    staleHours,
    highRiskHours,
    highRiskLevelFactor,
  ] = values
  return {
    rate,
    windowHours,
    minSpanHours,
    minPairMinutes,
    staleHours,
    highRiskHours,
    highRiskLevelFactor,
  }
}

/** Save exactly the displayed result. Do not run a fresh model on click. */
export function check(
  line: Timeline,
  result: Partial<
    Pick<
      Prediction,
      'at' | 'level' | 'model' | 'asOf' | 'originAt' | 'originLevel' | 'fixed' | 'settings'
    >
  >,
  scope: Scope,
  savedAt = line.asOf,
): Entry {
  const origin = line.latest
  if (line.mixedPlayers) throw new Error('玩家 ID 不一致，无法保存预测对账。')
  if (!origin || !result.model || !result.level || result.at === undefined)
    throw new Error('缺少有效预测，无法保存对账。')
  if (
    (result.asOf !== undefined && result.asOf !== line.asOf) ||
    (result.originAt !== undefined && result.originAt !== origin.at) ||
    (result.originLevel !== undefined && result.originLevel !== origin.level)
  )
    throw new Error('预测起点或查看时刻已变，请重新核对后保存。')
  const frozen: Frozen = {
    scope,
    originId: origin.id,
    originAt: origin.at,
    originLevel: origin.level,
    originSequence: origin.sequence,
    issuedAt: line.asOf,
    targetAt: result.at,
    level: result.level,
    model: scenarioModel(result.model, result.fixed, result.settings),
    playerId: visiblePlayer(line),
  }
  const entry: Entry = {
    id: key(frozen),
    kind: 'check',
    createdAt: savedAt,
    payload: JSON.stringify(frozen),
  }
  validateCheck(entry)
  return entry
}

// Last same-time reading wins. For interpolation, the first later point is
// adjacent to it even if a second reading follows in the same second.
function upperBound(points: Point[], at: number) {
  let low = 0
  let high = points.length
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    if (points[middle].at <= at) low = middle + 1
    else high = middle
  }
  return low
}

const changes: Record<GrowthEvent['type'], string> = {
  realm_change: '秘境变化',
  talent_change: '异能变化',
  version_change: '版本变化',
  upgrade: '中途强化',
  rebirth: '中途转生',
}

function conditions(saved: Saved, line: Timeline, events: GrowthEvent[], end: number) {
  const { points, asOf } = line
  const through = Math.min(asOf, saved.targetAt)
  const notes = new Set<string>()
  const first = upperBound(points, saved.originAt - 1)
  const last = points[end - 1]
  let origin: Point | undefined
  for (let i = first; i < end && points[i].at === saved.originAt; i++) {
    if (points[i].id === saved.originId || points[i].event?.id === saved.originId) {
      origin = points[i]
      break
    }
  }
  if (!origin) notes.add('原时刻找不到预测起点，请核对时间是否更改或记录是否已删除')
  else if (origin.level !== saved.originLevel) notes.add('预测起点等级已更正')
  const order = origin ?? {
    id: saved.originId,
    sequence: saved.originSequence ?? Number.MAX_SAFE_INTEGER,
  }
  const followsOrigin = (at: number, item: { id: string; sequence: number }) =>
    at > saved.originAt || (at === saved.originAt && compareOrder(item, order) > 0)
  for (const event of events) {
    // Paired rebirth events and observed level 1 share a point. Count it once.
    if (event.type === 'rebirth') continue
    const { time } = event
    if (time.precision === 'date') {
      if (startOfDay(time) <= through && nextDay(time) > saved.originAt)
        notes.add(changes[event.type] + '（具体时间待核实）')
    } else if (
      time.timestamp <= asOf &&
      followsOrigin(time.timestamp, event) &&
      (time.timestamp < saved.targetAt ||
        (time.timestamp === saved.targetAt &&
          (last?.at !== saved.targetAt || compareOrder(event, last) <= 0)))
    ) {
      notes.add(changes[event.type])
    }
  }
  for (let i = first; i < end; i++) {
    const point = points[i]
    if (!followsOrigin(point.at, point)) continue
    if (point.level === '1') notes.add(changes.rebirth)
    const previous = points[i - 1]
    if (previous && previous.at >= saved.originAt && differentPanel(previous, point))
      notes.add('属性面板变化')
    if (
      point.observation?.observedRealm &&
      previous?.realm &&
      point.realm &&
      previous.realm !== point.realm
    )
      notes.add(changes.realm_change)
  }
  return [...notes]
}

function evidence({ id, at, level }: Point): Evidence {
  return { id, at, level }
}

// Neither v14 nor v15 stores the full set of input IDs. A version visible at
// issue is a possible input. For both equal IDs and aliases, a merge can keep
// the local, later firstKnownAt even if the signing device saw this version.
// At a clock tie conservatively consider both sides of the correction.
function possibleInput(row: Fact | undefined, issuedAt: number, merged: ReadonlySet<string>) {
  if (!row) return false
  const visible = (version: Fact) =>
    (version.editedAt === undefined || version.editedAt <= issuedAt) &&
    (version.time.precision === 'date' ? startOfDay(version.time) : version.time.timestamp) <=
      issuedAt
  if (row.revisions?.some((v) => v.until >= issuedAt && visible(v.row))) return true
  if (!merged.has(row.id) && row.firstKnownAt !== undefined && row.firstKnownAt > issuedAt)
    return false
  // Some early archives lack a pre-edit version. Do not infer its timestamp.
  const earliest = row.revisions?.[0]?.row ?? row
  return visible(row) || (earliest.editedAt !== undefined && earliest.editedAt >= issuedAt)
}

function independent(point: Point, saved: Saved, merged: ReadonlySet<string>) {
  // The unchanged signed origin is permitted only as the interpolation start.
  if (point.id === saved.originId || point.event?.id === saved.originId)
    return point.at === saved.originAt && point.level === saved.originLevel
  return (
    !possibleInput(point.observation, saved.issuedAt, merged) &&
    !possibleInput(point.event, saved.issuedAt, merged)
  )
}

function compare(
  saved: Saved,
  line: Timeline,
  events: GrowthEvent[],
  blocked: boolean,
  merged: ReadonlySet<string>,
): CheckResult {
  const result: CheckResult = { ...saved, status: '等待目标时刻', points: [], notes: [] }
  const scenario = manualScenario(saved.model)
  if (scenario) {
    result.scenario = scenario
    result.model = manualModel
  }
  if (blocked) return { ...result, status: '玩家 ID 不一致，无法对账' }
  const { points } = line
  let end = upperBound(points, saved.targetAt)
  const awaiting = line.asOf < saved.targetAt
  // At a tie keep the last independent exact reading. Never silently bridge
  // across a suspect observation to interpolate from more distant neighbours.
  if (!awaiting) {
    while (
      points[end - 1]?.at === saved.targetAt &&
      !independent(points[end - 1], saved, merged)
    )
      end--
  }
  result.notes = conditions(saved, line, events, end)
  if (awaiting) return result
  const left = points[end - 1]
  const right = points[end]
  if (
    (left && !independent(left, saved, merged)) ||
    (left?.at !== saved.targetAt && right && !independent(right, saved, merged))
  ) {
    result.notes.push('记录可能已用于原预测，无法确认是独立实测')
    return { ...result, status: '需补录历史实测' }
  }
  if (left?.at === saved.targetAt) {
    result.actual = left.level
    result.source = left.synthetic ? '转生起点' : '实测'
    result.points = [evidence(left)]
  } else {
    if (!left) return { ...result, status: '需补录历史实测' }
    if (!right)
      return {
        ...result,
        status: line.asOf - left.at > DAY ? '需补录历史实测' : '等待后续实测',
      }
    const span = right.at - left.at
    if (
      span > DAY ||
      !sameEvidenceSegment(left, right) ||
      differentPanel(left, right) ||
      right.power < left.power
    ) {
      return { ...result, status: '无法插值，需补录历史实测' }
    }
    const elapsed = BigInt(saved.targetAt - left.at)
    const power = left.power + ((right.power - left.power) * elapsed) / BigInt(span)
    result.actual = String(integerCubeRoot(power))
    result.source = '插值'
    result.points = [evidence(left), evidence(right)]
  }
  result.status = result.source
  result.difference = String(BigInt(result.actual) - BigInt(saved.level))
  return result
}

// The current timeline already covers every unchanged, visible observation.
// Only an earlier revision or deletion can add a different ID at signing.
// Project those candidates once before replaying many legacy checks.
function identityHistory(data: History, currentPlayer?: string): History {
  const other = (row: Fact) =>
    'level' in row && row.playerId !== undefined && row.playerId !== currentPlayer
  const previous = (row: Fact) => row.revisions?.some((version) => other(version.row))
  return {
    settings: data.settings,
    events: [],
    observations: data.observations.filter(previous),
    deletions: data.deletions.filter(({ row }) => row && (other(row) || previous(row))),
  }
}

export function checks(data: Journal, asOf: number): CheckResult[] {
  const native = data.entries.filter(
    (entry) => entry.kind === 'check' && entry.createdAt <= asOf,
  )
  const legacy = data.forecastChecks.map(legacyCheck).filter((row) => row.savedAt <= asOf)
  if (!native.length && !legacy.length) return []
  const visible = historyAt(data, asOf)
  const line = timeline(visible, asOf)
  const currentPlayer = visiblePlayer(line)
  const aliases = new Map(data.aliases.map(({ id, recordId }) => [id, recordId]))
  const merged = new Set(aliases.values())
  const results = native.map((entry) => {
    const saved = read(entry)
    saved.originId = aliases.get(saved.originId) ?? saved.originId
    const mismatch =
      saved.playerId !== undefined &&
      currentPlayer !== undefined &&
      saved.playerId !== currentPlayer
    return compare(saved, line, visible.events, line.mixedPlayers || mismatch, merged)
  })
  const identities = legacy.length ? identityHistory(visible, currentPlayer) : undefined
  for (const old of legacy) {
    const saved: Saved = {
      id: old.id,
      createdAt: old.savedAt,
      scope: old.basis === 'view' ? 'overview' : 'forecast',
      originId: aliases.get(old.originId) ?? old.originId,
      originAt: old.originAt,
      originLevel: old.originLevel,
      issuedAt: old.issuedAt,
      targetAt: old.targetAt,
      level: old.predictedLevel,
      model: old.model,
    }
    // Legacy receipts carry no player field. Edits and deletion mirrors preserve
    // the IDs that were known at issue, excluding late imports and future rows.
    const signed = identities ? historyAt(identities, old.issuedAt).observations : []
    const players = new Set<string>()
    if (currentPlayer) players.add(currentPlayer)
    for (const row of signed) {
      if (row.playerId && row.time.timestamp <= old.issuedAt) players.add(row.playerId)
    }
    results.push(
      compare(saved, line, visible.events, line.mixedPlayers || players.size > 1, merged),
    )
  }
  return results.sort((a, b) => b.createdAt - a.createdAt)
}
