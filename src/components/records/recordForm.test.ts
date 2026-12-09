import { expect, it } from 'vitest'
import { knownRealmChange, type HistoryEvent } from '../../domain/history'
import { parseInstant } from '../../domain/historyTime'
import {
  buildRecord,
  initialDraft,
  kindOf,
  type EditorRequest,
} from './recordForm'

const zone = 'Asia/Shanghai',
  now = Date.parse('2026-12-08T02:02Z')

it('快捷录入以选定时区预填当地时间，并将中文等级和千分位转成精确正整数', () => {
  const request: EditorRequest = { kind: 'level' }
  const draft = initialDraft(request, zone, now)
  expect(draft.instant).toBe('2026-12-08T10:02')
  const record = buildRecord(
    { ...draft, level: '9,007,199,254,740,993级' },
    request,
    zone,
    'id',
  )
  expect(record).toEqual({
    id: 'id',
    sequence: 0,
    level: '9007199254740993',
    source: 'manual',
    time: { timestamp: now, timeZone: zone, precision: 'minute' },
  })
  expect(() =>
    buildRecord({ ...draft, level: '0' }, request, zone, 'id'),
  ).toThrow(/正整数/)
})
it('补记转生详情时带入 1 级记录的时刻，最终等级与实结都须明确填写', () => {
  const request: EditorRequest = {
    kind: 'rebirth',
    reset: {
      id: 'o',
      time: parseInstant('2026-12-08 10:02', zone),
      level: '1',
      source: 'manual',
      sequence: 4,
    },
  }
  const draft = initialDraft(request, zone, now)
  expect(draft.finalLevel).toBe('')
  expect(draft.amount).toBe('')
  const proposal = buildRecord(draft, request, zone, 'e')
  expect(proposal).not.toHaveProperty('actualSettledPowerRaw')
  expect(proposal).not.toHaveProperty('confirmedFinalLevel')
  expect(
    buildRecord(
      { ...draft, finalLevel: '100,000级', amount: '1.5 AA' },
      request,
      zone,
      'e',
    ),
  ).toMatchObject({
    confirmedFinalLevel: '100000',
    actualSettledPowerRaw: '1500000000000000000',
  })
})
it('仅知日期的变更不能自动补时分，编辑精度后保持来源与时区', () => {
  const previous = knownRealmChange(),
    request: EditorRequest = { kind: 'realm', existing: previous }
  const draft = initialDraft(request, 'UTC', now)
  expect(draft.dayOnly).toBe(true)
  expect(draft.instant).toBe('')
  expect(buildRecord(draft, request, 'UTC', 'unused')).toEqual(previous)
  expect(() =>
    buildRecord({ ...draft, dayOnly: false }, request, 'UTC', 'unused'),
  ).toThrow(/时间/)
  expect(
    buildRecord(
      { ...draft, dayOnly: false, instant: '2026-10-19T15:18' },
      request,
      'UTC',
      'unused',
    ),
  ).toMatchObject({
    source: 'confirmed_history',
    id: previous.id,
    time: {
      timeZone: zone,
      precision: 'minute',
      timestamp: Date.parse('2026-10-19T07:18Z'),
    },
  })
})
it('夏令时回拨时保留既有记录的精确时刻，新增时可显式选择有效偏移', () => {
  const ny = 'America/New_York',
    time = parseInstant('2026-11-01T01:30:00-05:00', ny)
  const previous: HistoryEvent = {
    id: 'version',
    source: 'manual',
    time,
    sequence: 4,
    type: 'version_change',
    gameVersion: '9',
  }
  const request = { kind: kindOf(previous), existing: previous }
  expect(
    buildRecord(initialDraft(request, ny, now), request, ny, 'unused'),
  ).toEqual(previous)
  const fresh: EditorRequest = { kind: 'upgrade' }
  const draft = {
    ...initialDraft(fresh, ny, now),
    name: '强化',
    instant: '2026-11-01T01:30',
  }
  expect(() => buildRecord(draft, fresh, ny, 'new')).toThrow(/重复/)
  expect(
    buildRecord({ ...draft, offset: '-05:00' }, fresh, ny, 'new').time,
  ).toMatchObject({ timestamp: time.timestamp })
  expect(() =>
    buildRecord({ ...draft, offset: '+08:00' }, fresh, ny, 'new'),
  ).toThrow(/时区/)
})
it('异能显示、秘境、版本、强化成本分别存储，零成本可精确往返', () => {
  const base = {
    id: 'evt',
    sequence: 4,
    source: 'manual' as const,
    time: parseInstant('2026-12-08 10:02', zone),
  }
  const events: HistoryEvent[] = [
    { ...base, type: 'realm_change', realmName: '遗忘 IV' },
    {
      ...base,
      type: 'talent_change',
      talentTier: 'IV',
      expBonusDisplay: '255%',
    },
    { ...base, type: 'version_change', gameVersion: '1.2' },
    { ...base, type: 'upgrade', upgradeName: '升级 A', costPowerRaw: '0' },
    {
      ...base,
      type: 'rebirth',
      confirmedFinalLevel: '1',
      actualSettledPowerRaw: '0',
    },
  ]
  for (const event of events) {
    const request = { kind: kindOf(event), existing: event }
    expect(
      buildRecord(initialDraft(request, zone, now), request, zone, 'unused'),
    ).toEqual(event)
  }
})

it('遗忘次元的阶段随等级保存，仅在阶段改变时分段，同名的异能数据保持独立', async () => {
  const { segmentCycles } = await import('../../domain/cycles')
  const { forgottenStages } = await import('../../domain/realms')
  expect(forgottenStages).toHaveLength(10)
  const request: EditorRequest = { kind: 'level' }
  const levels = ['异能I', '遗忘次元 · 异能 I', '虚无 V']
    .map((name, index) => {
      const draft = {
        ...initialDraft(request, zone, now + index * 3600000),
        level: String(index + 1),
        name,
      }
      return buildRecord(draft, request, zone, String(index))
    })
    .filter((r) => 'level' in r)
  const groups = segmentCycles(levels)
  expect(groups.segments.map((s) => [s.state, s.observations.length])).toEqual([
    [{ realmName: '遗忘次元 · 异能 I' }, 2],
    [{ realmName: '遗忘次元 · 虚无 V' }, 1],
  ])
})
