import { unsavedReading } from './draft'
import { describe, expect, it } from 'vitest'
import { blank, type Observation } from '../../domain/model'
import { parseInstant } from '../../domain/time'
import { example, simpleExample } from '../../domain/workbook'
import { timeline } from '../../domain/timeline'
import { validateFact } from '../../domain/validateFact'
import { recoverDraft } from './prior'
import {
  capturePatch,
  correction,
  fromObservation,
  fromScenario,
  makeObservation,
  nextReading,
  onCurrentChange,
  readScenario,
  sameReading,
  shortGap,
} from './form'
import { compute, experienceTarget } from './worksheet'

const first = { level: '10', observedAt: '2026-12-02T10:00' }
const second = { level: '12', observedAt: '2026-12-02T10:30' }
const clock = Date.parse('2026-12-02T11:00:00+08:00')
const row = (values: Record<string, string>, id = 'one') => makeObservation(values, id)

describe('计算器实测', () => {
  it('只有等级、时间时可提交。更正保留来源及上次输入的版本', () => {
    const data = blank()
    const old = row({ ...second, level: '１２级' }, 'two')
    data.observations.push(row(first), old)
    const read = () => timeline(data, clock).intervals[0]
    expect(old).toEqual({
      id: 'two',
      source: 'manual',
      sequence: 0,
      level: '12',
      time: parseInstant(second.observedAt, 'Etc/GMT-8'),
      calculatorReading: {},
    })
    expect(read()).toMatchObject({ delta: 728n, perHour: 1456 })
    const revision = { ...old, firstKnownAt: clock, note: '已核对', sequence: 7 }
    const revised = correction(revision, { ...fromObservation(revision), level: '11' })
    expect(revised).toEqual({ ...revision, level: '11' })
    data.observations[1] = revised
    expect(read()).toMatchObject({ delta: 331n, perHour: 662 })
    expect(old.level).toBe('12')
    data.observations[1] = correction(revised, {
      ...fromObservation(revised),
      observedAt: first.observedAt,
    })
    expect(read().perHour).toBeUndefined()
  })
  it('同一时刻的录入匹配千分位和精确字符串，短间隔按前后两端检查', () => {
    const a = row({ ...first, level: '999999' })
    const b = row({ ...second, level: '1000050' }, 'two')
    const draft = { level: '1,000,050级', observedAt: second.observedAt + ':00' }
    expect(sameReading(draft, b)).toBe(true)
    expect(sameReading({ ...draft, level: '1 000 050' }, b)).toBe(false)
    expect(shortGap([a, b], { ...draft, observedAt: '2026-12-02T10:00:16' })).toBe(16)
    expect(shortGap([a, b], { level: '1000001', observedAt: '2026-12-02T10:29:59' })).toBe(1)
    expect(shortGap([a, b], { level: '1', observedAt: '2026-12-02T10:29' })).toBeUndefined()
    expect(shortGap([a, b], { ...draft, observedAt: '2026-12-02T10:10' })).toBeUndefined()
    expect(shortGap([a, b], draft)).toBeUndefined()
  })
  it('新观测不复用旧战斗截图与经验；未识别时不覆盖正在手填的字段', () => {
    const shot = capturePatch('battle', {
      text: '图一',
      level: '10',
      battle: { playerId: '0004', stageFloor: '17' },
      reading: { experiencePerMinute: '62.54', experienceUnit: 'CC' },
      time: parseInstant(first.observedAt),
    })
    const saved = row(shot)
    expect(saved).toMatchObject({
      source: 'screenshot',
      screenshotText: '图一',
      playerId: '0004',
      stageFloor: '17',
      calculatorReading: { experiencePerMinute: '62.54', experienceUnit: 'CC' },
    })
    validateFact(saved)
    const edited = {
      ...shot,
      ...capturePatch('battle', { text: '图二', reading: {}, battle: { stageFloor: '' } }),
    }
    expect(row(edited)).toMatchObject({ level: '10', playerId: '0004', screenshotText: '图二' })
    expect(row(edited)).not.toHaveProperty('stageFloor')
    expect(row(edited).calculatorReading).toEqual({})
    const fresh = row({ ...shot, ...nextReading(clock), level: '33' })
    expect(fresh).toMatchObject({
      source: 'manual',
      level: '33',
      time: parseInstant('2026-12-02T11:00:00', 'Etc/GMT-8'),
    })
    expect(fresh).not.toHaveProperty('playerId')
    expect(fresh).not.toHaveProperty('screenshotText')
    expect(fresh.calculatorReading).toEqual({})
  })
  it('只填已识别属性。更正一项后不可再把截图证据用于该值', () => {
    const shot = capturePatch('attributes', {
      text: '整张图片',
      panel: { exp: '123', crit: '120' },
      evidence: {
        exp: { value: '123', text: '经验123' },
        crit: { value: '120', text: '暴击120' },
      },
    })
    const f = { ...second, ...shot, 'target.attack': '222', 'current.attack': '150' }
    const partial = row(f)
    expect(partial).toMatchObject({
      observedPanel: { exp: '123', crit: '120', attack: '150' },
      attributeOcr: { exp: { text: '经验123' }, crit: { text: '暴击120' } },
    })
    validateFact(partial)
    const updated = row({ ...f, ...onCurrentChange('crit', '121') })
    expect(updated.attributeOcr).toEqual({ exp: { text: '经验123', value: '123' } })
    expect(updated.observedPanel).toEqual({ crit: '121', exp: '123', attack: '150' })
    validateFact(updated)
  })
  it('旧版战斗和属性截图证据须与活动值相符', () => {
    const legacy = {
      ...first,
      'ocr.observation': JSON.stringify([first.observedAt, '图片原文', { playerId: '0042' }]),
      'ocr.attack': JSON.stringify([['攻击力', '91.00', '攻击.PNG']]),
      'current.attack': '99',
      'current.bonus': '80',
      'ocr.bonus': JSON.stringify([
        ['物理加成', '100.00', '原图.PNG'],
        ['法术加成', '75.00', '第二.PNG'],
      ]),
    }
    const restored = row(recoverDraft(legacy))
    validateFact(restored)
    expect(restored).toMatchObject({
      source: 'screenshot',
      screenshotText: '图片原文',
      playerId: '0042',
    })
    expect(restored.attributeOcr?.attack).toBeUndefined()
    expect(restored.attributeOcr?.bonus?.text).toContain('原图.PNG · 物理加成 100.00%')
    expect(recoverDraft({ ...legacy, playerId: '' }).playerId).toBe('')
    expect(recoverDraft({ ...legacy, 'ocr.observation': '[]' }).screenshotText).toBeUndefined()
  })
  it('转生使用观测时间，不改原稿。原始来源、截图和上次实测可编辑', () => {
    const player = {
      ...row({ ...first, level: '1', rebirthAt: '2026-11-01T10:00' }),
      note: '转生',
      confirmedFinalLevel: '999',
    }
    expect(player.calculatorReading).toEqual({ rebirthAt: first.observedAt })
    const changed = correction(player, { ...fromObservation(player), level: '100' })
    expect(changed).not.toHaveProperty('confirmedFinalLevel')
    expect(changed.note).toBe('转生')
    const rich: Observation = {
      ...row(fromScenario(example)),
      source: 'screenshot',
      screenshotText: '图',
      playerId: '001',
    }
    validateFact(rich)
    expect(rich.calculator?.level).toBe('5744758')
    const edited = correction(rich, {
      ...fromObservation(rich),
      level: '5744759',
      playerId: '',
    })
    expect(edited).toMatchObject({
      source: 'screenshot',
      screenshotText: '图',
      calculator: { level: '5744759' },
    })
    expect(edited).not.toHaveProperty('playerId')
    validateFact(edited)
    expect(rich.calculator?.level).toBe('5744758')
  })
})
describe('试算示例与属性预算', () => {
  it.each([
    [example, '15356125', '13.582', '2026-12-24 11:52'],
    [simpleExample, '18540110', '13.573', '2026-12-21 14:35'],
  ] as const)('原样可复算 %s', (scenario, level, days, at) => {
    const fields = fromScenario(scenario)
    const s = readScenario(fields)
    expect(s).toEqual(scenario)
    const report = compute(fields)
    expect(report.goal?.toString()).toBe(level)
    expect(report.timing?.days.toFixed(3)).toBe(days)
    expect(report.at).toBe(at)
  })
  it('清空手填值保留空白，恢复联动后暴击目标切换。手填等级脱离属性也能估时', () => {
    const fields = fromScenario(simpleExample)
    expect(experienceTarget(fields)).toBe('23140')
    expect(experienceTarget({ ...fields, 'target.crit': '18000' })).toBe('23400')
    expect(
      experienceTarget({ ...fields, 'target.crit': '18000', experienceOverride: '22000.5' }),
    ).toBe('22000.5')
    expect(
      experienceTarget({
        ...fields,
        experienceOverride: '',
        'target.exp': '',
        'manual.exp': '1',
      }),
    ).toBe('')
    expect(
      compute({
        ...fields,
        'current.exp': '',
        experiencePerMinute: '65000',
        experienceUnit: 'BB',
        levelOverride: '15000000',
      }).timing?.days.toFixed(3),
    ).toBe('3.374')
    expect(
      compute({ ...fields, levelOverride: '１２，０００，０００ 级', experiencePerMinute: '' })
        .reached,
    ).toBe(true)
    const zero = compute({ ...fields, experiencePerMinute: '0' })
    expect(zero.budget?.cost).toBe(6372896659440000000000n)
    expect(zero.at).toBeUndefined()
    expect(zero.error).toMatch(/经验/)
  })
})

it('观测时间留空时可以估时长，不给出达标时刻或日均', () => {
  const fields = { ...fromScenario(simpleExample), observedAt: '' }
  const result = compute(fields)
  expect(result.at).toBeUndefined()
  expect(result.timing).toBeUndefined()
  expect(result.relativeDays?.toFixed(3)).toBe('13.573')
  expect(
    compute({
      ...fields,
      levelOverride: '15000000',
      experienceUnit: 'BB',
      experiencePerMinute: '65000',
      'current.exp': '',
    }).relativeDays?.toFixed(3),
  ).toBe('3.374')
})

it('错误的千分位和未保存的经验读数不能被当作相同输入', () => {
  const measured = { ...first, experiencePerMinute: '1,000.20', experienceUnit: 'M' }
  const saved = row(measured)
  for (const value of ['1,000.20', '１，０００．２０', '1000.20']) {
    expect(unsavedReading([saved], { ...measured, experiencePerMinute: value })).toBe(false)
  }
  for (const value of ['1,00,0.20', '1000.21', '1,000.2000000000000001']) {
    expect(unsavedReading([saved], { ...measured, experiencePerMinute: value })).toBe(true)
  }
})
