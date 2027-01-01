import { buildFact, editFields } from '../records/form'
import { describe, it, expect } from 'vitest'
import { blank } from '../../domain/model'
import { timeline } from '../../domain/timeline'
import { apply } from '../../domain/actions'
import { fromObservation } from './form'
import { prepareSave, answerReset } from './save'

const at = Date.parse('2026-12-03T12:00:00+08:00')
const first = { level: '10', observedAt: '2026-12-02T10:00' }
const second = { level: '12', observedAt: '2026-12-02T10:30' }

describe('保存时只确认当前表单和版本', () => {
  it('同一实测不重复，修正保留来源和旧读数，同刻新等级保留顺序', () => {
    const data = blank()
    for (const input of [first, second, second]) {
      const batch = prepareSave(data, input, at)
      expect(batch.warnings).toEqual([])
      expect(batch.peers).toEqual([])
      for (const command of batch.commands) apply(data, command, at)
    }
    expect(data.observations).toHaveLength(2)
    const original = data.observations[1]
    const edit = prepareSave(data, { ...fromObservation(original), level: '11' }, at, {
      old: original,
    })
    apply(data, edit.commands[0], at)
    expect(timeline(data, at).intervals[0]).toMatchObject({ delta: 331n, perHour: 662 })
    expect(data.observations[1].revisions?.[0]?.row).toEqual(original)
    const fresh = prepareSave(data, { ...second, level: '13' }, at)
    apply(data, fresh.commands[0], at)
    expect(timeline(data, at).intervals[1].perHour).toBeUndefined()
  })
  it('转生与实测批量写入，预览不落库。前轮确认一次，保留真值和跳过估计', () => {
    const data = blank()
    const f = { ...first, rebirthAt: '2026-12-02T09:00' }
    const request = prepareSave(data, f, at)
    expect(request.question).toBeDefined()
    expect(data.observations).toHaveLength(0)
    expect(data.events).toHaveLength(0)
    for (const command of answerReset(request.commands, '999')) apply(data, command, at)
    expect(data.events[0]).toMatchObject({
      note: '收益计算器确认的转生时间',
      time: { timeZone: 'Etc/GMT-8' },
    })
    const later = prepareSave(data, { ...second, rebirthAt: f.rebirthAt }, at)
    expect(later.question).toBeUndefined()
    expect(later.commands).toHaveLength(1)
    apply(data, later.commands[0], at)
    const one = {
      ...second,
      level: '1',
      observedAt: '2026-12-02T10:40',
      rebirthAt: f.rebirthAt,
    }
    const reset = prepareSave(data, one, at)
    expect(reset.question).toEqual({ estimate: '12' })
    for (const command of answerReset(reset.commands, null)) apply(data, command, at)
    expect(data.observations.at(-1)?.confirmedFinalLevel).toBe(null)
    expect(prepareSave(data, one, at).question).toBeUndefined()
    expect(timeline(data, at).rounds).toHaveLength(2)
    expect(() => prepareSave(data, { ...second, rebirthAt: '2026-12-02T08:00' }, at)).toThrow(
      /冲突|核对/,
    )
    expect(() => prepareSave(data, first, 0)).toThrow(/晚于/)
  })
  it('下降和短间隔先核对，新时刻不沿用原确认', () => {
    const data = blank()
    apply(data, prepareSave(data, first, at).commands[0], at)
    expect(prepareSave(data, { ...second, level: '9' }, at).warnings.join()).toContain('下降')
    expect(
      prepareSave(data, { ...second, observedAt: '2026-12-02T10:01' }, at).warnings.join(),
    ).toContain('10 分钟')
    expect(data.observations).toHaveLength(1)
  })
})

it('将误录的 1 级改为普通观测不会另造转生起点', () => {
  const data = blank()
  const one = { ...first, level: '1' }
  const plan = prepareSave(data, one, at)
  for (const cmd of answerReset(plan.commands, null)) apply(data, cmd, at)
  const old = data.observations[0]
  const changed = prepareSave(data, { ...fromObservation(old), level: '102' }, at, { old })
  expect(changed.question).toBeUndefined()
  expect(changed.commands).toHaveLength(1)
  apply(data, changed.commands[0], at)
  expect(data.events).toHaveLength(0)
  expect(data.observations[0].calculatorReading).toEqual({})
})

it('同刻补转生要在原观测前开轮。无论补写还是编辑，重复保存都复用原起点', () => {
  for (const useEditor of [false, true]) {
    const data = blank()
    const fields = { ...first, rebirthAt: first.observedAt }
    apply(data, prepareSave(data, first, at).commands[0], at)
    const original = data.observations[0]
    const supplement = prepareSave(data, fields, at + 1, useEditor ? { old: original } : {})
    for (const command of answerReset(supplement.commands, null)) apply(data, command, at + 1)
    expect(timeline(data, at + 1).points.map((p) => p.level)).toEqual(['1', '10'])
    const repeat = prepareSave(data, fields, at + 2)
    expect(repeat.commands).toHaveLength(1)
    expect(repeat.question).toBeUndefined()
    apply(data, repeat.commands[0], at + 2)
    expect(data.events).toHaveLength(1)
    expect(data.observations).toHaveLength(1)
    expect(data.observations[0].id).toBe(original.id)
    expect(timeline(data, at + 2).intervals[0].perHour).toBeUndefined()
  }
})

it('补录同刻转生时，原观测的同刻序号无空位仍可修正，重排与读数均可追溯', () => {
  const data = blank()
  apply(data, prepareSave(data, first, at).commands[0], at)
  const old = { ...data.observations[0], sequence: 1 }
  data.observations[0] = old
  const edit = prepareSave(
    data,
    { ...first, level: '12', rebirthAt: first.observedAt },
    at + 1,
    { old },
  )
  for (const command of answerReset(edit.commands, null)) apply(data, command, at + 2)
  expect(timeline(data, at + 2).points.map((p) => p.level)).toEqual(['1', '12'])
  expect(data.observations[0].revisions?.[0]?.row).toEqual(old)
})

it('选择补齐同刻记录的缺项时，保留原转生时间，不给舍弃的草稿时间另开轮', () => {
  const data = blank()
  const original = { ...first, rebirthAt: '2026-12-02T08:00' }
  for (const command of answerReset(prepareSave(data, original, at).commands, null))
    apply(data, command, at)
  const retry = { ...first, rebirthAt: '2026-12-02T09:30', experiencePerMinute: '20' }
  const choice = prepareSave(data, retry, at + 1)
  expect(choice.peers).toHaveLength(1)
  const supplement = prepareSave(data, retry, at + 1, { matchId: choice.peers[0].id })
  expect(supplement.question).toBeUndefined()
  expect(supplement.commands).toHaveLength(1)
  for (const command of supplement.commands) apply(data, command, at + 1)
  expect(data.events).toHaveLength(1)
  expect(data.observations[0].calculatorReading).toMatchObject({
    rebirthAt: original.rebirthAt,
    experiencePerMinute: '20',
  })
  const retryWithSeconds = prepareSave(
    data,
    { ...original, rebirthAt: original.rebirthAt + ':00' },
    at + 2,
  )
  expect(retryWithSeconds.peers).toHaveLength(0)
  expect(retryWithSeconds.commands).toHaveLength(1)
})

it.each([false, true])(
  '记录页纠正 1 级后再从计算器修正，不沿用已撤回的隐式转生，完整算表 %s',
  (full) => {
    const zone = 'Asia/Shanghai'
    const data = blank()
    const one = {
      ...first,
      level: '1',
      experiencePerMinute: '100',
      experienceUnit: 'M',
      ...(full
        ? Object.fromEntries(
            ['attack', 'bonus', 'exp', 'crit', 'other'].map((k) => ['current.' + k, '300']),
          )
        : {}),
    }
    const plan = prepareSave(data, one, at)
    for (const cmd of answerReset(plan.commands, null)) apply(data, cmd, at)
    const edit = data.observations[0]
    expect(!!edit.calculator).toBe(full)
    const corrected = buildFact({
      fields: { ...editFields(edit, zone), level: '10' },
      kind: 'observation',
      zone,
      now: at + 1,
      id: edit.id,
      edit,
    })
    apply(data, { type: 'put', fact: corrected }, at + 1)
    const old = data.observations[0]
    const f = fromObservation(old)
    const change = prepareSave(data, { ...f, level: '11' }, at + 2, { old })
    expect(change.question).toBeUndefined()
    expect(change.commands).toHaveLength(1)
    apply(data, change.commands[0], at + 2)
    expect(data.events).toHaveLength(0)
    expect(data.observations[0].revisions?.[0].row).toEqual(edit)
    expect(data.observations[0].calculatorReading).toEqual({
      experiencePerMinute: '100',
      experienceUnit: 'M',
    })
    if (full) expect(data.observations[0].observedPanel?.attack).toBe('300')
    // The player can still enter a different, explicit start.
    const now = data.observations[0]
    const next = prepareSave(
      data,
      { ...fromObservation(now), rebirthAt: '2026-12-02T09:30' },
      at + 3,
      { old: now },
    )
    expect(next.commands).toHaveLength(2)
  },
)

it('修正带有转生起点的实测时，不能把时间修正变成第二次转生', () => {
  const data = blank()
  const f = { ...first, rebirthAt: '2026-12-02T09:00' }
  for (const command of answerReset(prepareSave(data, f, at).commands, null))
    apply(data, command, at)
  const old = data.observations[0]
  for (const rebirthAt of ['2026-12-02T09:30', '2026-12-02T08:30', '']) {
    expect(() =>
      prepareSave(data, { ...fromObservation(old), rebirthAt }, at + 1, { old }),
    ).toThrow(/记录.*转生/)
  }
  const edit = prepareSave(
    data,
    { ...f, rebirthAt: f.rebirthAt + ':00', level: '11' },
    at + 1,
    { old },
  )
  expect(edit.commands).toHaveLength(1)
  apply(data, edit.commands[0], at + 1)
  apply(data, { type: 'undo', id: old.id }, at + 2)
  expect(data.events).toHaveLength(1)
  expect(timeline(data, at + 2).current?.start).toBe(Date.parse(f.rebirthAt + '+08:00'))
})
