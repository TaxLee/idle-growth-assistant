import {
  models,
  type Horizon,
  type OriginResult,
  type Paired,
  type Scored,
  type Statistics,
  type Summary,
  type ValidationFilter,
  type ValidationReport,
} from './types'

export function median(values: number[]) {
  if (!values.length) return null
  const order = values.slice().sort((a, b) => a - b)
  const i = Math.floor(order.length / 2)
  return order.length % 2 ? order[i] : (order[i - 1] + order[i]) / 2
}
function mean(values: number[]) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null
}
function append<K>(groups: Map<K, number[]>, key: K, value: number) {
  const list = groups.get(key)
  if (list) list.push(value)
  else groups.set(key, [value])
}

/** Coverage always uses every selected origin and target, even when the
 * error calculation is restricted to forecasts shared by all five models. */
function aggregate(rows: Scored[], common = false): Statistics[] {
  return models.map((model, i) => {
    const total = rows.length
    const origins = new Set<number>(),
      intervals = new Set<string>()
    const byOrigin = new Map<string, number[]>(),
      byRound = new Map<number, number[]>()
    const reasons: Record<string, number> = {}
    const errors: number[] = [],
      outside: number[] = []
    let outputs = 0,
      missingWithFollowup = 0,
      early = 0,
      late = 0,
      inBracket = 0,
      maximum = 0
    for (const row of rows) {
      const s = row.scores[i]
      reasons[s.status] = (reasons[s.status] ?? 0) + 1
      if (s.eta !== null) outputs++
      else if (row.usable) missingWithFollowup++
      if (!row.bracket || s.errorMs === null || s.outsideMs === null) continue
      if (common && row.scores.some((x) => x.errorMs === null)) continue
      const error = Math.abs(s.errorMs)
      if (s.errorMs < 0) early++
      if (s.errorMs > 0) late++
      if (s.outsideMs === 0) inBracket++
      maximum = Math.max(maximum, error)
      errors.push(error)
      outside.push(s.outsideMs)
      origins.add(row.origin)
      const bracket = [row.round, row.bracket.left, row.bracket.right].join('/')
      intervals.add(bracket)
      append(byOrigin, bracket + '/' + row.origin, error)
    }
    const grouped: number[] = []
    for (const [key, samples] of byOrigin) {
      const avg = mean(samples)!
      grouped.push(avg)
      append(byRound, Number(key.split('/')[0]), avg)
    }
    const count = errors.length
    return {
      model,
      total,
      outputs,
      count,
      outputRate: total ? outputs / total : null,
      scoreRate: total ? count / total : null,
      missingWithFollowup,
      origins: origins.size,
      intervals: intervals.size,
      rounds: byRound.size,
      maeMs: mean(errors),
      medianMs: median(errors),
      maxMs: count ? maximum : null,
      intervalMaeMs: mean(grouped),
      roundMaeMs: mean([...byRound.values()].map((samples) => mean(samples)!)),
      early,
      late,
      inBracket,
      inBracketRate: count ? inBracket / count : null,
      outsideMs: mean(outside),
      reasons,
    }
  })
}

function paired(rows: Scored[]): Paired[] {
  return models.map((model, i) => {
    const own: number[] = [],
      m1: number[] = []
    let better = 0,
      worse = 0,
      tied = 0
    for (const row of rows) {
      const a = row.scores[i].errorMs,
        b = row.scores[1].errorMs
      if (a === null || b === null) continue
      const d = Math.abs(a) - Math.abs(b)
      if (d < 0) better++
      else if (d > 0) worse++
      else tied++
      own.push(Math.abs(a))
      m1.push(Math.abs(b))
    }
    return {
      model,
      count: own.length,
      maeMs: mean(own),
      m1MaeMs: mean(m1),
      better,
      worse,
      tied,
    }
  })
}

function levels(origins: OriginResult[], hours: Horizon) {
  const rows = origins.flatMap((o) => o.levels.filter((l) => l.hours === hours))
  return {
    hours,
    models: models.map((model, i) => {
      const errors: number[] = [],
        powers: number[] = []
      for (const row of rows) {
        const { estimated, error } = row.scores[i]
        if (estimated === null || error === null || row.actual === null) continue
        const power =
          Math.abs(Number(BigInt(estimated) ** 3n - BigInt(row.actual) ** 3n)) / 1e18
        if (!Number.isFinite(power) || !Number.isFinite(Number(error))) continue
        powers.push(power)
        errors.push(Math.abs(Number(error)))
      }
      return { model, count: errors.length, mae: mean(errors), powerMaeAa: mean(powers) }
    }),
  }
}

export function summarize(origins: OriginResult[]): Summary {
  const rows = origins.flatMap((o) => o.targets)
  const rounds = new Map<number, Scored[]>()
  for (const row of rows) {
    const list = rounds.get(row.round)
    if (list) list.push(row)
    else rounds.set(row.round, [row])
  }
  return {
    all: aggregate(rows),
    common: aggregate(rows, true),
    paired: paired(rows),
    player: aggregate(rows.filter((r) => r.player)),
    milestones: [1, 2, 3].map((rank) => ({
      rank,
      all: aggregate(rows.filter((r) => r.rank === rank)),
    })),
    byRound: [...rounds].map(([round, list]) => ({ round, all: aggregate(list) })),
    levels: (['下一条', 6, 12, 24] as const).map((h) => levels(origins, h)),
  }
}

export function filterReport(
  report: ValidationReport,
  { round, target }: ValidationFilter = {},
): ValidationReport {
  const origins = report.origins.flatMap((o) => {
    if (round !== undefined && o.round !== round) return []
    const targets = o.targets.filter((t) => {
      if (target === undefined || target === 'all') return true
      if (target === 'player') return t.player
      if (target === 'milestone') return t.rank > 0
      return t.rank === target
    })
    if (!targets.length) return []
    return [
      {
        ...o,
        targets,
        ...(!targets.some((t) => t.player) && o.goal.level && o.goalStatus === '已记录'
          ? { goal: { source: '未设置' as const }, goalStatus: '未设置' }
          : {}),
      },
    ]
  })
  return { ...report, origins, summary: summarize(origins) }
}

const utc = (ms: number | null | undefined) => (ms == null ? '' : new Date(ms).toISOString())
function cell(value: string | number | null | undefined) {
  const text = String(value ?? '')
  const safe = /^[=+@\t\r]|^-(?!\d+$)/.test(text) ? "'" + text : text
  return /[\n\r,"]/.test(safe) ? '"' + safe.replaceAll('"', '""') + '"' : safe
}
export function validationFile(report: ValidationReport, format: 'json' | 'csv'): string {
  if (format === 'json') return JSON.stringify(report, null, 2)
  const lines = [
    '模型版本,范围,轮次,起点编号,实测时间 UTC,生成时间 UTC,起点等级,目标等级,玩家目标,目标来源,里程碑,模型,预计到达 UTC,区间左端 UTC,左端等级,区间右端 UTC,右端等级,估计达标 UTC,有符号误差毫秒,区间外毫秒,评分依据,状态,M3 中 M1 权重,M4 中 M2 权重,学习区间数,首段倍率,训练轮次,缺异能轮次,校准说明,M1 策略,下一条误差等级,6 小时误差等级,12 小时误差等级,24 小时误差等级',
  ]
  for (const o of report.origins)
    for (const t of o.targets) {
      const b = t.bracket,
        c = o.calibration
      for (const [i, s] of t.scores.entries()) {
        lines.push(
          [
            report.version,
            report.mode,
            o.round,
            o.origin,
            utc(o.at),
            utc(o.issued),
            o.level,
            t.level,
            t.player ? '是' : '否',
            t.player ? o.goal.source : '整百万级',
            t.rank || '',
            s.model,
            utc(s.eta),
            utc(b?.left),
            b?.leftLevel,
            utc(b?.right),
            b?.rightLevel,
            utc(b?.actual),
            s.errorMs,
            s.outsideMs,
            t.basis,
            s.status,
            o.weights.M3,
            o.weights.M4,
            o.learning.length,
            c.factor,
            c.count,
            c.missing,
            c.reason,
            o.policy,
            ...o.levels.map((l) => l.scores[i].error),
          ]
            .map(cell)
            .join(','),
        )
      }
    }
  return '\uFEFF' + lines.join('\r\n') + '\r\n'
}
