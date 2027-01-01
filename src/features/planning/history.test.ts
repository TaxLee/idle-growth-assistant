import { expect, test } from 'vitest'
import source from '../../../fixtures/level_history_2026.txt?raw'
import { ledger } from '../../domain/ledger'
import { blank } from '../../domain/model'
import { planBudget, rounds, schedule } from '../../domain/planner'
import { parseText } from '../../domain/text'
import { DAY, ZONE } from '../../domain/time'
import { confirmedRealm, timeline } from '../../domain/timeline'
import { goalsFor, planInput, roundInput, scheduleInput } from './form'
import { assumptions } from './presentation'

test('真实历史明确截点，面板为演示条件，试算不写历史、余额、目标或冻结记录', async () => {
  const asOf = Date.parse('2026-12-08T10:02+08:00')
  const data = blank()
  data.observations = (await parseText(source, 'txt', ZONE)).rows
  data.events = [confirmedRealm()]
  const before = structuredClone(data)
  const line = timeline(data, asOf)
  expect(line.points).toHaveLength(335)
  expect(line.latest?.level).toBe('12904900')
  const books = ledger(data, asOf)
  const draft = { common: '19000', policy: 'stats', objective: 'target' }
  const calc = { 'current.attack': '16200', 'current.bonus': '16200', 'current.crit': '16200' }
  const goals = goalsFor(draft, calc, books.panel)
  const options = assumptions(draft, books, data)
  const budget = planBudget(line, { ...planInput(goals, books.balance), ...options })
  expect(budget).toMatchObject({ cost: 3911651528400000000000n, level: 15756269n })
  expect(budget.early[0]).toMatchObject({
    required: '1762515372095351000000',
    minimum: '12079371',
  })
  const compare = rounds(line, roundInput({}, '14000000', budget.gap))
  expect(compare.rows[0].level).toBe('14000000')
  for (const days of [7, 30, 90, 366]) {
    const request = scheduleInput(
      goals,
      {
        ...draft,
        horizonPreset: 'custom',
        customDays: String(days),
        intervals: days === 7 ? '3+4' : '3+5+6',
      },
      ZONE,
    )
    const result = schedule(line, { ...request, ...options })
    expect(result.deadline).toBe(asOf + days * DAY)
    expect(result.alternatives.find((c) => c.title === '自定日程')?.offsets.at(-1)).toBe(
      (days === 7 ? 7 : 14) * DAY,
    )
    expect(result.evaluated).toBeLessThanOrEqual(768)
  }
  expect(data).toEqual(before)
})

test('只向配对日程发送可重放的事实、修订、删除、余额和时区，不复制整份旧档', () => {
  const data = blank()
  data.validationRuns = Array.from({ length: 256 }, (_, i) => ({
    id: 'run' + i,
    inputs: Array.from({ length: i + 1 }, (_, j) => ['s' + j, 0, j]),
  }))
  data.drafts.local = '仅留在当前页'
  const options = assumptions({ payout: 'paired' }, ledger(data, 1), data)
  expect(options.archive).toEqual({
    observations: data.observations,
    events: data.events,
    settings: data.settings,
    deletions: data.deletions,
    balances: data.balances,
  })
})
