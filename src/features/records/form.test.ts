import { describe, expect, it } from 'vitest'
import { blank, type Observation } from '../../domain/model'
import { parseInstant, ZONE } from '../../domain/time'
import { timeline } from '../../domain/timeline'
import { validateFact } from '../../domain/validateFact'
import {
  buildFact,
  clockFields,
  editFields,
  repairFields,
  placement,
  finalPrompt,
} from './form'

function observed(id: string, level: string, minute = '09:00', sequence = 2): Observation {
  return { id, level, source: 'manual', sequence, time: parseInstant('2026-11-01T' + minute) }
}
const now = parseInstant('2026-11-01T12:34:56').timestamp + 567
const input = { id: 'new', now, zone: ZONE, kind: 'observation' as const }
describe('记录页草稿和时刻', () => {
  it('提交时取整秒，手填和编辑保留原始精度和来源', () => {
    const auto = buildFact({
      ...input,
      fields: {
        level: '１，２３４级',
        playerId: '0003',
        note: '另记',
        experienceCorrectionPercent: '-15.5%',
      },
    })
    expect(auto).toEqual({
      ...observed('new', '1234', '12:34:56', 0),
      playerId: '0003',
      note: '另记',
      experienceCorrectionPercent: '-15.5',
    })
    const old: Observation = {
      ...observed('o', '12'),
      playerId: '0003',
      source: 'txt_import',
      sourceFileId: 'a'.repeat(64),
      sourceLine: 9,
      calculatorReading: { experiencePerMinute: '15', experienceUnit: 'CC' },
    }
    const edit = buildFact({
      ...input,
      edit: old,
      fields: { ...editFields(old, 'UTC'), level: '11', playerId: '' },
      zone: 'UTC',
    })
    expect(edit).toEqual({ ...old, level: '11', playerId: undefined })
    expect(old.level).toBe('12')
    validateFact(edit)
  })
  it('切换历史时区或回拨时刻，编辑时保留两次真实的 01:30', () => {
    const zone = 'America/New_York'
    for (const offset of ['-04:00', '-05:00']) {
      const time = parseInstant('2026-11-01T01:30' + offset, zone)
      const fields = { ...clockFields(time, zone), level: '300' }
      expect(fields.offset).toBe(offset)
      expect(buildFact({ ...input, zone, fields }).time).toEqual(time)
      expect(() => buildFact({ ...input, zone, fields: { ...fields, offset: '' } })).toThrow(
        /偏移/,
      )
    }
    expect(() =>
      buildFact({ ...input, zone, fields: { level: '10', at: '2026-03-08T02:30' } }),
    ).toThrow(/不存在/)
    expect(() => buildFact({ ...input, fields: { level: '10', at: '' } })).toThrow()
  })
  it('日期级事件不猜测时刻，空秘境合法，异能与版本须有实际说明', () => {
    const fields = { dateOnly: '1', at: '2026-10-19', realm: '遗忘 IV' }
    const realm = buildFact({ ...input, kind: 'realm_change', fields })
    expect(realm).toMatchObject({
      time: { precision: 'date', date: '2026-10-19', timeZone: ZONE },
      realmName: '遗忘 IV',
    })
    expect(
      buildFact({ ...input, kind: 'realm_change', fields: { ...fields, realm: '' } }),
    ).not.toHaveProperty('realmName')
    expect(() => buildFact({ ...input, kind: 'talent_change', fields })).toThrow(/异能/)
    expect(() => buildFact({ ...input, kind: 'version_change', fields })).toThrow(/版本/)
    expect(() => buildFact({ ...input, fields: { ...fields, level: '120' } })).toThrow()
  })
  it('后续截图保留首次来源，改掉 1 级时解除转生前等级', () => {
    const old: Observation = {
      ...observed('x', '1'),
      source: 'screenshot',
      screenshotText: '原图',
      confirmedFinalLevel: '800',
    }
    const fact = buildFact({
      ...input,
      edit: old,
      fields: { ...editFields(old, ZONE), level: '12', capture: '补图' },
    })
    expect(fact).toMatchObject({
      level: '12',
      screenshotText: '原图',
      battleScreenshotText: '补图',
    })
    expect(fact).not.toHaveProperty('confirmedFinalLevel')
    validateFact(fact)
  })
})
describe('补记转生的位置和前轮等级', () => {
  it('同刻下降仅允许插在前后两条之间，不重复询问已知终点', () => {
    const data = blank()
    data.observations = [
      observed('a', '5000'),
      observed('b', '400', '09:00', 4),
      observed('c', '500', '10:00'),
    ]
    const gap = timeline(data, now).mistakes[0]
    const fields = repairFields(gap, ZONE)
    const row = buildFact({ ...input, fields })
    const cmd = placement(data, row, fields.order, gap)
    expect(cmd).toMatchObject({ afterId: 'a', beforeId: 'b' })
    expect(finalPrompt(data, cmd)).toBeUndefined()
    expect(() => placement(data, row, 'last', gap)).toThrow(/下降记录之前/)
    expect(() => placement(data, row, 'before:a', gap)).toThrow(/上条记录之后/)
  })
  it('跨时下降只在两条之间补 1 级，跳过后不再要求输入', () => {
    const data = blank()
    data.observations = [observed('a', '8000'), observed('b', '1300', '10:00')]
    const gap = timeline(data, now).mistakes[0]
    const reset = (at: string, level = '1') =>
      buildFact({ ...input, fields: { level, at: '2026-11-01T' + at } })
    expect(() => placement(data, reset('09:30', '20'), 'last', gap)).toThrow(/1 级/)
    expect(() => placement(data, reset('08:30'), 'last', gap)).toThrow(/之间/)
    expect(() => placement(data, reset('11:30'), 'last', gap)).toThrow(/之间/)
    const cmd = placement(data, reset('09:30'), 'last', gap)
    expect(finalPrompt(data, cmd)).toEqual({ estimate: '8000' })
    const skipped = { ...observed('skip', '1', '09:30'), confirmedFinalLevel: null }
    data.observations.push(skipped)
    expect(finalPrompt(data, placement(data, skipped))).toBeUndefined()
  })
  it('编辑同刻位置默认保持，明确更改后以相邻编号约束', () => {
    const data = blank()
    const first = observed('a', '1')
    const second = observed('b', '10', '09:00', 4)
    const third = observed('c', '40', '09:00', 6)
    data.observations = [third, first, second]
    expect(placement(data, second)).toEqual({ type: 'put', fact: second })
    expect(placement(data, second, 'before:a')).toMatchObject({ beforeId: 'a' })
    expect(placement(data, first, 'last')).toMatchObject({ afterId: 'c' })
    expect(() => placement(data, third, 'before:missing')).toThrow(/位置/)
  })
})

it('新 1 级紧跟显式转生，只复用与其配对的事件及前一笔同刻终点', () => {
  const data = blank()
  const high = observed('high', '1500')
  const one = observed('one', '1', '09:00', 6)
  data.observations = [high]
  data.events = [
    { id: 'event', time: high.time, source: 'manual', sequence: 4, type: 'rebirth' },
  ]
  expect(finalPrompt(data, { type: 'put', fact: one, matchId: null })).toBeUndefined()
  if (data.events[0].type === 'rebirth') data.events[0].confirmedFinalLevel = '1480'
  data.observations.push(one)
  const independent = observed('new', '1', '09:00', 8)
  expect(
    finalPrompt(data, {
      type: 'put',
      fact: independent,
      beforeId: 'event',
      afterId: 'high',
      matchId: null,
    }),
  ).toBeUndefined()
  expect(finalPrompt(data, { type: 'put', fact: independent, matchId: null })).toEqual({})
})

it('日程终点的面板和持有神力保留零与精确原值，改值后旧识别凭据留在前一版', () => {
  const fields = {
    level: '500',
    'panel.attack': '０',
    'panel.crit': '1,999',
    balance: '2.000000000000000001',
    balanceUnit: 'AA',
  }
  const fact = buildFact({ ...input, fields })
  expect(fact).toMatchObject({
    observedPanel: { attack: '0', crit: '1999' },
    observedBalanceRaw: '2000000000000000001',
  })
  expect(() => buildFact({ ...input, fields: { ...fields, 'panel.attack': '2.5' } })).toThrow(
    /攻击力/,
  )
  expect(() => buildFact({ ...input, fields: { ...fields, balance: '-5' } })).toThrow()
  const edit: Observation = {
    ...observed('old', '500'),
    calculatorReading: { experienceUnit: 'M', experiencePerMinute: '4.0' },
    observedPanel: { attack: '10', crit: '30' },
    observedBalanceRaw: '90',
    attributeOcr: {
      attack: { value: '10', text: '攻击力 10' },
      crit: { value: '30', text: '暴击 30' },
    },
  }
  const changed = buildFact({
    ...input,
    edit,
    fields: { ...editFields(edit, ZONE), 'panel.attack': '20', balance: '0' },
  })
  expect(changed).toMatchObject({
    observedPanel: { attack: '20', crit: '30' },
    observedBalanceRaw: '0',
  })
  if ('level' in changed)
    expect(changed.attributeOcr).toEqual({ crit: edit.attributeOcr?.crit })
  expect(edit.attributeOcr?.attack?.value).toBe('10')
  validateFact(changed)
})
