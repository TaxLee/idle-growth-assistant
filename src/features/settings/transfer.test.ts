import { describe, expect, it } from 'vitest'
import { blank, type Snapshot } from '../../domain/model'
import { diagnostics, sameSnapshot, verifiedJson } from './transfer'

const sample = (): Snapshot => ({
  generation: 3,
  revision: 42,
  slot: '1',
  data: {
    ...blank(),
    drafts: { calculator: '{"level":"9007199254740993"}' },
  },
})

describe('设置页操作绑定确认时的档位与草稿', () => {
  it('登记备份时间不使预览过期', () => {
    const base = sample()
    expect(sameSnapshot(base, { ...structuredClone(base), backedUpAt: 500 })).toBe(true)
  })
  it('换档、清档、编辑历史、改时区及只改草稿都会使预览过期', () => {
    const base = sample()
    for (const changed of [
      { ...base, slot: '3' as const },
      { ...base, generation: 4 },
      { ...base, revision: 43 },
      { ...base, data: { ...base.data, settings: { timeZone: 'UTC' } } },
      { ...base, data: { ...base.data, drafts: {} } },
      { ...base, data: { ...base.data, drafts: { calculator: '{}' } } },
    ])
      expect(sameSnapshot(base, changed)).toBe(false)
  })
})

describe('本机备份与兼容导出', () => {
  it('新版保留输入，兼容导出不写入新版草稿', async () => {
    const { data } = sample()
    expect(JSON.parse(await verifiedJson(data, false))).toMatchObject({
      schemaVersion: 15,
      drafts: data.drafts,
    })
    const legacy = JSON.parse(await verifiedJson(data, true))
    expect(legacy.schemaVersion).toBe(14)
    expect(legacy).not.toHaveProperty('drafts')
    expect(legacy).not.toHaveProperty('entries')
    expect(data.drafts).toEqual(sample().data.drafts)
  })
  it('来源摘要损坏时不能把表面上正常的 JSON 交给下载', async () => {
    const { data } = sample()
    data.sources.push({
      id: 'a'.repeat(64),
      timeZone: 'Asia/Shanghai',
      format: 'txt',
      rawText: '2026.12.01\n10:00 11',
    })
    await expect(verifiedJson(data, false)).rejects.toThrow(/摘要|原文/)
  })
  it('诊断文件不冒充备份且保留特殊值和字节范围', () => {
    const bytes = new Uint8Array([1, 2, 3, 4])
    const dump = JSON.parse(
      diagnostics({
        schemaVersion: 15,
        damaged: [9007199254740993n, NaN, -Infinity, bytes.subarray(1, 3)],
      }),
    )
    expect(dump.schemaVersion).toBeUndefined()
    expect(dump.data.damaged).toEqual([
      { type: 'bigint', value: '9007199254740993' },
      { type: 'number', value: 'NaN' },
      { type: 'number', value: '-Infinity' },
      { type: 'Uint8Array', bytes: [2, 3] },
    ])
  })
})

it('空档预览沿用已读入的文件，防止拷贝长档，单独调用恢复仍返回独立副本', async () => {
  const { planFor } = await import('./restore')
  const { combine } = await import('../../domain/archive')
  const expected = sample()
  const incoming = blank()
  incoming.observations.push({
    id: 'r',
    level: '123',
    source: 'manual',
    sequence: 1,
    time: { timestamp: 1234000, precision: 'second', timeZone: 'UTC' },
  })
  const result = planFor({ expected, incoming, name: '长档.json' }, 'empty')
  if ('error' in result) throw Error(result.error)
  expect(result.added).toBe(1)
  expect(result.warnings).toContain('恢复将替换本档已有的草稿。')
  expect(result.data).toBe(incoming)
  const copied = combine(expected.data, incoming, 'empty').data
  expect(copied.observations[0]).not.toBe(incoming.observations[0])
  expect(
    planFor(
      { expected: { ...expected, data: incoming }, incoming, name: '长档.json' },
      'empty',
    ),
  ).toEqual({ error: expect.stringContaining('空档') })
  const invalid = structuredClone(incoming)
  invalid.observations[0].level = '-50'
  expect(planFor({ expected, incoming: invalid, name: '损坏.json' }, 'empty')).toHaveProperty(
    'error',
  )
})
