import { legacyPlan } from './legacyPlans'
import { legacyRun, type LegacyRun } from './legacyRuns'
import { evidenceIndex, verifyInputs, verifySources } from './legacyReferences'
import type { Archive } from './model'
import {
  decode,
  levelText,
  fields,
  list,
  moment,
  requireField,
  sameDecoded,
  text,
} from './legacyFields'

export type LegacyCheck = {
  id: string
  basis: 'view' | 'observation'
  originAt: number
  originId: string
  originLevel: string
  model: string
  issuedAt: number
  savedAt: number
  targetAt: number
  predictedLevel: string
}

// Manual checks were also saved as independent rows without a history table.
// Their composite key describes the displayed result, not when the user saved it.
export function legacyCheck(value: unknown): LegacyCheck {
  return decode('预测对账', (): LegacyCheck => {
    const row = fields(value)
    const { basis } = row
    requireField(basis === 'view' || basis === 'observation', '目标口径有误')
    const originId = text(row.originId)
    const originAt = moment(row.originAt)
    const originLevel = levelText(row.originLevel)
    const model = text(row.model)
    const predictedLevel = levelText(row.predictedLevel)
    const issuedAt = moment(row.issuedAt)
    const savedAt = moment(row.savedAt)
    const targetAt = moment(row.targetAt)
    const base = basis === 'view' ? Math.floor(issuedAt / 60000) * 60000 : originAt
    requireField(
      originAt <= issuedAt &&
        issuedAt <= savedAt &&
        savedAt < targetAt &&
        targetAt === base + 86_400_000,
      '目标或保存时刻有误',
    )
    const id = JSON.stringify([
      basis,
      targetAt,
      originId,
      originAt,
      originLevel,
      model,
      predictedLevel,
    ])
    requireField(id === row.id, '编号与预测不符')
    const result: LegacyCheck = {
      id,
      basis,
      originId,
      originAt,
      originLevel,
      model,
      predictedLevel,
      issuedAt,
      savedAt,
      targetAt,
    }
    requireField(sameDecoded(value, result), '含无法识别的对账字段')
    return result
  })
}

function table(name: string, values: unknown, read: (row: unknown) => { id: string }) {
  const ids = new Set<string>()
  for (const row of list(values)) {
    const { id } = read(row)
    requireField(!ids.has(id), name + '编号重复')
    ids.add(id)
  }
}

export function validateLegacy(data: Archive): ReadonlySet<string> {
  const origins = new Set<string>()
  table('预测对账', data.forecastChecks, legacyCheck)
  if (!list(data.validationRuns).length && !list(data.planTrials).length) return origins
  const index = evidenceIndex(data)
  table('冻结规划', data.planTrials, (row) => {
    const plan = legacyPlan(row)
    verifySources(plan, index, data)
    return plan
  })
  const runs = new Map<string, LegacyRun>()
  table('预测验证', data.validationRuns, (row) => {
    const run = legacyRun(row)
    runs.set(run.id, run)
    return run
  })
  for (const run of runs.values()) {
    verifyInputs(run, index, runs, data.settings)
    origins.add(run.origin)
  }
  return origins
}

export { legacyRun, remapLegacyRun, type LegacyCurve, type LegacyRun } from './legacyRuns'

export { legacyPlan, type LegacyPlan } from './legacyPlans'

export { legacyCurve } from './legacyCurves'
