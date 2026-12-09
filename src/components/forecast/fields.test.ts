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
  ).toThrow()
})
