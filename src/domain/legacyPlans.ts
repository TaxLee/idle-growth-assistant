import { attributes, type Panel, type Slot } from './model'
import { integerCubeRoot } from './power'
import { DAY } from './time'
import { legal, windows } from './planning/calendar'
import {
  bool,
  decode,
  digits,
  fields,
  integer,
  list,
  levelText,
  moment,
  requireField,
  sameDecoded,
  text,
} from './legacyFields'

export type LegacyPlan = {
  id: string
  slot: Slot
  revision: number
  cutoff: number
  frozenAt: number
  anchor: number
  anchorId: string
  level: string
  age?: number
  panel: Panel
  balance: string
  environment?: string
  context: string
  horizon: number
  overhead: number
  zone: string
  daily?: [string, string]
  cost: 'workbook' | 'receipt'
  payout: 'cube' | 'paired' | 'unknown'
  fallback?: string
  priority: { exp?: string; other?: string }
  goals?: Record<'attack' | 'crit' | 'bonus', string>
  model: '日程留后验证 1'
  terminal: '截止前完成购买／首次购齐'
  candidates: {
    offsets: number[]
    floor: string
    hit?: number
    direct?: boolean
    complete: boolean
  }[]
  selected: number
  initialSpend?: string
  initialAt?: number
  steps: {
    offset: number
    elapsed: number
    start: string
    level: string
    baselineLevel?: string
    settled: string
    spent: string
    balance: string
    before: Panel
    after: Panel
    basis: string
    ids: string[]
  }[]
  sources: { id: string; known: number | null }[]
}

const combat = ['attack', 'bonus', 'crit'] as const
function panel(value: unknown): Panel {
  const row = fields(value)
  const result: Panel = {}
  for (const key of attributes) {
    if (row[key] === undefined && (key === 'exp' || key === 'other')) continue
    if (key === 'exp') {
      const exp = text(row.exp)
      requireField(/^\d+(?:\.\d{1,2})?$/.test(exp), '经验加成精度有误')
      result.exp = exp
    } else result[key] = digits(row[key])
  }
  return result
}

function step(value: unknown): LegacyPlan['steps'][number] {
  const row = fields(value)
  return {
    offset: integer(row.offset),
    elapsed: integer(row.elapsed),
    start: levelText(row.start),
    level: levelText(row.level),
    ...(row.baselineLevel !== undefined && { baselineLevel: levelText(row.baselineLevel) }),
    settled: digits(row.settled),
    spent: digits(row.spent),
    balance: digits(row.balance),
    before: panel(row.before),
    after: panel(row.after),
    basis: text(row.basis),
    ids: list(row.ids).map(text),
  }
}

function candidate(value: unknown): LegacyPlan['candidates'][number] {
  const row = fields(value)
  return {
    offsets: list(row.offsets).map((time) => integer(time)),
    floor: digits(row.floor),
    complete: bool(row.complete),
    ...(row.hit !== undefined && { hit: integer(row.hit) }),
    ...(row.direct !== undefined && { direct: bool(row.direct) }),
  }
}

function preferences(row: Record<string, unknown>) {
  const priority = fields(row.priority)
  const result: Pick<LegacyPlan, 'priority' | 'goals' | 'daily'> = {
    priority: {
      ...(priority.exp !== undefined && { exp: digits(priority.exp) }),
      ...(priority.other !== undefined && { other: digits(priority.other) }),
    },
  }
  if (row.goals !== undefined) {
    const g = fields(row.goals)
    result.goals = { attack: digits(g.attack), bonus: digits(g.bonus), crit: digits(g.crit) }
  }
  if (row.daily !== undefined) {
    const window = list(row.daily)
    requireField(window.length === 2, '每日时段不完整')
    result.daily = [text(window[0]), text(window[1])]
  }
  return result
}

export function legacyPlan(value: unknown): LegacyPlan {
  return decode('冻结规划', () => {
    const row = fields(value)
    const { slot, cost, payout, model, terminal } = row
    requireField(slot === '1' || slot === '2' || slot === '3', '原档位有误')
    requireField(cost === 'workbook' || cost === 'receipt', '费用来源有误')
    requireField(
      payout === 'cube' || payout === 'paired' || payout === 'unknown',
      '结算来源有误',
    )
    requireField(
      model === '日程留后验证 1' && terminal === '截止前完成购买／首次购齐',
      '模型或终点规则不符',
    )
    const plan: LegacyPlan = {
      id: text(row.id),
      slot,
      model,
      terminal,
      cost,
      payout,
      revision: integer(row.revision),
      cutoff: moment(row.cutoff),
      anchorId: text(row.anchorId),
      anchor: moment(row.anchor),
      level: levelText(row.level),
      ...(row.age !== undefined && { age: integer(row.age) }),
      ...(row.environment !== undefined && { environment: text(row.environment) }),
      ...(row.fallback !== undefined && { fallback: digits(row.fallback) }),
      ...(row.initialAt !== undefined && { initialAt: moment(row.initialAt) }),
      ...(row.initialSpend !== undefined && { initialSpend: digits(row.initialSpend) }),
      panel: panel(row.panel),
      balance: digits(row.balance),
      context: text(row.context),
      zone: text(row.zone),
      horizon: integer(row.horizon, 1),
      overhead: integer(row.overhead),
      frozenAt: moment(row.frozenAt),
      ...preferences(row),
      candidates: list(row.candidates).map(candidate),
      selected: integer(row.selected),
      steps: list(row.steps).map(step),
      sources: list(row.sources).map((s) => {
        const source = fields(s)
        return {
          id: text(source.id),
          known: source.known === null ? null : moment(source.known),
        }
      }),
    }
    requireField(sameDecoded(value, plan), '含无法识别的日程字段')
    validatePlan(plan)
    return plan
  })
}

function units(value: string) {
  const [whole, fraction = ''] = value.split('.')
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'))
}

function comparePanel(before: Panel, after: Panel, exact: boolean) {
  for (const key of attributes) {
    const a = before[key],
      b = after[key]
    if (a === undefined || b === undefined) requireField(a === b, '面板缺项')
    else requireField(exact ? units(a) === units(b) : units(a) <= units(b), '面板衔接有误')
  }
}

function reached(plan: LegacyPlan, panel: Panel) {
  const { goals, priority } = plan
  if (!goals) return false
  // Old priority targets stored XP in hundredths and health in whole points.
  if (
    priority.exp !== undefined &&
    (panel.exp === undefined || units(panel.exp) < BigInt(priority.exp))
  )
    return false
  if (
    priority.other !== undefined &&
    (panel.other === undefined || BigInt(panel.other) < BigInt(priority.other))
  )
    return false
  return combat.every((k) => BigInt(panel[k]!) >= BigInt(goals[k]))
}

function verifyGrowth(step: LegacyPlan['steps'][number], fallback?: string) {
  const start = BigInt(step.start)
  const level = BigInt(step.level)
  requireField(level >= start, '转生前等级低于该步起点')
  // The pre-purchase curve was not serialized. When the next step records
  // an explicit daily gain, its start, duration and end are jointly testable.
  const fixed = /^(?:自填恒定增量情景|沿用本轮预计日增量) · (\d+) 原始神力／天$/.exec(
    step.basis,
  )
  if (!fixed) return
  requireField(fallback === fixed[1], '步骤增量与日程情景不符')
  const gain = (BigInt(fallback) * BigInt(step.elapsed)) / BigInt(DAY)
  requireField(integerCubeRoot(start ** 3n + gain) === level, '步骤等级与情景增量不符')
}

function validatePlan(plan: LegacyPlan) {
  const {
    id,
    slot,
    anchor,
    cutoff,
    frozenAt,
    horizon,
    overhead,
    zone,
    daily,
    candidates,
    selected,
    steps,
    initialSpend,
    initialAt,
    goals,
  } = plan
  requireField(
    id === '规划-' + slot + '-' + anchor && anchor <= cutoff && cutoff <= frozenAt,
    '起点或冻结时刻有误',
  )
  requireField(
    horizon <= 366 * DAY && overhead <= horizon && overhead % 60000 === 0,
    '期限或操作时长有误',
  )
  const spans = windows(anchor, horizon, zone, daily && { start: daily[0], end: daily[1] })
  for (const c of candidates) {
    requireField(legal(c.offsets, spans, overhead), '候选时刻超出可操作时段或无成长间隔')
    if (c.hit !== undefined) requireField(goals && c.hit <= horizon, '购齐时刻有误')
  }
  const choice = candidates[selected]
  requireField(
    choice?.complete && steps.length > 0 && steps.length <= choice.offsets.length,
    '缺少完整的选定日程',
  )
  const inputs = new Set(plan.sources.map((source) => source.id))
  requireField(
    inputs.size === plan.sources.length && inputs.has(plan.anchorId),
    '来源重复或缺少起点',
  )
  requireField(
    (initialSpend === undefined) === (initialAt === undefined),
    '期初支出缺少时刻或金额',
  )
  if (initialAt !== undefined)
    requireField(
      initialAt < anchor + steps[0].offset && initialAt - anchor === spans[0]?.start,
      '期初购买时刻有误',
    )
  let funds = BigInt(plan.balance) - BigInt(initialSpend ?? 0)
  requireField(funds >= 0n, '期初支出超过余额')
  let panel = plan.panel
  // An opening purchase may wait for the first playable window. v14 stores
  // the level reached at that purchase as the first step's starting level.
  let elapsed = (initialAt ?? anchor) - anchor
  let start = elapsed > 0 ? steps[0].start : plan.level
  requireField(BigInt(start) >= BigInt(plan.level), '期初购买等级低于实测起点')
  let hit: number | undefined
  for (const [i, s] of steps.entries()) {
    requireField(
      s.offset === choice.offsets[i] && s.start === start && s.elapsed === s.offset - elapsed,
      '推演步骤与日程不符',
    )
    requireField(
      s.ids.every((id) => inputs.has(id)),
      '步骤缺少来源',
    )
    verifyGrowth(s, plan.fallback)
    if (plan.payout === 'cube')
      requireField(BigInt(s.level) ** 3n === BigInt(s.settled), '预计立方结算有误')
    comparePanel(panel, s.before, i > 0 || !initialSpend)
    comparePanel(s.before, s.after, false)
    panel = s.after
    funds += BigInt(s.settled) - BigInt(s.spent)
    requireField(funds === BigInt(s.balance), '收支与余额不符')
    elapsed = s.offset + overhead
    start = '1'
    if (reached(plan, panel)) hit ??= elapsed
  }
  const score = combat.map((k) => BigInt(panel[k]!)).reduce((a, b) => (a < b ? a : b))
  requireField(score === BigInt(choice.floor) && choice.hit === hit, '终点与候选得分不符')
  // A target search may retain unused later offsets after the first purchase.
  requireField(
    hit !== undefined || steps.length === choice.offsets.length,
    '所选日程缺少推演步骤',
  )
}
