import { expect, it } from 'vitest'
import { type Observation, type HistoryEvent } from '../../domain/history'
import { parseInstant } from '../../domain/historyTime'
import { buildRecord, initialDraft, type EditorRequest } from './recordForm'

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
it('改等级和备注保留源文件、面板、秘境与余额，估计不会写成实测', () => {
  const previous: Observation = {
    id: 'o',
    sequence: 2,
    source: 'txt_import',
    sourceFileId: 'src',
    sourceLine: 3,
    level: '2',
    time: parseInstant('2026-12-08 10:02', zone),
    observedRealm: '遗忘 IV',
    observedPanel: { exp: '22' },
    observedBalanceRaw: '0',
  }
  const request: EditorRequest = { kind: 'level', existing: previous }
  const draft = initialDraft(request, zone, now)
  expect(
    buildRecord(
      { ...draft, level: '1', note: '核对' },
      request,
      zone,
      'unused',
    ),
  ).toEqual({ ...previous, level: '1', note: '核对' })
})
it('独立旧转生仅修改转生前等级，保留实际结算与来源备注', () => {
  const previous: HistoryEvent = {
    id: 'old',
    type: 'rebirth',
    source: 'manual',
    time: parseInstant('2026-12-08 10:02', zone),
    sequence: 2,
    actualSettledPowerRaw: '0',
    note: '收益计算器确认的转生时间',
  }
  const request: EditorRequest = { kind: 'level', existing: previous }
  const draft = initialDraft(request, zone, now)
  expect(draft.note).toBe('')
  expect(
    buildRecord({ ...draft, finalLevel: '9,900级' }, request, zone, 'unused'),
  ).toEqual({ ...previous, confirmedFinalLevel: '9900' })
  expect(buildRecord(draft, request, zone, 'unused')).toEqual({
    ...previous,
    confirmedFinalLevel: null,
  })
})
it('夏令时回拨保留旧时刻，新增时须选用有效偏移', () => {
  const ny = 'America/New_York',
    time = parseInstant('2026-11-01T01:30:00-05:00', ny)
  const previous: Observation = {
    id: 'p',
    level: '500',
    source: 'manual',
    time,
    sequence: 4,
  }
  const request: EditorRequest = { kind: 'level', existing: previous }
  expect(
    buildRecord(initialDraft(request, ny, now), request, ny, 'unused'),
  ).toEqual(previous)
  const fresh: EditorRequest = { kind: 'level' }
  const draft = {
    ...initialDraft(fresh, ny, now),
    level: '600',
    instant: '2026-11-01T01:30',
  }
  expect(() => buildRecord(draft, fresh, ny, 'id')).toThrow(/重复/)
  expect(
    buildRecord({ ...draft, offset: '-05:00' }, fresh, ny, 'id').time.timestamp,
  ).toBe(time.timestamp)
  expect(() =>
    buildRecord({ ...draft, offset: '+08:00' }, fresh, ny, 'id'),
  ).toThrow(/时区/)
})
