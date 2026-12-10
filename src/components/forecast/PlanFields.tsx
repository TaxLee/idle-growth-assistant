import { useWorkspace } from '../../app/useWorkspace'
import { combatFields } from '../../domain/attributeBudget'
import { planTargets } from '../../forecast/planInputs'
import { panelFields, type AttributePanel } from '../../domain/history'
import { attributeNames } from '../../domain/workbookScenario'

export function PlanGoalFields({ panel }: { panel?: AttributePanel }) {
  const { values, write } = useWorkspace()
  const {
    common,
    individual: separate,
    fields,
    manual,
    hasCalculator,
    lowest,
  } = planTargets(values, panel)
  const labels = Object.fromEntries(
    panelFields.map((k, i) => [k, attributeNames[i]]),
  )
  return (
    <>
      <p>
        {manual
          ? '使用本档自定目标。'
          : hasCalculator
            ? '跟随计算器目标，留空的属性保持原值。'
            : lowest !== undefined
              ? '建议先把三维最低项提高 1 点。'
              : '可在计算器设置目标，或在这里填写。'}
      </p>
      {!separate ? (
        <label>
          三维共同目标
          <input
            value={common}
            inputMode="numeric"
            placeholder="输入每项想达到的点数"
            onChange={(e) => write({ 'plan.common': e.target.value })}
          />
        </label>
      ) : (
        <div className="grid gap-x-4 sm:grid-cols-3">
          {combatFields.map((k, i) => (
            <label key={k}>
              {labels[k]}目标
              <input
                inputMode="numeric"
                value={fields[i]}
                placeholder="保持原值"
                onChange={(e) =>
                  write({
                    'plan.individual': '1',
                    [`plan.${k}`]: e.target.value,
                  })
                }
              />
            </label>
          ))}
        </div>
      )}
      <label className="check">
        <input
          type="checkbox"
          checked={separate}
          onChange={(e) =>
            write({
              'plan.individual': e.target.checked ? '1' : '0',
              ...(!e.target.checked && {
                'plan.common': common || fields.find(Boolean) || '',
              }),
            })
          }
        />
        逐项设置目标
      </label>
      {manual && (
        <button
          type="button"
          className="secondary"
          onClick={() =>
            write({
              'plan.individual': null,
              'plan.common': null,
              'plan.attack': null,
              'plan.crit': null,
              'plan.bonus': null,
            })
          }
        >
          恢复计算器目标
        </button>
      )}
    </>
  )
}
export function PlanAssumptions() {
  const { values, write } = useWorkspace()
  const payout = values['plan.payout'] ?? 'cube',
    priority = values['plan.policy'] === 'priority'
  return (
    <details>
      <summary>费用、配点与结算</summary>
      <p>按计算器工作簿估算购买费用。</p>
      <label>
        配点顺序
        <select
          value={priority ? 'priority' : 'stats'}
          onChange={(e) => write({ 'plan.policy': e.target.value })}
        >
          <option value="stats">只升三维</option>
          <option value="priority">先升指定经验、其他项，再升三维</option>
        </select>
      </label>
      {priority && (
        <>
          <label>
            经验先加到
            <input
              inputMode="decimal"
              placeholder="留空保持"
              value={values['plan.exp'] ?? ''}
              onChange={(e) => write({ 'plan.exp': e.target.value })}
            />
          </label>
          <label>
            其他额外项先加到
            <input
              inputMode="numeric"
              placeholder="留空保持"
              value={values['plan.other'] ?? ''}
              onChange={(e) => write({ 'plan.other': e.target.value })}
            />
          </label>
        </>
      )}
      <label>
        结算方式
        <select
          value={payout === 'unknown' ? 'unknown' : 'cube'}
          onChange={(e) => write({ 'plan.payout': e.target.value })}
        >
          <option value="cube">按等级立方估算</option>
          <option value="unknown">仅计算资金缺口</option>
        </select>
      </label>
    </details>
  )
}
