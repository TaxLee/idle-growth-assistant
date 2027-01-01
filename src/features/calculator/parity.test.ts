import { expect, it } from 'vitest'
import { ledger } from '../../domain/ledger'
import { blank } from '../../domain/model'
import { validateFact } from '../../domain/validateFact'
import { example } from '../../domain/workbook'
import { unsavedReading } from './draft'
import { correction, fromObservation, fromScenario, makeObservation } from './form'

it('完整工作簿失配后，面板原值不能继续被当作独立记录', () => {
  const value = makeObservation(fromScenario(example), 'old')
  const data = blank()
  data.observations.push(
    makeObservation({ level: '1', observedAt: example.rebirthAt }, 'start'),
  )
  data.observations.push({ ...value, level: '5744759' })
  expect(ledger(data, value.time.timestamp).panel).toEqual({})
  expect(value.observedPanel).toBeUndefined()
})

it.each(['5744758', '5744759'])(
  '独立面板与工作簿冲突时，修正为 %s 级仍保留两份证据',
  (level) => {
    const value = {
      ...makeObservation(fromScenario(example), 'old'),
      observedPanel: { attack: '17500' },
      attributeOcr: { attack: { value: '17500', text: '面板实测' } },
    }
    validateFact(value)
    const data = blank()
    data.observations.push(
      makeObservation({ level: '1', observedAt: example.rebirthAt }, 'start'),
    )
    const changed = correction(value, { ...fromObservation(value), level })
    validateFact(changed)
    expect(changed.calculator?.current[1]).toBe('17000')
    expect(changed.observedPanel).toEqual(value.observedPanel)
    expect(changed.attributeOcr).toEqual(value.attributeOcr)
    data.observations.push(changed)
    expect(ledger(data, value.time.timestamp).panelIssues.attack).toBeTruthy()
  },
)

it('快记辨认已存的两份截图，手填的新转生时间属于未保存内容', () => {
  const f = { ...fromScenario(example), screenshotText: '第二张' }
  const value = {
    ...makeObservation(f, 'old'),
    screenshotText: '第一张',
    battleScreenshotText: '第二张',
  }
  expect(unsavedReading([value], f)).toBe(false)
  expect(
    unsavedReading([value], { ...f, screenshotText: '第一张', rebirthAt: '2026-12-10T09:00' }),
  ).toBe(true)
})
