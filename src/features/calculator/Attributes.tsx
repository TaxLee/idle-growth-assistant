import { Fragment, useLayoutEffect, useRef, type ReactNode } from 'react'
import { attributes, type Attribute, type Panel } from '../../domain/model'
import { formatPower, grouped } from '../../domain/power'
import { quote, recommendedExperience } from '../../domain/workbook'
import { Icon } from '../../ui/shared'
import { problem } from '../../app/files'
import { onCurrentChange, panelNumber, setExperience, type Editor } from './form'
import { experienceTarget, type Outcome } from './worksheet'

const names: Record<Attribute, string> = {
  exp: '经验',
  attack: '攻击力',
  bonus: '物理／法术加成',
  crit: '暴击伤害',
  other: '生命值',
}
const icons: Record<Attribute, string> = {
  exp: 'layers',
  attack: 'lightning-charge',
  bonus: 'flask',
  crit: 'stars',
  other: 'heart',
}

function rowPrice(name: Attribute, current: string, target: string) {
  try {
    const original = panelNumber(name, current)
    if (!target.trim()) return {}
    const price = quote(name, original || '0', target)
    return original ? { price } : {}
  } catch (error) {
    return { error: problem(error) }
  }
}

function Price({ row }: { row: ReturnType<typeof rowPrice> }) {
  if (row.error)
    return (
      <tr className="calc-price">
        <td colSpan={3} className="danger">
          {row.error}
        </td>
      </tr>
    )
  const { price } = row
  if (!price) return null
  return (
    <tr className="calc-price">
      <td colSpan={3}>
        <div className="row">
          <span>
            预计消耗 <strong>{formatPower(price.cost)}</strong> 神力
          </span>
          <span className="muted">
            {price.percent === undefined
              ? '原值为零，不计算涨幅'
              : '涨幅 +' + price.percent + '%'}
          </span>
        </div>
      </td>
    </tr>
  )
}

function suggestion(targets: Panel) {
  try {
    return recommendedExperience(targets)?.map(grouped).join('–')
  } catch {
    return
  }
}

type Props = {
  editor: Editor
  expanded?: boolean
  result: Outcome
  action?: ReactNode
  capture?: ReactNode
}
export function Attributes({
  editor: { fields: f, patch },
  action,
  capture,
  result,
  expanded,
}: Props) {
  const manual = result.scenario.experienceOverride !== undefined
  const targetExp = experienceTarget(f)
  const targets = {
    attack: f['target.attack'],
    bonus: f['target.bonus'],
    crit: f['target.crit'],
  }
  const range = suggestion(targets)
  const rows = attributes.map((key) => {
    const original = f['current.' + key] ?? ''
    const target = key === 'exp' ? targetExp : (f['target.' + key] ?? '')
    return { key, original, target, quote: rowPrice(key, original, target) }
  })
  const hasGoals = manual || rows.some((row) => row.target)
  const originals = rows.filter((row) => row.original.trim()).length
  const goals = rows.filter((row) => row.target.trim()).length
  const reveal = expanded || !!capture || rows.some((row) => row.quote.error)
  const disclosure = useRef<HTMLDetailsElement>(null)
  // Reveal errors without closing the editor as soon as an input becomes valid.
  useLayoutEffect(() => {
    if (reveal && disclosure.current) disclosure.current.open = true
  }, [reveal])
  return (
    <section id="attributes" aria-label="属性目标" className="card calc-attributes">
      {capture}
      <div className="calc-attributes-row">
        {action}
        <details className="calc-panel" ref={disclosure}>
          <summary>
            属性目标
            {(originals > 0 || goals > 0) && (
              <span className="small muted">
                原值 {originals}/5 · 目标 {goals}/5
              </span>
            )}
          </summary>
          <div className="calc-table">
            <table aria-label="五项属性原值和目标">
              <thead>
                <tr>
                  <th scope="col">属性</th>
                  <th scope="col">原值</th>
                  <th scope="col">目标</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ key, original, target, quote }, index) => {
                  return (
                    <Fragment key={key}>
                      <tr>
                        <th scope="row">
                          <Icon name={icons[key]} />
                          <span>{names[key]}</span>
                        </th>
                        <td>
                          <input
                            id={index === 0 ? 'calculator-attribute' : undefined}
                            autoComplete="off"
                            aria-label={names[key] + '原值'}
                            inputMode="numeric"
                            value={original}
                            onChange={(event) =>
                              patch(onCurrentChange(key, event.target.value))
                            }
                          />
                        </td>
                        <td>
                          <input
                            autoComplete="off"
                            aria-label={names[key] + '目标'}
                            inputMode={key === 'exp' ? 'decimal' : 'numeric'}
                            value={target}
                            onChange={(event) =>
                              patch(
                                key === 'exp'
                                  ? setExperience(event.target.value)
                                  : { ['target.' + key]: event.target.value },
                              )
                            }
                          />
                        </td>
                      </tr>
                      <Price row={quote} />
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
          {!!hasGoals && (
            <div className="calc-attribute-note small muted">
              <div className="row">
                {manual ? (
                  <button className="small" onClick={() => patch(setExperience())}>
                    <Icon name="link-45deg" />
                    跟随暴击伤害目标
                  </button>
                ) : (
                  <span>经验目标随暴击伤害目标 × 1.3 变化，可手填。</span>
                )}
                {range && <span>建议经验目标 {range}</span>}
              </div>
              {f['current.bonus'] && <span>物理／法术加成原值 × 1.25 为最终属性。</span>}
              {result.budget && (
                <span>
                  按收益表合计需要 {formatPower(result.budget.cost)} 理论神力，最低{' '}
                  {grouped(result.budget.level)} 级。
                </span>
              )}
            </div>
          )}
        </details>
      </div>
    </section>
  )
}
