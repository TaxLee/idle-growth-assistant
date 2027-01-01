// @vitest-environment jsdom
import { useState } from 'react'
import { MemoryRouter } from 'react-router'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { blank } from '../../domain/model'
import { timeline } from '../../domain/timeline'
import { simpleExample } from '../../domain/workbook'
import Calculator from '../calculator'
import { fromScenario, makeObservation, type Inputs } from './form'

const asOf = Date.parse('2026-12-01T10:00:00+08:00')
const reading = { level: '10', observedAt: '2026-12-01T10:00' }
const data = blank()
data.observations.push(makeObservation(reading, 'r'))
let initial: Inputs
vi.mock('../../app/context', () => ({
  useApp: () => ({ data, snapshot: { revision: 0 }, line: timeline(data, asOf), asOf }),
  useFields(name: string) {
    const [fields, replace] = useState<Inputs>(name === 'calculator' ? initial : {})
    return { fields, replace, patch: (values: Inputs) => replace({ ...fields, ...values }) }
  },
}))
vi.mock('../capture', () => ({ Capture: () => null }))
vi.mock('../overview/GrowthReport', () => ({ GrowthReport: () => null }))
afterEach(cleanup)

function start(fields: Inputs) {
  initial = fields
  render(
    <MemoryRouter initialEntries={['/calculator']}>
      <Calculator />
    </MemoryRouter>,
  )
}

it.each([true, false])('修正实测时保留经验目标原本的手动留空状态 %s', (clear) => {
  start({ ...fromScenario(simpleExample), ...(clear && { 'target.exp': '' }) })
  const target = () => screen.getByLabelText<HTMLInputElement>('经验目标').value
  expect(target()).toBe(clear ? '' : '23140')
  fireEvent.click(screen.getByRole('button', { name: '修正上次' }))
  expect(target()).toBe(clear ? '' : '23140')
  if (clear) fireEvent.click(screen.getByRole('button', { name: '跟随暴击伤害目标' }))
  expect(target()).toBe('23140')
})

it('表外单位保持可见，重新选择后才显示经验预计时刻', () => {
  start({
    ...reading,
    level: '1000000',
    levelOverride: '2000000',
    experiencePerMinute: '1',
    experienceUnit: 'FF',
  })
  const unit = screen.getByLabelText<HTMLSelectElement>('经验单位')
  expect(unit.selectedOptions[0].textContent).toMatch(/FF/)
  expect(screen.queryByText('2026-12-01 14:46')).toBeNull()
  fireEvent.change(unit, { target: { value: 'CC' } })
  expect(screen.getByText('2026-12-01 14:46')).toBeTruthy()
})

it.each([reading.observedAt, ''])(
  '短于一分钟的正用时不显示为零天，观测时间 %s',
  (observedAt) => {
    start({
      ...reading,
      observedAt,
      rebirthAt: observedAt,
      levelOverride: '11',
      experiencePerMinute: '2',
      experienceUnit: 'K',
    })
    expect(screen.queryAllByText('0.000 天')).toHaveLength(0)
    expect(screen.getAllByText('短于 1 分钟')).toHaveLength(observedAt ? 2 : 1)
  },
)
