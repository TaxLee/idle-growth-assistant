import { expect, it } from 'vitest'
import { apply } from '../../domain/actions'
import { blank } from '../../domain/model'
import { parseLocal } from '../../domain/time'
import { makeObservation } from './form'
import { prepareSave } from './save'
import { recoverDraft } from './prior'

const time = '2026-12-01T10:00:00'
const proof = 'a.png\n上传时间 · ' + time + '\n识别原文\n等级 10'
const legacy = (stamp: string) => JSON.stringify([stamp, proof, { playerId: '0042' }])

it.each(['2026-12-01T12:00:00', '2026-12-01 12:00:00', '2026-12-01T12:00:00.000'])(
  '旧草稿另填 %s 时，保留原文但不把旧图和旧玩家带入新实测',
  (observedAt) => {
    const draft = {
      level: '50',
      observedAt,
      'ocr.observation': legacy(time),
    }
    const result = recoverDraft(draft)
    expect(result).toEqual(draft)
    const row = makeObservation(result, 'new')
    expect(row.source).toBe('manual')
    expect(row.playerId).toBeUndefined()
  },
)

it('旧草稿未填完年份时，依已校验的截图表头恢复确认时刻', () => {
  const result = recoverDraft({
    level: '10',
    observedAt: time,
    'ocr.observation': legacy('002026-12-01T11:00:00'),
  })
  expect(result).toMatchObject({ screenshotText: proof, captureTime: time, playerId: '0042' })
})

it('无原始时间的同图在另一分钟重选，不得跳过截图却单独新增转生', () => {
  const data = blank()
  const now = parseLocal('2026-12-01T12:00:00').timestamp
  const fields = (observedAt: string) => ({
    level: '22',
    observedAt,
    screenshotText:
      'SHA-256 ' +
      'a'.repeat(64) +
      '\n截图 A.png\n时间取自选图时间 ' +
      observedAt.replace('T', ' ') +
      ' Asia/Shanghai\n等级 22',
  })
  apply(data, { type: 'put', fact: makeObservation(fields(time), 'A') }, now)
  const retry = { ...fields('2026-12-01T10:01:00'), rebirthAt: '2026-12-01T09:00:00' }
  expect(() => prepareSave(data, retry, now + 1)).toThrow(/截图.*时间/)
  expect(data.observations).toHaveLength(1)
  expect(data.events).toEqual([])
})
