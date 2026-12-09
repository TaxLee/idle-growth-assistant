import workbookUrl from '../../fixtures/regression/workbook-m3.xlsx?url&inline'
import { expect, it } from 'vitest'
import references from '../../fixtures/workbook_excel_cases.json'
import {
  calculateWorkbookScenario,
  experienceExponents,
  type WorkbookScenario,
} from './workbookScenario'
import {
  formatGamePower,
  formatWorkbookDailyRate,
} from '../format/scenarioPower'

it('原生 Excel 回算结果对应版本固定的原始工作簿', async () => {
  const document = await (await fetch(workbookUrl)).arrayBuffer()
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', document))
  const sha = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  expect(sha).toBe(references.sourceSha256)
})

it.each(references.cases)('Excel 参数对照 · $label', ({ input, excel }) => {
  expect(input.experienceUnit in experienceExponents).toBe(true)
  const result = calculateWorkbookScenario(input as WorkbookScenario)
  // A2:A7 are workbook units of 1000 raw power. Excel stores binary64 numbers.
  const costs = excel['A2:A7'].map((value) => Number(value) * 1000)
  for (const [i, value] of [...result.costs, result.totalRaw].entries())
    expect(Math.abs(Number(value) - costs[i])).toBeLessThanOrEqual(
      Math.max(1, Math.abs(costs[i])) * 3e-14,
    )
  for (const [actual, reference] of [
    [result.targetContinuous, excel.C24],
    [result.physicalCurrent, excel.C22],
    [result.physicalTarget, excel.D22],
    [
      Number(input.experienceOverride ?? Number(input.targets[2]) * 1.3),
      excel.D17,
    ],
    [Number(input.levelOverride ?? result.targetContinuous), excel.D4],
  ]) {
    expect(Math.abs(actual - reference)).toBeLessThanOrEqual(
      Math.max(1, Math.abs(reference)) * 3e-14,
    )
  }
  expect(result.minimumLevel).toBe(BigInt(Math.ceil(excel.C24)))
  expect(formatGamePower(result.powerRaw)).toBe(excel.B11)
  expect(formatGamePower(result.goalPowerRaw)).toBe(excel.C11)
  expect(formatGamePower(result.totalRaw)).toBe(excel.C23)
  for (const [i, cell] of [
    excel.E17,
    excel.E18,
    excel.E19,
    excel.E20,
    excel.E21,
  ].entries())
    expect(formatGamePower(result.costs[i])).toBe(cell)
  expect(Math.abs(result.remainingDays - Math.max(0, excel.C8))).toBeLessThan(
    1e-9,
  )
  if (result.reached) {
    expect(excel.C8).toBeLessThan(0)
    expect(result.futurePerDay).toBeNull()
    expect(result.averagePerDay).toBeNull()
  } else {
    expect(Math.abs(result.totalDays - excel.B8)).toBeLessThan(1e-9)
    const excelFinish = (excel.D8 - 25569) * 86_400_000 - 8 * 3_600_000
    expect(Math.abs(result.finishAt! - excelFinish)).toBeLessThan(2)
    expect(
      formatWorkbookDailyRate(result.futurePerDay!).replace('/天', ''),
    ).toBe(excel.C13)
    expect(
      formatWorkbookDailyRate(result.averagePerDay!).replace('/天', ''),
    ).toBe(excel.C14)
  }
  if (input.rebirthAt === input.observedAt)
    expect(result.currentPerDay).toBeNull()
  else
    expect(
      formatWorkbookDailyRate(result.currentPerDay!).replace('/天', ''),
    ).toBe(excel.C12)
})
