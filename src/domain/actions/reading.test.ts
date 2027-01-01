import { describe, expect, it } from 'vitest'
import { apply, preview } from '../actions'
import { decodeBackup, encodeBackup } from '../archive'
import { blank, type Observation } from '../model'
import { parseLocal } from '../time'

const base = '2026-12-01T10:00:00'
const time = parseLocal(base)
const saved = time.timestamp + 3600000
const digest = 'a'.repeat(64)
function shot(id: string, hash = digest, stamp = base, level = '1'): Observation {
  return {
    id,
    level,
    time: parseLocal(stamp),
    source: 'screenshot',
    sequence: 0,
    screenshotText:
      'SHA-256 ' +
      hash +
      '\n截图 ' +
      id +
      '.png\n时间取自选图时间 ' +
      stamp.replace('T', ' ') +
      ' Asia/Shanghai\n等级 ' +
      level,
  }
}
const put = (fact: Observation, matchId?: string | null) => ({
  type: 'put' as const,
  fact,
  matchId,
})

describe('战斗截图的重复提交', () => {
  it('无文件时间时，改名并在另一分钟重选同图不会再开轮', () => {
    const data = blank()
    apply(data, put(shot('A')), saved)
    const next = put(shot('retry', digest, '2026-12-01T10:01:00'))
    expect(preview(data, next, saved + 1)).toMatchObject({ skipped: 1, ids: ['A'] })
    expect(apply(data, next, saved + 1)).toMatchObject({ skipped: 1, ids: ['A'] })
    expect(data.observations).toHaveLength(1)
    expect(data.observations[0].time).toEqual(time)
    expect(data.observations[0].revisions).toBeUndefined()
  })

  it('无时间图重选时只补充缺项，保留最初的观测时刻及已核对字段', () => {
    const data = blank()
    apply(data, put({ ...shot('A'), playerName: '原名' }), saved)
    const retry = {
      ...shot('retry', digest, '2026-12-01T10:01:00'),
      playerId: '001',
      playerName: '新名',
    }
    expect(apply(data, put(retry), saved + 1)).toMatchObject({ updated: 1, ids: ['A'] })
    expect(data.observations).toMatchObject([{ playerName: '原名', playerId: '001', time }])
    expect(() => apply(data, put({ ...retry, playerId: '002' }), saved + 2)).toThrow(/玩家 ID/)
  })

  it.each([{ level: '2' }, { time: parseLocal('2026-12-01T10:05:00') }])(
    '修订 %j 后重复原图不会恢复旧记录',
    (edit) => {
      const data = blank()
      apply(data, put(shot('A')), saved)
      apply(data, put({ ...data.observations[0], ...edit }), saved + 1)
      const before = structuredClone(data)
      expect(() => apply(data, put(shot('retry')), saved + 2)).toThrow(/截图.*修订/)
      expect(data).toEqual(before)
    },
  )

  it('删除过的截图不能被新编号、选图时间或独立保存绕过', () => {
    const data = blank()
    apply(data, put(shot('A')), saved)
    apply(data, { type: 'delete', id: 'A' }, saved + 1)
    const before = structuredClone(data)
    const next = put(shot('retry', digest, '2026-12-01T10:01:00'), null)
    expect(() => apply(data, next, saved + 2)).toThrow(/截图.*删除/)
    expect(data).toEqual(before)
  })

  it.each([false, true])(
    '兼容导出 %s 后仍记得补录的旧截图，删除证据不影响其他档位',
    async (legacy) => {
      const data = blank()
      const old = shot('B', 'b'.repeat(64))
      apply(data, put(shot('A')), saved)
      apply(data, put(old, 'A'), saved + 1)
      apply(data, put(shot('C', 'c'.repeat(64)), 'A'), saved + 2)
      apply(data, { type: 'delete', id: 'A' }, saved + 3)
      const copy = await decodeBackup(encodeBackup(data, legacy))
      expect(copy.deletions).toEqual(data.deletions)
      const retry = put({ ...old, id: 'retry' })
      expect(() => apply(copy, retry, saved + 4)).toThrow(/截图.*删除/)
      expect(apply(blank(), retry, saved + 4).added).toBe(1)
    },
  )

  it('旧版只有摘要编号的删除记录也保留去重依据', () => {
    const data = blank()
    data.deletions.push({
      id: 'screenshot:' + digest + ':upload:1',
      kind: 'observation',
      source: 'screenshot',
    })
    expect(() => apply(data, put(shot('retry')), saved)).toThrow(/截图.*删除/)
    expect(data.observations).toHaveLength(0)
  })

  it('重新选择旧版同摘要截图时认出原编号，非同图的同刻 1 级仍可独立保存', () => {
    const data = blank()
    const id = 'screenshot:' + digest + ':upload:1'
    apply(data, put({ ...shot(id), screenshotText: '旧图\n上传时间 · ' + base }), saved)
    expect(apply(data, put(shot('retry')), saved + 1)).toMatchObject({ skipped: 1, ids: [id] })
    expect(apply(data, put(shot('B', 'b'.repeat(64)), null), saved + 2).added).toBe(1)
  })

  it('玩家明确改过时间时，以确认的实际时刻核对，不用选图时间代替', () => {
    const data = blank()
    apply(data, put({ ...shot('A'), time: parseLocal('2026-12-01T09:05:00') }), saved)
    expect(apply(data, put(shot('retry')), saved + 1).added).toEqual(1)
  })
})

describe('将战斗和属性截图补充到已有实测', () => {
  const panel = (text: string) => ({
    calculatorReading: {},
    observedPanel: { attack: '28' },
    attributeOcr: { attack: { text, value: '28' } },
  })
  it('不同图的新证据跟随当前数值，旧证据留在修订，重复补录不产生多余修订', () => {
    const data = blank()
    const first = { ...shot('A'), ...panel('原图攻击') }
    const next = { ...shot('B', 'b'.repeat(64)), ...panel('新图攻击'), playerId: '001' }
    apply(data, put(first), saved)
    expect(apply(data, put(next, 'A'), saved + 1)).toMatchObject({ updated: 1 })
    expect(data.observations[0]).toMatchObject({
      id: first.id,
      playerId: next.playerId,
      screenshotText: first.screenshotText,
      battleScreenshotText: next.screenshotText,
      attributeOcr: next.attributeOcr,
      revisions: [
        { row: { screenshotText: first.screenshotText, attributeOcr: first.attributeOcr } },
      ],
    })
    expect(apply(data, put({ ...next, id: 'C' }), saved + 2).skipped).toBe(1)
    expect(data.observations[0].revisions).toHaveLength(1)
  })

  it('只补充同值的新属性凭据也保留两次原文', () => {
    const data = blank()
    const first = { ...shot('A'), ...panel('原图攻击') }
    apply(data, put(first), saved)
    const next = { ...shot('B'), ...panel('新图攻击') }
    expect(apply(data, put(next, 'A'), saved + 1).updated).toBe(1)
    expect(data.observations[0].attributeOcr).toEqual(next.attributeOcr)
    expect(data.observations[0].revisions?.[0].row).toMatchObject({
      attributeOcr: first.attributeOcr,
    })
  })

  it('补齐完整计算器时保留原有面板，不从快照推造额外面板读数', () => {
    const data = blank()
    const initial = { ...shot('A'), ...panel('原图攻击') }
    const calculator = {
      level: '1',
      observedAt: base,
      rebirthAt: base,
      experiencePerMinute: '5',
      experienceUnit: 'M' as const,
      current: ['10', '28', '1', '2', '3'],
      targets: ['', '', '', ''],
    }
    apply(data, put(initial), saved)
    apply(data, put({ ...shot('B'), calculator }, 'A'), saved + 1)
    expect(data.observations[0].calculator).toEqual(calculator)
    expect(data.observations[0].observedPanel).toEqual(initial.observedPanel)
  })
})

it('截图短间隔不拦截保存，手填仍提醒，截图下降仍核对', () => {
  const data = blank()
  apply(data, put(shot('a', digest, base, '10')), saved)
  const next = shot('b', 'b'.repeat(64), '2026-12-01T10:01:00', '11')
  const manual: Observation = {
    id: 'manual',
    level: '11',
    source: 'manual',
    time: next.time,
    sequence: 0,
  }
  expect(preview(data, put(manual), saved).warnings.join()).toContain('10 分钟')
  expect(
    preview(data, put({ ...manual, battleScreenshotText: next.screenshotText }), saved)
      .warnings,
  ).toEqual([])
  expect(preview(data, put({ ...next, level: '9' }), saved).warnings.join()).toContain('下降')
  expect(preview(data, put(next), saved).warnings).toEqual([])
  expect(apply(data, put(next), saved).added).toBe(1)
  expect(data.observations.at(-1)?.time).toEqual(next.time)
})
