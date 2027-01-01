import type { Fact, Journal } from '../model'
import { purchaseEvidenceValid } from '../ledger'
import { json } from '../validateFields'
import { compareOrder } from '../timeline'
import { sameTime } from './order'

interface WriteSet {
  before: Journal
  data: Journal
  rows: ReadonlyMap<string, Fact>
  changed: ReadonlySet<string>
  changedBalances: ReadonlySet<string>
  now: number
}

export function checkEvidence(write: WriteSet) {
  const guard = (run: unknown) => {
    if (
      !run ||
      typeof run !== 'object' ||
      !('issued' in run) ||
      typeof run.issued !== 'number' ||
      run.issued <= write.now ||
      !('inputs' in run) ||
      !Array.isArray(run.inputs)
    )
      return
    for (const input of run.inputs) {
      if (Array.isArray(input) && typeof input[0] === 'string' && write.changed.has(input[0]))
        throw Error('时间早于已保存的预测，请校准设备时钟。')
    }
  }
  const protectPlan = (plan: unknown) => {
    if (
      !plan ||
      typeof plan !== 'object' ||
      !('cutoff' in plan) ||
      typeof plan.cutoff !== 'number' ||
      plan.cutoff <= write.now ||
      !('sources' in plan) ||
      !Array.isArray(plan.sources)
    )
      return
    for (const input of plan.sources) {
      if (
        input &&
        typeof input.id === 'string' &&
        (write.changed.has(input.id) || write.changedBalances.has(input.id))
      )
        throw Error('设备时间早于已冻结的日程，请校准时钟后重试。')
    }
  }
  for (const run of write.before.validationRuns) guard(run)
  for (const plan of write.before.planTrials) protectPlan(plan)
  for (const entry of write.before.entries) {
    if (entry.createdAt <= write.now) continue
    if (entry.kind === 'validation') guard(json(entry.payload))
    if (entry.kind === 'plan') protectPlan(json(entry.payload))
  }

  // Restored legacy receipts can predate the same-tick order rule. Protect
  // every still-valid witness, including past versions and deleted purchases.
  const check = (fact: Fact, active = false) => {
    if (!('type' in fact) || fact.type !== 'upgrade' || !fact.beforeMeasurement) return
    const { observationId, asOf } = fact.beforeMeasurement
    const changed = active && write.changed.has(fact.id)
    const touched = write.changed.has(observationId)
    const source = write.rows.get(observationId)
    if (
      active &&
      (changed || touched) &&
      source &&
      sameTime(source, fact) &&
      compareOrder(source, fact) >= 0
    ) {
      const panel = write.before.observations.find((row) => row.id === observationId)
      const purchase = write.before.events.find((row) => row.id === fact.id)
      if (
        !panel ||
        !purchase ||
        !sameTime(panel, purchase) ||
        compareOrder(panel, purchase) < 0
      )
        throw Error('同刻购买须排在所引用的面板之后，请重新选择位置。')
    }
    if (!changed && (!touched || asOf < write.now)) return
    if (purchaseEvidenceValid(write.data, fact)) return
    if (changed || purchaseEvidenceValid(write.before, fact))
      throw Error('购买必须排在对应面板之后，请核对实测版本和同刻顺序。')
  }
  for (const event of write.data.events) {
    if (event.type !== 'upgrade') continue
    check(event, true)
    for (const revision of event.revisions ?? []) check(revision.row)
  }
  for (const deletion of write.data.deletions) {
    if (deletion.kind !== 'event' || !deletion.row) continue
    check(deletion.row)
    for (const revision of deletion.row.revisions ?? []) check(revision.row)
  }
}
