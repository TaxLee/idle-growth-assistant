import { expect, test } from 'vitest'
import { workbookAttributeQuote } from '../domain/workbookScenario'
import { planFunding, planTargets } from './planInputs'
import type { WorkspaceData } from '../storage/workspace'

test('计算器逐项目标联动，自定其中一项后其余继续跟随；空白保持当前点数', () => {
  const panel = { attack: '101', bonus: '87', crit: '90' }
  const values: WorkspaceData = { 'target.attack': '118', 'target.crit': '103' }
  expect(planTargets(values, panel)).toMatchObject({
    manual: false,
    individual: true,
    goals: { attack: 118n, crit: 103n, bonus: 87n },
  })
  const edited: WorkspaceData = {
    ...values,
    'plan.individual': '1',
    'plan.attack': '199',
    'target.crit': '108',
  }
  expect(planTargets(edited, panel).goals).toEqual({
    attack: 199n,
    crit: 108n,
    bonus: 87n,
  })
  expect(planTargets({ 'target.crit': 'bad' }, panel).error).toBeTruthy()
  expect(planTargets({}, panel)).toMatchObject({
    lowest: 88n,
    goals: { attack: 88n, crit: 88n, bonus: 88n },
  })
})

test('只填一项时按其实际成本与已知资金计算，不凭空补其他项；有效先升项纳入总额', () => {
  const values = { 'target.attack': '22' }
  const cost = workbookAttributeQuote('20', '22', 1).cost
  expect(planFunding(values, { attack: '20' }, 1n)).toEqual({
    budget: cost,
    needed: cost - 1n,
  })
  expect(planFunding(values, {}, 1n)).toBeUndefined()
  expect(
    planFunding(
      { ...values, 'plan.policy': 'priority', 'plan.exp': '0.50' },
      { attack: '20' },
      1n,
    ),
  ).toBeUndefined()
  const extra = workbookAttributeQuote('0', '0.50', 0).cost
  expect(
    planFunding(
      { ...values, 'plan.policy': 'priority', 'plan.exp': '0.50' },
      { attack: '20', exp: '0' },
      1n,
    ),
  ).toEqual({ budget: cost + extra, needed: cost + extra - 1n })
  expect(planFunding(values, { attack: '30' }, 0n)).toEqual({
    budget: 0n,
    needed: 0n,
  })
})
