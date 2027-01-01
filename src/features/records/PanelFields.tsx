import { useState } from 'react'
import { attributes, type Observation } from '../../domain/model'
import { powerUnits } from '../../domain/power'
import { fields as names } from '../../domain/workbook'
import type { FormFields } from './form'

interface Props {
  values: FormFields
  set: (name: string, value: string) => void
  edit?: Observation
  expanded: boolean
}

export function PanelFields({ values, set, edit, expanded }: Props) {
  const [open, toggle] = useState(expanded)
  return (
    <details open={open} onToggle={(e) => toggle(e.currentTarget.open)}>
      <summary>实测面板与余额（选填）</summary>
      <div className="stack">
        <p className="muted small">
          填写这次观测的属性原值和持有神力。未记录的项目留空，数值为零时填写 0。
        </p>
        <div className="grid">
          {attributes.map((key, i) => (
            <div key={key}>
              <label>
                {names[key]}原值
                <input
                  inputMode="numeric"
                  value={values['panel.' + key] ?? ''}
                  onChange={(e) => set('panel.' + key, e.target.value)}
                />
              </label>
              {edit?.calculator && (
                <p className="muted small">计算器快照 {edit.calculator.current[i]}</p>
              )}
            </div>
          ))}
        </div>
        <div className="grid">
          <label>
            持有神力
            <input
              inputMode="decimal"
              value={values.balance ?? ''}
              onChange={(e) => set('balance', e.target.value)}
            />
          </label>
          <label>
            持有神力单位
            <select
              value={values.balanceUnit ?? ''}
              onChange={(e) => set('balanceUnit', e.target.value)}
            >
              <option value="">原始值</option>
              {powerUnits.map((unit) => (
                <option key={unit}>{unit}</option>
              ))}
            </select>
          </label>
        </div>
        {edit?.calculator && (
          <p className="muted small">
            修改实测原值会保留当时的计算器快照。数值不一致时请先核对，再继续规划。
          </p>
        )}
      </div>
    </details>
  )
}
