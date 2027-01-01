import { estimate, project } from '../forecast'
import type { Panel, Timeline } from '../model'
import { cube, integerCubeRoot, parsePower } from '../power'
import { DAY } from '../time'
import { budget, combat } from '../workbook'
import { calendar } from './calendar'
import { economy, ratio } from './economy'
import { historyCurves } from './history'
import { requireLatest } from './rounds'
import type { Program, Segment, Growth } from './run'
import type { Factors, ScheduleInput } from './types'

function points(raw: string) {
  const [whole, part = ''] = raw.replaceAll(',', '').split('.')
  return BigInt(whole + part.padEnd(2, '0'))
}
export function program(line: Timeline, input: ScheduleInput, factors: Factors = {}): Program {
  const anchor = requireLatest(line)
  const timing = calendar(anchor.at, input)
  const { mode, panel, targets } = input
  const { scope, balance, buy, need, payout } = economy(line, input, mode, factors)
  if (mode !== 'deadline' && mode !== 'target') throw Error('请选择日程目标。')
  if (mode === 'deadline' && combat.some((k) => panel[k] === undefined || !scope.includes(k)))
    throw Error('请补齐战斗三项原值后再比较期末面板。')
  const normalized = budget(panel, targets, scope)
  const goals = scope
    .filter((k) => normalized.costs[k] !== undefined)
    .map((k) => ({ key: k, limit: points(normalized.targets[k]!) }))
  if (mode === 'target' && !goals.length) throw Error('请填写至少一项目标。')
  const reached = (values: Panel) =>
    mode === 'target' &&
    goals.every(({ key, limit }) => values[key] !== undefined && points(values[key]) >= limit)
  const fallback = input.fallbackRaw?.trim() ? parsePower(input.fallbackRaw) : undefined
  const multiplier = ratio(factors.growth)
  const fit = estimate(line)
  const history = historyCurves(line, input.panels, input.opening)
  const reference = input.carry === false ? undefined : (fit.eta ?? fit.fixed)
  const current = new Map<number, Growth>()
  function grow({ ms, panel, level, age, observed }: Segment): Growth {
    const base = cube(level)
    function gain(amount: bigint, basis: string, evidence: string[] = []): Growth {
      return { level: integerCubeRoot(base + multiplier.down(amount)), basis, evidence }
    }
    let covered = 0n
    let used = 0
    let ids: string[] = []
    if (observed) {
      const saved = current.get(ms)
      if (saved) return saved
      const prediction = project(fit, { kind: 'time', timestamp: anchor.at + ms })
      if (prediction.continuous !== undefined) {
        const projection = gain(
          prediction.continuous - base,
          '沿用本轮预计日增量',
          prediction.ids,
        )
        current.set(ms, projection)
        return projection
      }
    } else if (age !== undefined) {
      const stop = Math.min(age + ms, history.support(panel, age).limit)
      const historical = stop > age ? history.at(panel, stop, age) : undefined
      if (historical) {
        covered = age ? historical.raw : historical.raw - 1n
        ids = historical.evidence
        used = stop - age
        if (used === ms) return gain(covered, '同面板历史轮龄', ids)
      }
    }
    // Apply the sensitivity factor only once, to the full unrounded gain.
    const remaining = BigInt(ms - used)
    const basis = used ? '同面板历史轮龄，超出部分' : ''
    if (fallback !== undefined)
      return gain(covered + (fallback * remaining) / BigInt(DAY), basis + '自填日增量', ids)
    if (reference && !observed) {
      const { num, den } = reference.pieces[0]
      return gain(
        covered + (BigInt(num) * remaining) / BigInt(den),
        basis + '沿用本轮预计日增量',
        used ? [...new Set([...ids, ...reference.ids])] : reference.ids,
      )
    }
    return {
      basis: observed ? '请补记本轮等级。' : '缺少同面板的成长记录，可补充假设日增量。',
      evidence: [],
    }
  }
  const start = line.current?.declined ? undefined : line.current?.start
  return {
    ...timing,
    age: start === undefined ? undefined : anchor.at - start,
    level: BigInt(anchor.level),
    mode,
    panel,
    balance,
    canBuyAtZero: input.cost === 'receipt' && input.quotes?.some((quote) => quote.cost === 0n),
    grow,
    reached,
    need,
    buy,
    payout,
  }
}
