import 'fake-indexeddb/auto'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { HistoryRecord } from '../domain/history'
import { workbookExample } from '../domain/workbookScenario'
import { followPlan } from '../forecast/planFollowup'
import { runSchedule } from '../forecast/scheduleRun'
import { previewImport } from '../import/records'
import { exportBackup, previewRestore, restoreBackup } from './backup'
import { saveCalculatorObservation } from './calculator'
import { HistoryDatabase } from './db'
import { commitImport, deleteRecord, readHistory, saveRecord } from './history'
import { freezePlan } from './planTrials'
import { databaseName } from './slots'

const zone = 'Asia/Shanghai'
const day = 86400000
const anchor = Date.parse('2026-06-17T08:00:00+08:00')
const panel = { exp: '0', attack: '0', bonus: '0', crit: '0', other: '0' }
const calculatorReading = {
  ...workbookExample,
  level: '1200000',
  current: ['0', '0', '0', '0', '0'],
  rebirthAt: '2026-06-16T08:00',
  observedAt: '2026-06-17T08:00',
}
let source: HistoryDatabase
let target: HistoryDatabase

beforeEach(async () => {
  source = new HistoryDatabase(databaseName('1'))
  target = new HistoryDatabase('trial-merge-target')
  const initial = {
    source: 'manual',
    sequence: 0,
    time: { precision: 'second', timeZone: zone, timestamp: anchor - day },
  } as const
  const rows: HistoryRecord[] = [
    {
      ...initial,
      id: 'version',
      type: 'version_change',
      gameVersion: '测试版',
    },
    { ...initial, id: 'realm', type: 'realm_change', realmName: '遗忘 IV' },
    {
      ...initial,
      id: 'start',
      level: '1',
      observedPanel: panel,
      observedBalanceRaw: '0',
    },
  ]
  for (const [expectedRevision, row] of rows.entries())
    await saveRecord(
      row,
      {
        mode: 'create',
        position: 'last',
        asOf: anchor - day,
        expectedRevision,
      },
      source,
    )
  await restoreBackup(await exportBackup(source), 'empty', target)
})
afterEach(async () => {
  await Promise.all([source.delete(), target.delete()])
})

async function importLevels(
  database: HistoryDatabase,
  asOf: number,
  text = '2026.06.17\n07:00 1000000\n08:00 1200000',
) {
  const parsed = await previewImport(text, { format: 'txt', timeZone: zone })
  await commitImport(parsed, { asOf }, database)
}

async function freeze() {
  const history = await readHistory(source)
  const run = runSchedule(
    {
      history,
      revision: history.revision,
      slot: '1',
      asOf: anchor + 2000,
      zone,
      values: {},
      form: {
        mode: 'deadline',
        days: '1',
        overhead: '0',
        limited: false,
        open: '',
        close: '',
        fallback: '100',
        custom: '',
      },
    },
    () => false,
  )
  let result = run.next()
  while (!result.done) result = run.next()
  const draft = result.value.drafts!.find(
    (p) => p.draft.steps[0].offset === day,
  )!.draft
  const trial = await freezePlan(source, '1', draft, () => anchor + 3000)
  expect(followPlan(trial, history, anchor + 4000, '1').status).toBe('waiting')
  return trial
}

it.each(['TXT 获知时间不同', '计算器实测编号不同'])(
  '%s：预览指出冻结来源冲突，提交保持整个目标档原样',
  async (difference) => {
    if (difference === 'TXT 获知时间不同') {
      await importLevels(source, anchor + 1000)
      await importLevels(target, anchor + 2000)
    } else {
      for (const database of [source, target])
        await saveCalculatorObservation(
          calculatorReading,
          anchor + 1000,
          database,
        )
    }
    const trial = await freeze()
    const archive = await exportBackup(source)
    const before = await exportBackup(target)
    const preview = await previewRestore(archive, 'merge', target)
    expect(preview.conflicts).toContainEqual(expect.stringContaining(trial.id))
    await expect(restoreBackup(archive, 'merge', target)).rejects.toThrow(
      /冻结.*来源/,
    )
    expect(await exportBackup(target)).toBe(before)
  },
)

it('一致的来源保留冻结随访，重复合并保持幂等', async () => {
  for (const database of [source, target])
    await importLevels(database, anchor + 1000)
  const trial = await freeze()
  const archive = await exportBackup(source)
  await restoreBackup(archive, 'merge', target)
  expect(
    followPlan(trial, await readHistory(target), anchor + 4000, '1').status,
  ).toBe('waiting')
  expect(await previewRestore(archive, 'merge', target)).toMatchObject({
    conflicts: [],
    planTrials: 0,
  })
  await restoreBackup(archive, 'merge', target)
  expect(await exportBackup(target)).toBe(archive)
})

it('一条来源已删除时仍须保护同单另一条 TXT 来源的原始获知时间', async () => {
  await importLevels(source, anchor + 1000)
  await importLevels(target, anchor + 5000, '2026.06.17\n08:00 1200000')
  const trial = await freeze()
  const history = await readHistory(source)
  const previous = history.observations.find((o) => o.level === '1000000')!
  expect(trial.sources.map((s) => s.id)).toContain(previous.id)
  await deleteRecord(previous.id, history.revision, source, anchor + 4000)
  const archive = await exportBackup(source)
  const before = await exportBackup(target)
  expect(
    (await previewRestore(archive, 'merge', target)).conflicts,
  ).toContainEqual(expect.stringContaining(trial.anchorId))
  await expect(restoreBackup(archive, 'merge', target)).rejects.toThrow(
    /冻结.*来源/,
  )
  expect(await exportBackup(target)).toBe(before)
})

it('两机都已删除的计算器观测，仍须按冻结时的编号重建', async () => {
  for (const database of [source, target])
    await saveCalculatorObservation(calculatorReading, anchor + 1000, database)
  await restoreBackup(await exportBackup(source), 'merge', target)
  const trial = await freeze()
  for (const database of [source, target]) {
    const history = await readHistory(database)
    const observed = history.observations.find((o) => o.calculator)!
    await deleteRecord(observed.id, history.revision, database, anchor + 4000)
  }
  const archive = await exportBackup(source)
  const before = await exportBackup(target)
  expect(
    (await previewRestore(archive, 'merge', target)).conflicts,
  ).toContainEqual(expect.stringContaining(trial.anchorId))
  await expect(restoreBackup(archive, 'merge', target)).rejects.toThrow(
    /冻结.*来源/,
  )
  expect(await exportBackup(target)).toBe(before)
})

it.each(['撤回', '修订'])(
  '原备份来源%s后仍可原样恢复与合并，保留变更前的随访',
  async (edit) => {
    await importLevels(source, anchor + 1000)
    const trial = await freeze()
    const { revision, observations } = await readHistory(source)
    if (edit === '撤回')
      await deleteRecord(trial.anchorId, revision, source, anchor + 4000)
    else {
      const row = observations.find((o) => o.id === trial.anchorId)!
      await saveRecord(
        { ...row, note: '重新核对' },
        {
          mode: 'edit',
          position: 'keep',
          expectedRevision: revision,
          asOf: anchor + 4000,
        },
        source,
      )
    }
    const archive = await exportBackup(source)
    const blank = new HistoryDatabase('trial-merge-empty')
    try {
      await restoreBackup(archive, 'empty', blank)
      await restoreBackup(archive, 'merge', target)
      for (const database of [blank, target]) {
        const history = await readHistory(database)
        expect(history.planTrials).toEqual([trial])
        expect(followPlan(trial, history, anchor + 3500, '1').status).toBe(
          'waiting',
        )
        expect(followPlan(trial, history, anchor + 5000, '1').status).toBe(
          'missing',
        )
      }
    } finally {
      await blank.delete()
    }
  },
)
