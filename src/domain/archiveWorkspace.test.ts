import { expect, it } from 'vitest'
import { readFields } from '../app/drafts'
import { combine, decodeBackup, encodeBackup } from './archive'
import { blank } from './model'

it.each([
  ['level', '202', 'calculator', 'level'],
  ['target.attack', '33', 'calculator', 'target.attack'],
  ['prediction.level', '100', 'forecast', 'goal'],
  ['entry.level', '64', 'record', 'level'],
  ['filter.day', '2026-12-11', 'filter', 'day'],
  ['plan.common', '42', 'plan', 'common'],
  ['rounds.rate', '12', 'plan', 'rounds.rate'],
  ['guides.query', '转生', 'guides', 'query'],
  ['import.raw', '原文', 'import', 'raw'],
  ['overview.backupHint', 'dismissed', 'overview', 'backupHint'],
  ['overview.compareBase', 'cycle:first', 'curves', 'compareBase'],
])('合并时保留本档 %s 整组输入，包括主动清空的新版草稿', async (id, value, key, field) => {
  const legacy = await decodeBackup(
    encodeBackup({ ...blank(), workspace: [{ id, value }] }, true),
  )
  for (const raw of ['{}', JSON.stringify({ [field]: '909' })]) {
    const newer = { ...blank(), drafts: { [key]: raw } }
    const merged = combine(legacy, newer, 'merge')
    expect(merged.warnings.join(' ')).toMatch(/本档/)
    expect(merged.data.drafts).not.toHaveProperty(key)
    expect(merged.data.workspace).toEqual(legacy.workspace)
    expect(readFields(merged.data, key)[field]).toBe(value)
    const reverse = combine(newer, legacy, 'merge')
    expect(reverse.warnings.join(' ')).toMatch(/本档/)
    expect(reverse.data.drafts).toEqual(newer.drafts)
    expect(readFields(reverse.data, key)).toEqual(JSON.parse(raw))
    expect(combine(merged.data, newer, 'merge').data).toEqual(merged.data)
  }
})

it('独立表单仍可合并，外来旧值与其新版主动清空标记一起保留', () => {
  const local = blank()
  local.workspace = [
    { id: 'level', value: '100' },
    { id: 'overview.tutorial', value: 'done' },
    { id: 'overview.settlementEvent', value: 'one' },
    { id: 'overview.settlementAmount', value: '21' },
  ]
  const other = blank()
  other.workspace = [{ id: 'guides.query', value: '历史' }]
  other.drafts = {
    guides: '{}',
    forecast: '{"goal":"500"}',
    curves: '{"scope":"all"}',
    'settlement.one': '{}',
    'settlement.two': '{"amount":"6"}',
  }
  const { data, warnings } = combine(local, other, 'merge')
  expect(data.workspace).toEqual([...local.workspace, ...other.workspace])
  expect(data.drafts).toEqual({
    guides: '{}',
    forecast: '{"goal":"500"}',
    curves: '{"scope":"all"}',
    'settlement.two': '{"amount":"6"}',
  })
  expect(warnings.join(' ')).toMatch(/本档/)
  expect(readFields(data, 'guides')).toEqual({})
  expect(combine(data, other, 'merge').data).toEqual(data)
})

function device(prefix: string) {
  const data = blank()
  const time = {
    timestamp: Date.UTC(2026, 0, 1),
    precision: 'minute' as const,
    timeZone: 'Asia/Shanghai',
  }
  data.observations.push({
    id: prefix + ':obs',
    source: 'manual',
    sequence: 2,
    level: '500',
    time: { ...time, timestamp: time.timestamp + 1800000 },
    calculatorReading: { rebirthAt: '2026-01-01T08:00' },
  })
  data.events.push({
    id: prefix + '.reset',
    source: 'manual',
    type: 'rebirth',
    sequence: 2,
    time,
    note: '收益计算器确认的转生时间',
  })
  return data
}

it('计算器别名同步到新版选轮、筛选、插入位置、编辑、补记和交易，保留文本、时间和未知字段', async () => {
  const local = device('here')
  const other = device('there')
  other.drafts = {
    curves: JSON.stringify({
      compareRounds: '["cycle:there.reset","cycle:there:obs","cycle:untouched"]',
      compareBase: 'cycle:there.reset',
    }),
    filter: '{"cycle":"cycle:there:obs"}',
    overview: '{"settlementEvent":"there.reset"}',
    record:
      '{"order":"before:there:obs","note":"there:obs","reset":"there:obs","position":"there:obs"}',
    'record-edit:there:obs': '{"level":"30","note":"there:obs","recordRevision":"2"}',
    'record-repair:there:obs': '{"order":"before:there:obs","recordRevision":"2"}',
    'settlement.there.reset': '{"amount":"42"}',
    'ledger.rebirth.edit.there.reset':
      '{"id":"there.reset","startId":"there:obs","revision":"1"}',
    'ledger.upgrade.new.["there.reset","30"]':
      '{"id":"pending","rebirthId":"there.reset","measurementId":"there:obs","note":"there:obs","revision":"1"}',
    calculatorEdit: JSON.stringify({
      editId: 'there:obs',
      editVersion: '["there:obs",2,"500",1767227400000,null,null,null]',
    }),
    import: ' { "raw": "there:obs" } ',
    other: '{unfinished',
  }
  const before = structuredClone(other)
  const { data } = combine(local, other, 'merge')
  expect(readFields(data, 'curves')).toEqual({
    compareRounds: '["cycle:here.reset","cycle:here:obs","cycle:untouched"]',
    compareBase: 'cycle:here.reset',
  })
  expect(readFields(data, 'filter').cycle).toBe('cycle:here:obs')
  expect(readFields(data, 'overview').settlementEvent).toBe('here.reset')
  expect(readFields(data, 'record')).toEqual({
    order: 'before:here:obs',
    note: 'there:obs',
    reset: 'here:obs',
    position: 'here:obs',
  })
  expect(readFields(data, 'record-edit:here:obs')).toMatchObject({
    level: '30',
    note: 'there:obs',
  })
  expect(readFields(data, 'record-repair:here:obs').order).toBe('before:here:obs')
  expect(readFields(data, 'settlement.here.reset')).toEqual({ amount: '42' })
  expect(readFields(data, 'ledger.rebirth.edit.here.reset')).toMatchObject({
    id: 'here.reset',
    startId: 'here:obs',
  })
  expect(readFields(data, 'ledger.upgrade.new.["here.reset","30"]')).toMatchObject({
    id: 'pending',
    rebirthId: 'here.reset',
    measurementId: 'here:obs',
    note: 'there:obs',
  })
  expect(readFields(data, 'calculatorEdit')).toEqual({
    editId: 'here:obs',
    editVersion: '["here:obs",2,"500",1767227400000,null,null,null]',
  })
  expect(data.drafts.import).toBe(other.drafts.import)
  expect(data.drafts.other).toBe(other.drafts.other)
  expect(Object.keys(data.drafts)).toHaveLength(Object.keys(other.drafts).length)
  expect(other).toEqual(before)
  expect(await decodeBackup(encodeBackup(data))).toEqual(data)
  expect(combine(data, other, 'merge').data).toEqual(data)
})

it('别名合并后以本档同一目标的草稿为准，两个外来输入若指向同一目标则停止', () => {
  const local = device('here')
  const other = device('there')
  const key = 'record-edit:here:obs'
  local.drafts[key] = '{}'
  other.drafts['record-edit:there:obs'] = '{"note":"外来"}'
  const { data, warnings } = combine(local, other, 'merge')
  expect(data.drafts).toEqual(local.drafts)
  expect(warnings.join(' ')).toMatch(/本档/)
  other.drafts[key] = '{"note":"冲突"}'
  expect(() => combine(device('here'), other, 'merge')).toThrow(/草稿/)
})

it('两份旧工作区只能保留一笔到账草稿，不能合并不同转生事件或把孤立金额拼到另一笔', () => {
  const local = blank()
  local.workspace = [
    { id: 'overview.settlementEvent', value: 'local' },
    { id: 'overview.settlementAmount', value: '100' },
  ]
  for (const workspace of [
    [
      { id: 'overview.settlementEvent', value: 'remote' },
      { id: 'overview.settlementUnit', value: 'AA' },
    ],
    [{ id: 'overview.settlementUnit', value: 'AA' }],
  ]) {
    const plan = combine(local, { ...blank(), workspace }, 'merge')
    expect(plan.data).toEqual(local)
    expect(plan.warnings.join(' ')).toMatch(/本档/)
  }
})
