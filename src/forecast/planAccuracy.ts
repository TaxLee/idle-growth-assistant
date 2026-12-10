import type { Followup } from './planFollowup'

// Keep sums exact even when a single settlement is larger than Number.MAX_SAFE_INTEGER.
export function measuredErrors(accepted: Followup[]) {
  const mean = (values: (bigint | undefined)[]) => {
    const known = values.filter((v): v is bigint => v !== undefined)
    return {
      count: known.length,
      absoluteSum: known.reduce((a, v) => a + (v < 0n ? -v : v), 0n),
    }
  }
  const transactions = accepted.flatMap((r) => r.deviations)
  const pairedGrowth = transactions.filter(
    (d) => d.baselineLevelError !== undefined && d.elapsed > 0,
  )
  return {
    growth: mean(
      transactions.filter((d) => d.elapsed > 0).map((d) => d.levelError),
    ),
    commonGrowth: mean(pairedGrowth.map((d) => d.levelError)),
    carried: mean(pairedGrowth.map((d) => d.baselineLevelError)),
    settlement: mean(transactions.map((d) => d.settlementError)),
    cubeAtFinal: mean(
      transactions.map((d) => d.actualSettlement - d.predictedSettlement),
    ),
    spending: mean(transactions.map((d) => d.costError)),
    sameBasket: mean(transactions.map((d) => d.paid - d.basketPrice)),
    panel: mean(accepted.map((f) => f.panelError)),
    unchangedPanel: mean(accepted.map((f) => f.unchangedPanelError)),
    etaMs: mean(
      accepted.map((f) =>
        f.etaErrorMs === undefined ? undefined : BigInt(f.etaErrorMs),
      ),
    ),
  }
}
