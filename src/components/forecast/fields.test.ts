import { expect, test } from 'vitest'
import type { Observation } from '../../domain/history'
import { estimateRate } from '../../forecast/predict'
import {
  clearFields,
  forecastKeys,
  validateWorkspaceRow,
  workspaceGroup,
  type WorkspaceData,
} from '../../storage/workspace'
import { forecastFromFields, forecastOptions } from './fields'
import { calculatorGoal, exampleFields } from './workbookInput'

test('预测目标沿用完整属性预算或明确的等级，旧空草稿与部分预算不会产生默认数值', () => {
  expect(calculatorGoal({})).toEqual({ notice: '尚未设置' })
  expect(calculatorGoal({ 'target.attack': '1' }).level).toBeUndefined()
  const budget = exampleFields()
  expect(calculatorGoal({ ...budget, levelOverride: '' }).level).toBe(18540110n)
  expect(
    calculatorGoal({ ...budget, levelOverride: '0' }).level,
  ).toBeUndefined()
  expect(calculatorGoal({ levelOverride: '9007199254740993' }).level).toBe(
    9007199254740993n,
  )
})

const origin: Observation = {
  id: 'origin',
  level: '1000000',
  time: {
    precision: 'minute',
    timestamp: Date.parse('2026-11-03T12:00+08:00'),
    timeZone: 'Asia/Shanghai',
  },
  source: 'manual',
  sequence: 0,
}
const manual = {
  'prediction.mode': 'MANUAL_SCENARIO',
  'prediction.manualRate': '2.5',
} satisfies WorkspaceData
function project(values: WorkspaceData, zone = 'Asia/Shanghai') {
  const fields = { ...manual, ...values }
  const rate = estimateRate(
    { observations: [origin], events: [] },
    origin.time.timestamp,
    forecastOptions(fields),
  )
  return forecastFromFields(fields, rate, zone)
}

test('预测页所有神力单位复用精确整数换算，输入错误不会回显旧结果', () => {
  const goal: WorkspaceData = {
    'prediction.kind': 'power',
    'prediction.power': '1000',
    'prediction.unit': 'T',
  }
  expect(project(goal)).toMatchObject({
    targetPowerRaw: '1000000000000000000',
    targetLevel: '1000000',
    etaHours: 0,
  })
  expect(
    project({
      ...goal,
      'prediction.power': '1000000000000000001',
      'prediction.unit': '',
    }),
  ).toMatchObject({ targetLevel: '1000001', reached: false })
  expect(project({ ...goal, 'prediction.unit': 'ZZ' }).status).toBe(
    'invalid_input',
  )
  expect(
    project({ ...goal, 'prediction.power': 'x' }).estimatedAt,
  ).toBeUndefined()
  expect(
    project({ ...goal, 'prediction.power': '1 AA', 'prediction.unit': '' })
      .status,
  ).toBe('invalid_input')
})

test('预测日期按玩家时区解析；时长、手动速率、阈值草稿支持纠错', () => {
  const byTime: WorkspaceData = {
    'prediction.kind': 'time',
    'prediction.timeInput': 'at',
    'prediction.at': '2026-11-04T12:00',
  }
  const expected = project({
    'prediction.kind': 'time',
    'prediction.hours': '24',
  })
  expect(project(byTime)).toEqual(expected)
  expect(expected.estimatedPowerRaw).toBe('3500000000000000000')
  expect(project(byTime, 'UTC').estimatedAt).toBe(
    expected.estimatedAt! + 8 * 3600000,
  )
  for (const values of [
    { 'prediction.kind': 'time', 'prediction.hours': '' },
    { 'prediction.manualRate': 'Infinity' },
    { 'prediction.minPairMinutes': '' },
    { 'prediction.level': '零' },
  ] satisfies WorkspaceData[])
    expect(project(values).status).toBe('invalid_input')
})

test('旧存档的风险提醒设置不影响预测输入', () => {
  const target = { 'prediction.level': '2000000' }
  expect(
    project({
      ...target,
      'prediction.highRiskHours': '',
      'prediction.highRiskLevelFactor': '坏参数',
    }),
  ).toEqual(project(target))
})

test('工作簿样例重置和备份分组保持独立；预测输入和模型配置能通过工作区恢复校验', () => {
  const settings: WorkspaceData = {
    ...manual,
    'prediction.kind': 'power',
    'prediction.unit': 'ZZ',
    'prediction.windowHours': '72',
    'prediction.level': '8000000',
  }
  const workbookReset = clearFields(forecastKeys)
  for (const [id, value] of Object.entries(settings)) {
    expect(() => validateWorkspaceRow({ id, value })).not.toThrow()
    expect(id in workbookReset).toBe(false)
    expect(workspaceGroup(id as keyof WorkspaceData)).toBe('prediction')
  }
  expect(workspaceGroup('level')).toBe('forecast')
  expect(() =>
    validateWorkspaceRow({ id: 'prediction.mode', value: 'AUTO_PLUS' }),
  ).not.toThrow()
})

test('RP-01 · 真实历史在固定截点的三个普通查询只读目标，共用概览和图表的预测契约', async () => {
  const { default: fixture } =
    await import('../../../fixtures/level_history_2026.txt?raw')
  const { previewImport } = await import('../../import/records')
  const { historyAt } = await import('../../domain/timeline')
  const { currentRoundRate, projectForecast } =
    await import('../../forecast/predict')
  const { chartForecast } = await import('../../forecast/horizons')
  const h = await previewImport(fixture, {
    format: 'txt',
    timeZone: 'Asia/Shanghai',
    includeKnownRealmChange: true,
  })
  const asOf = Date.parse('2026-12-08T10:02+08:00')
  const rate = currentRoundRate(historyAt(h.observations, h.events, asOf))
  for (const mode of ['MANUAL_SCENARIO', '未知模型']) {
    const draft = {
      ...manual,
      'prediction.mode': mode,
      'prediction.windowHours': '坏参数',
      'prediction.level': '14000000',
    }
    const result = (fields: WorkspaceData) =>
      forecastFromFields({ ...draft, ...fields }, rate, 'Asia/Shanghai')
    const eta = result({})
    expect(eta).toEqual(
      projectForecast(rate, { kind: 'level', level: '14000000' }),
    )
    expect(eta.etaHours).toBeCloseTo(37.75, 1)
    expect(eta.observationIds).toHaveLength(5)
    const power = result({
      'prediction.kind': 'power',
      'prediction.power': '2744',
      'prediction.unit': 'AA',
    })
    expect(power.estimatedAt).toBe(eta.estimatedAt)
    expect(power.observationIds).toEqual(eta.observationIds)
    const timed = result({
      'prediction.kind': 'time',
      'prediction.hours': '24',
    })
    expect(timed).toEqual(
      projectForecast(rate, { kind: 'time', timestamp: asOf + 86400000 }),
    )
    expect(timed).toMatchObject({
      estimatedLevel: '13618410',
      levelPowerRaw: String(13618410n ** 3n),
      lastObservedLevel: '12904900',
      lastObservedAt: asOf,
    })
    expect(timed.observationIds).toHaveLength(2)
    expect(chartForecast(rate, 24).at(-1)).toMatchObject({
      timestamp: timed.estimatedAt,
      level: timed.estimatedLevel,
      raw: BigInt(timed.levelPowerRaw!),
    })
    expect(estimateRate(h, asOf, forecastOptions(draft)).status).toBe(
      'invalid_input',
    )
  }
})
