import 'fake-indexeddb/auto'
import { expect, test } from 'vitest'
import { HistoryDatabase } from './db'
import { saveForecastCheck } from './forecastChecks'
import { exportBackup, previewRestore, restoreBackup } from './backup'
import { resetSlot } from './resetSlot'
import { checkId } from '../forecast/forecastCheck'

test('同一显示结果并发保存一次，备份往返、重复合并、无效备份和重置', async () => {
  const db = new HistoryDatabase('check-primary'),
    copy = new HistoryDatabase('check-copy')
  const draft = {
    originId: 'a',
    originAt: 0,
    originLevel: '2',
    issuedAt: 3600000,
    targetAt: 86400000,
    predictedLevel: '8',
    basis: 'observation',
    model: 'segment_average_v1',
  } as const
  try {
    await Promise.all(
      [1, 2].map((i) =>
        saveForecastCheck(db, draft, 0, () => draft.issuedAt + i),
      ),
    )
    const data = JSON.parse(await exportBackup(db))
    expect(data.forecastChecks).toHaveLength(1)
    expect(data.forecastChecks[0].id).toBe(checkId(draft))
    await restoreBackup(JSON.stringify(data), 'empty', copy)
    await restoreBackup(JSON.stringify(data), 'merge', copy)
    expect(await exportBackup(copy)).toBe(await exportBackup(db))
    const conflict = structuredClone(data)
    conflict.forecastChecks[0].savedAt += 10
    expect(
      (await previewRestore(JSON.stringify(conflict), 'merge', copy)).conflicts,
    ).toHaveLength(1)
    await expect(
      restoreBackup(JSON.stringify(conflict), 'merge', copy),
    ).rejects.toThrow(/冲突/)
    expect(await exportBackup(copy)).toBe(await exportBackup(db))
    data.forecastChecks[0].targetAt++
    await expect(
      previewRestore(JSON.stringify(data), 'merge', copy),
    ).rejects.toThrow()
    await resetSlot(copy)
    expect(await copy.forecastChecks.count()).toBe(0)
    await expect(
      saveForecastCheck(
        db,
        { ...draft, model: 'recent_theil_sen_v1' },
        0,
        () => draft.targetAt,
      ),
    ).rejects.toThrow()
  } finally {
    await db.delete()
    await copy.delete()
  }
})
