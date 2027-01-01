import { attributes, type Entry, type Fact, type Journal, type Panel } from '../model'
import { timedLevel, validateCurve } from './curve'
import { cube } from '../power'
import { DAY, startOfDay } from '../time'
import { compareOrder } from '../timeline'
import { legal, windows } from '../planning/calendar'
import {
  check,
  integer,
  json,
  level,
  list,
  object,
  raw,
  text,
  tick,
  unique,
  zone,
} from '../validateFields'
import { combat, quote, receiptBudget, type Quote } from '../workbook'
import {
  key,
  floor,
  includesPurchase,
  meets,
  tolerance,
  type FrozenPlan,
  type Ticket,
  type Choice,
  type PlanStep,
} from './model'

function readPanel(value: unknown): asserts value is Panel {
  object(value, attributes)
  for (const k of attributes) {
    const n = value[k]
    if (n === undefined) continue
    if (k === 'exp')
      check(
        typeof n === 'string' && /^\d+(?:\.\d{1,2})?$/.test(n),
        '经验加成应精确到百分之一点。',
      )
    else raw(n)
  }
}
function readChoices(
  value: unknown,
  anchor: number,
  deadline: number,
  overhead: number,
): asserts value is Choice[] {
  list(value)
  for (const candidate of value) {
    object(candidate, ['offsets', 'score', 'title', 'hitAt', 'issue'])
    if (candidate.issue !== undefined) text(candidate.issue, '候选状态')
    if (candidate.title !== undefined) text(candidate.title, '候选名称')
    if (candidate.score !== undefined) raw(candidate.score)
    if (candidate.hitAt !== undefined) {
      tick(candidate.hitAt)
      check(candidate.hitAt >= anchor && candidate.hitAt <= deadline, '购齐时间超出范围。')
    }
    list(candidate.offsets)
    let previous = -1
    for (const offset of candidate.offsets) {
      integer(offset, '转生偏移')
      check(
        offset > previous && anchor + offset + overhead <= deadline,
        '转生时刻不在可操作范围内。',
      )
      previous = offset + overhead
    }
  }
}

function readSteps(value: unknown): asserts value is PlanStep[] {
  list(value)
  check(value.length, '请先选择一条有实际操作的日程。')
  for (const step of value) {
    object(step, [
      'kind',
      'at',
      'end',
      'level',
      'payout',
      'spent',
      'balance',
      'panel',
      'basis',
      'evidence',
    ])
    check(step.kind === 'reset' || step.kind === 'purchase', '无法识别这项操作。')
    tick(step.at)
    tick(step.end)
    raw(step.spent)
    raw(step.balance)
    readPanel(step.panel)
    if (step.kind === 'reset') {
      level(step.level)
      raw(step.payout)
    } else
      check(step.level === undefined && step.payout === undefined, '单独购买不能记转生结算。')
    if (step.basis !== undefined) text(step.basis, '增长条件')
    list(step.evidence)
    for (const link of step.evidence) text(link, '预估依据')
  }
}

function readTicket(value: unknown): asserts value is Ticket {
  object(value, [
    'version',
    'slot',
    'cutoff',
    'anchorId',
    'anchor',
    'sequence',
    'level',
    'roundId',
    'environment',
    'playerId',
    'deadline',
    'mode',
    'zone',
    'scope',
    'panel',
    'balance',
    'targets',
    'overhead',
    'window',
    'fallbackRaw',
    'carry',
    'cost',
    'payout',
    'choices',
    'selected',
    'steps',
    'sources',
    'curve',
  ])
  check(value.version === 1, '不支持此日程版本。')
  check(value.slot === '1' || value.slot === '2' || value.slot === '3', '档位不正确。')
  tick(value.cutoff)
  tick(value.anchor)
  tick(value.deadline)
  check(
    value.anchor <= value.cutoff &&
      value.cutoff < value.deadline &&
      value.deadline - value.anchor <= 366 * DAY,
    '截止日期超出规划范围。',
  )
  text(value.anchorId, '起点编号')
  text(value.roundId, '轮次编号')
  integer(value.sequence, '起点顺序')
  text(value.environment, '起点环境')
  level(value.level)
  if (value.playerId !== undefined)
    check(
      typeof value.playerId === 'string' && /^\d+$/.test(value.playerId),
      '玩家 ID 需要数字文本。',
    )
  check(value.mode === 'target' || value.mode === 'deadline', '目标类型无效。')
  check(value.cost === 'workbook' || value.cost === 'receipt', '费用条件无效。')
  check(
    value.payout === 'cube' || value.payout === 'paired' || value.payout === 'unknown',
    '结算条件无效。',
  )
  check(typeof value.carry === 'boolean', '缺少后续增长条件。')
  zone(value.zone)
  raw(value.balance)
  readPanel(value.panel)
  readPanel(value.targets)
  list(value.scope)
  check(
    value.scope.length > 0 &&
      new Set(value.scope).size === value.scope.length &&
      value.scope.every((k) => attributes.some((key) => key === k)),
    '规划范围有误。',
  )
  integer(value.overhead, '操作耗时')
  if (value.window !== undefined) {
    object(value.window, ['start', 'end'])
    for (const n of [value.window.start, value.window.end]) {
      check(typeof n === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(n), '可操作时段无效。')
    }
  }
  if (value.fallbackRaw !== undefined) raw(value.fallbackRaw)
  integer(value.selected, '选定日程')
  readChoices(value.choices, value.anchor, value.deadline, value.overhead)
  check(value.selected < value.choices.length, '选定日程不存在。')
  list(value.sources)
  const ids = new Set<string>()
  for (const source of value.sources) {
    object(source, ['id', 'version', 'knownAt'])
    text(source.id, '来源编号')
    unique(ids, source.id)
    integer(source.version, '来源版本')
    if (source.knownAt !== undefined) {
      tick(source.knownAt)
      check(source.knownAt <= value.cutoff, '来源晚于冻结截点。')
    }
  }
  check(ids.has(value.anchorId) && ids.has(value.roundId), '日程缺少起点依据。')
  if (value.curve !== undefined) validateCurve(value.curve, value.level, ids)
  readSteps(value.steps)
  for (const step of value.steps)
    check(
      step.evidence.every((id) => ids.has(id)),
      '日程缺少预估依据。',
    )
}

function verifySchedule(plan: Ticket, createdAt: number) {
  const choice = plan.choices[plan.selected]
  check(choice.issue === undefined, '选定日程缺少完整结果。')
  const first = plan.steps[0]
  if (plan.curve)
    check(
      first.kind === 'reset' &&
        String(timedLevel(plan.curve, first.at - plan.anchor)) === first.level,
      '首转预测与冻结曲线不符。',
    )
  const spans = windows(plan.anchor, plan.deadline - plan.anchor, plan.zone, plan.window)
  const seen = new Set<string>()
  check(
    plan.overhead % 60_000 === 0 && plan.anchor + plan.overhead <= plan.deadline,
    '操作时间超过期限。',
  )
  for (const c of plan.choices) {
    check(legal(c.offsets, spans, plan.overhead), '候选时刻超出可操作时段。')
    unique(seen, c.offsets.join())
  }
  if (plan.mode === 'deadline') {
    check(
      combat.every((k) => plan.scope.includes(k) && plan.panel[k] !== undefined),
      '期限目标缺少战斗三项原值。',
    )
  } else {
    check(!meets(plan.panel, plan.targets, plan.scope), '起点已达标，无需执行日程。')
  }
  check(
    first.at >= plan.cutoff &&
      plan.cutoff <= createdAt &&
      createdAt < plan.deadline &&
      createdAt <= first.at + tolerance,
    '操作时刻已过，请先补记实测再重算。',
  )
  let previous = plan.anchor
  let previousPanel = plan.panel
  let funds = BigInt(plan.balance)
  let index = 0
  let hitAt: number | undefined
  for (const [i, step] of plan.steps.entries()) {
    const purchase = includesPurchase(previousPanel, step)
    if (purchase && (plan.cost === 'receipt' || step.spent === '0'))
      check(plan.cost === 'receipt' && step.evidence.length > 0, '购买缺少整笔实付报价。')
    check(step.end <= plan.deadline && step.at >= previous, '操作时间无效。')
    if (step.kind === 'reset') {
      check(
        step.at === plan.anchor + choice.offsets[index++] &&
          step.end === step.at + plan.overhead,
        '转生时刻与所选日程不符。',
      )
      check(
        plan.payout !== 'unknown' &&
          BigInt(step.level!) >= (index === 1 ? BigInt(plan.level) : 1n),
        '预计转生等级或结算条件不正确。',
      )
      if (step.at === plan.anchor) check(step.level === plan.level, '立即转生应采用起点等级。')
      if (plan.payout === 'cube')
        check(cube(step.level!) === BigInt(step.payout!), '按立方估算的结算金额不相符。')
      funds += BigInt(step.payout!)
    } else
      check(
        i === 0 && step.end === step.at && purchase && legal([step.at - plan.anchor], spans, 0),
        '请核对期初购买。',
      )
    funds -= BigInt(step.spent)
    check(funds === BigInt(step.balance), '日程收支与剩余余额不符。')
    let price = 0n
    for (const k of attributes) {
      const from = previousPanel[k],
        to = step.panel[k]
      if (from === to) continue
      check(from !== undefined && to !== undefined, '日程缺少前后面板。')
      const charge = quote(k, from, to).cost
      check(!charge || plan.scope.includes(k), '日程升级超出所选范围。')
      price += charge
    }
    if (plan.cost === 'workbook')
      check(price === BigInt(step.spent), '日程费用与面板变化不符。')
    if (
      plan.mode === 'target' &&
      hitAt === undefined &&
      meets(step.panel, plan.targets, plan.scope)
    )
      hitAt = step.end
    previous = step.end
    previousPanel = step.panel
  }
  check(hitAt !== undefined || index === choice.offsets.length, '所选日程缺少转生步骤。')
  if (plan.mode === 'target')
    check(
      choice.hitAt === hitAt && (hitAt === undefined || plan.steps.at(-1)?.end === hitAt),
      '预估购齐时间不符。',
    )
  else
    check(
      choice.hitAt === undefined &&
        choice.score !== undefined &&
        floor(previousPanel)?.toString() === choice.score,
      '期限面板得分不符。',
    )
}

function ticket(entry: Entry): Ticket {
  check(entry.kind === 'plan', '请核对日程记录类型。')
  tick(entry.createdAt)
  text(entry.payload, '日程内容')
  const plan = json(entry.payload)
  readTicket(plan)
  check(entry.id === key(plan.slot, plan.anchor), '日程编号与实测起点不符。')
  verifySchedule(plan, entry.createdAt)
  return plan
}

export function readPlan(entry: Entry): FrozenPlan {
  return { ...ticket(entry), id: entry.id, frozenAt: entry.createdAt }
}

export function validatePlan(entry: Entry): void {
  ticket(entry)
}

// The archive merger alone proves alias identity. Rewrite only references
// in our detached payload, never numeric strings, titles or player ids.
export function remapPlan(entry: Entry, ids: ReadonlyMap<string, string>): Entry {
  if (!ids.size) return entry
  const plan = ticket(entry)
  const renamed = (id: string) => ids.get(id) ?? id
  if (!plan.sources.some(({ id }) => renamed(id) !== id)) return entry
  plan.anchorId = renamed(plan.anchorId)
  plan.roundId = renamed(plan.roundId)
  for (const source of plan.sources) source.id = renamed(source.id)
  for (const step of plan.steps) step.evidence = step.evidence.map(renamed)
  if (plan.curve) plan.curve.ids = plan.curve.ids.map(renamed)
  const environment = json(plan.environment)
  list(environment)
  const changes = environment[3]
  list(changes)
  environment[3] = changes
    .map((id) => {
      text(id, '环境变化编号')
      return renamed(id)
    })
    .sort()
  plan.environment = JSON.stringify(environment)
  const result = { ...entry, payload: JSON.stringify(plan) }
  validatePlan(result)
  return result
}

// A correction at the exact same clock tick can leave multiple versions
// visible. Look up the saved index, even if the current row has since gone.
export function validatePlanSource(entry: Entry, data: Journal): void {
  const plan = readPlan(entry)
  const quotes = new Map<string, Quote>()
  const records = new Map<string, Fact>()
  for (const f of [...data.observations, ...data.events]) records.set(f.id, f)
  for (const d of data.deletions)
    if (d.row && d.deletedAt !== undefined && d.deletedAt >= plan.cutoff)
      records.set(d.id, d.row)
  const balances = new Map(data.balances.map((b) => [b.id, b]))
  for (const source of plan.sources) {
    const fact = records.get(source.id)
    if (!fact) {
      const versions = balances.get(source.id)?.versions
      check(
        source.id !== plan.anchorId &&
          source.id !== plan.roundId &&
          versions &&
          versions[source.version] &&
          versions[source.version].knownAt === source.knownAt &&
          (versions[source.version + 1]?.knownAt ?? Infinity) >= plan.cutoff,
        '日程的余额版本已丢失。',
      )
      continue
    }
    const prior = fact.revisions ?? []
    const row = source.version === prior.length ? fact : prior[source.version]?.row
    check(
      row &&
        (prior[source.version]?.until ?? Infinity) >= plan.cutoff &&
        (row.editedAt ?? row.firstKnownAt) === source.knownAt,
      '日程的实测版本已丢失。',
    )
    check(
      (row.time.precision === 'date' ? startOfDay(row.time) : row.time.timestamp) <=
        plan.cutoff,
      '日程依据晚于签发时刻。',
    )
    if (
      'type' in row &&
      row.type === 'upgrade' &&
      row.time.precision !== 'date' &&
      row.before &&
      row.after &&
      row.costPowerRaw !== undefined
    )
      quotes.set(row.id, {
        id: row.id,
        before: row.before,
        after: row.after,
        cost: BigInt(row.costPowerRaw),
      })
    if (source.id === plan.anchorId) {
      if ('level' in row) {
        const pairedSettlement =
          row.level === '1' &&
          plan.sources.some((s) => {
            const source = records.get(s.id)
            const fact = source?.revisions?.[s.version]?.row ?? source
            return (
              fact &&
              'type' in fact &&
              fact.type === 'rebirth' &&
              fact.time.timestamp === plan.anchor &&
              compareOrder(fact, row) > 0
            )
          })
        check(
          pairedSettlement ||
            row.observedBalanceRaw === undefined ||
            row.observedBalanceRaw === plan.balance,
          '冻结余额与原实测不符。',
        )
        check(
          attributes.every(
            (k) =>
              row.observedPanel?.[k] === undefined || plan.panel[k] === row.observedPanel[k],
          ),
          '冻结面板与原实测不符。',
        )
      }
      check(
        'timestamp' in row.time &&
          row.time.timestamp === plan.anchor &&
          row.sequence === plan.sequence &&
          ('level' in row
            ? row.level === plan.level && (!row.playerId || row.playerId === plan.playerId)
            : row.type === 'rebirth' && plan.level === '1'),
        '冻结起点与原实测不符。',
      )
    }
  }
  if (plan.cost !== 'receipt') return
  for (const [i, step] of plan.steps.entries()) {
    const before = plan.steps[i - 1]?.panel ?? plan.panel
    if (!includesPurchase(before, step)) continue
    const prices = step.evidence.flatMap((id) => quotes.get(id) ?? [])
    check(
      receiptBudget(before, step.panel, prices, plan.scope)?.cost === BigInt(step.spent),
      '日程购买与保存时的实付报价不符。',
    )
  }
}
