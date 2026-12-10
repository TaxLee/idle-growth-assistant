import { Fragment, useState } from 'react'
import { wallTime } from '../domain/historyTime'
import { workbookZone } from '../domain/calculatorMeasurement'
import { AttributeScreenshot } from '../components/forecast/AttributeScreenshot'
import { parseLevel, powerFromLevel } from '../domain/power'
import { ObservationScreenshot } from '../components/forecast/ObservationScreenshot'
import { CalculatorHistory } from '../components/forecast/CalculatorHistory'
import {
  exampleFields,
  workbookInput,
} from '../components/forecast/workbookInput'
import { useWorkspace } from '../app/useWorkspace'
import {
  currentKeys,
  targetKeys,
  type WorkspaceData,
  type WorkspacePatch,
} from '../storage/workspace'
import {
  attributeNames,
  calculateWorkbookScenario,
  workbookBudget,
  workbookAttributeQuote,
  experienceExponents,
  experienceTarget,
  recommendedExperienceRange,
  type WorkbookScenario,
} from '../domain/workbookScenario'
import {
  formatScenarioPower,
  formatWorkbookDailyRate,
} from '../format/scenarioPower'

const timeFormat = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Etc/GMT-8',
  dateStyle: 'medium',
  timeStyle: 'short',
})
const rateFormat = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 3 })
const fieldClass =
  'mt-1 block min-h-11 w-full min-w-0 rounded-md border border-slate-700 bg-slate-950 px-2 text-base text-slate-100'
const panelClass =
  'min-w-0 rounded-xl border border-slate-800 bg-slate-900 p-4 sm:p-5'

function ScenarioResults({ input }: { input: WorkbookScenario }) {
  let result: ReturnType<typeof calculateWorkbookScenario>
  try {
    result = calculateWorkbookScenario(input)
  } catch (error) {
    // Budget and observed power remain meaningful independently of dates and ETA.
    let observed: bigint | undefined
    let budget: ReturnType<typeof workbookBudget> | undefined
    try {
      observed = powerFromLevel(parseLevel(input.level))
    } catch {
      /* Invalid level. */
    }
    try {
      budget = workbookBudget(input)
    } catch {
      /* Incomplete attribute targets. */
    }
    const missing = [
      input.level,
      input.rebirthAt,
      input.observedAt,
      input.experiencePerMinute,
      ...input.current,
      ...input.targets,
    ].some((value) => value === '')
    return (
      <>
        <p role="status" className={missing ? 'text-sm' : 'text-amber-200'}>
          {missing
            ? '补全表单后可估算达标时间。'
            : error instanceof RangeError
              ? error.message
              : '无法计算此情景。'}
        </p>
        <dl className="scenario-results wrap-anywhere">
          {observed !== undefined && (
            <>
              <dt>该等级的理论神力</dt>
              <dd>{formatScenarioPower(observed)}</dd>
            </>
          )}
          {budget && (
            <>
              <dt>属性目标所需理论神力</dt>
              <dd>{formatScenarioPower(budget.totalRaw)}</dd>
              <dt>属性达标至少需要的等级</dt>
              <dd>{budget.minimumLevel.toLocaleString('zh-CN')}</dd>
            </>
          )}
        </dl>
      </>
    )
  }
  const rates = [
    ['从转生到记录时的日均收益', result.currentPerDay],
    ['剩余时段日均', result.futurePerDay],
    ['全程日均', result.averagePerDay],
  ] as const
  return (
    <>
      <p className="text-sm text-slate-300">距目标还需</p>
      <p className="mt-1 text-3xl font-semibold tabular-nums text-sky-200">
        {result.reached
          ? '已达到'
          : result.remainingDays < 0.0005
            ? '不足 1 分钟'
            : `${rateFormat.format(result.remainingDays)} 天`}
      </p>
      <dl className="scenario-results">
        <dt>预计达成（北京时间）</dt>
        <dd>
          {result.reached
            ? '记录时已达到'
            : result.finishAt === null
              ? '超出日期范围'
              : timeFormat.format(result.finishAt)}
        </dd>
        <dt>{result.reached ? '本轮已用时间' : '本轮总用时'}</dt>
        <dd>{rateFormat.format(result.totalDays)} 天</dd>
        <dt>属性达标至少需要的等级</dt>
        <dd>{result.minimumLevel.toLocaleString('zh-CN')}</dd>
        {input.levelOverride !== undefined && (
          <>
            <dt>手填目标等级理论神力</dt>
            <dd>{formatScenarioPower(result.goalPowerRaw)}</dd>
          </>
        )}
        <dt>属性目标所需理论神力</dt>
        <dd>{formatScenarioPower(result.totalRaw)}</dd>
        <dt>该等级的理论神力</dt>
        <dd>{formatScenarioPower(result.powerRaw)}</dd>
        {rates.map(([label, value]) => (
          <div className="contents" key={label}>
            <dt>{label}</dt>
            <dd>{value === null ? '—' : formatWorkbookDailyRate(value)}</dd>
          </div>
        ))}
      </dl>
      <details className="mt-4 border-t border-slate-700 pt-2">
        <summary className="cursor-pointer py-2 text-sky-200">精确数值</summary>
        <dl className="scenario-results">
          <dt>合计原始神力</dt>
          <dd>{String(result.totalRaw)}</dd>
          <dt>换算出的目标等级（未取整）</dt>
          <dd>{rateFormat.format(result.targetContinuous)}</dd>
          <dt>当前物理加成换算值</dt>
          <dd>{rateFormat.format(result.physicalCurrent)}</dd>
          <dt>目标物理加成换算值</dt>
          <dd>{rateFormat.format(result.physicalTarget)}</dd>
        </dl>
      </details>
    </>
  )
}

function RowQuote({
  current,
  target,
  index,
}: {
  current: string
  target: string
  index: number
}) {
  if (!current || !target) return <>所需神力 — · 涨幅 —</>
  let quote: ReturnType<typeof workbookAttributeQuote>
  try {
    quote = workbookAttributeQuote(current, target, index)
  } catch (error) {
    return (
      <span className="text-amber-200">
        {error instanceof RangeError ? error.message : '请核对属性值。'}
      </span>
    )
  }
  return (
    <>
      所需神力 {formatScenarioPower(quote.cost)} ·{' '}
      {quote.percent === undefined
        ? '原值为零，无相对涨幅'
        : '涨幅 +' + quote.percent + '%'}
    </>
  )
}

export function CalculatorPage() {
  const personal = useWorkspace()
  const [example, setExample] = useState<WorkspaceData | null>(null)
  const values = example ?? personal.values
  function write(patch: WorkspacePatch) {
    if (example === null) {
      personal.write(patch)
      return
    }
    setExample((previous) => {
      const next = { ...previous }
      for (const key of Object.keys(patch) as (keyof WorkspaceData)[]) {
        const value = patch[key]
        if (value == null) delete next[key]
        else next[key] = value
      }
      return next
    })
  }
  const [readingScreenshot, setReadingScreenshot] = useState(false)
  const input = workbookInput(values)
  const suggested = recommendedExperienceRange(input.targets)
  const targets = [
    input.experienceOverride ?? experienceTarget(input.targets[2]),
    ...input.targets,
  ]
  function edit(
    key:
      | 'level'
      | 'experienceUnit'
      | 'experiencePerMinute'
      | 'rebirthAt'
      | 'observedAt',
    value: string,
  ) {
    write({ [key]: value })
  }
  return (
    <section aria-label="属性收益估算">
      <h1>神力属性计算器</h1>
      {example !== null && (
        <div role="status" className="flex items-center gap-3">
          <b>正在试算示例</b>
          <button className="calc-secondary" onClick={() => setExample(null)}>
            退出示例
          </button>
        </div>
      )}
      <div className="mt-5 grid items-start gap-4 md:grid-cols-[1.25fr_1fr]">
        <div className="grid min-w-0 gap-4">
          <section
            className={panelClass + ' mist-warm-panel'}
            aria-labelledby="observation-title"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 id="observation-title" className="font-semibold">
                观测与经验收益
              </h3>
              {example === null && (
                <ObservationScreenshot onBusy={setReadingScreenshot} />
              )}
            </div>
            <div className="grid grid-cols-2 gap-3 text-sm text-slate-300">
              <label className="col-span-2">
                观测等级
                <input
                  className={fieldClass}
                  inputMode="numeric"
                  value={input.level}
                  onChange={(e) => edit('level', e.target.value)}
                />
              </label>
              <label>
                每分钟经验收益
                <input
                  className={fieldClass}
                  inputMode="decimal"
                  value={input.experiencePerMinute}
                  onChange={(e) => edit('experiencePerMinute', e.target.value)}
                />
              </label>
              <label>
                经验单位
                <select
                  className={fieldClass}
                  value={input.experienceUnit}
                  onChange={(e) =>
                    edit(
                      'experienceUnit',
                      e.target.value as WorkbookScenario['experienceUnit'],
                    )
                  }
                >
                  {Object.keys(experienceExponents).map((unit) => (
                    <option key={unit}>{unit}</option>
                  ))}
                </select>
              </label>
              {(
                [
                  ['rebirthAt', '转生时间'],
                  ['observedAt', '观测时间'],
                ] as const
              ).map(([key, name]) => (
                <div key={key} className="col-span-2 flex items-end gap-2">
                  <label className="min-w-0 flex-1">
                    {name}（北京时间）
                    <input
                      className={fieldClass}
                      type="datetime-local"
                      step="1"
                      value={input[key]}
                      onChange={(e) => edit(key, e.target.value)}
                    />
                  </label>
                  {key === 'observedAt' && (
                    <button
                      type="button"
                      className="calc-secondary"
                      onClick={() =>
                        edit(key, wallTime(Date.now(), workbookZone))
                      }
                    >
                      当前时间
                    </button>
                  )}
                </div>
              ))}
            </div>
            {example === null && (
              <CalculatorHistory
                input={input}
                values={values}
                readingScreenshot={readingScreenshot}
              />
            )}
          </section>
          <section
            className={panelClass + ' mist-cool-panel'}
            aria-labelledby="attribute-title"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 id="attribute-title" className="font-semibold">
                属性目标
              </h3>
              {example === null && <AttributeScreenshot />}
            </div>
            <table className="mt-3 w-full table-fixed text-left text-sm">
              <thead className="text-slate-400">
                <tr>
                  <th scope="col">属性</th>
                  <th scope="col">原值</th>
                  <th scope="col">目标</th>
                </tr>
              </thead>
              <tbody>
                {attributeNames.map((name, i) => (
                  <Fragment key={name}>
                    <tr>
                      <th
                        scope="row"
                        className="pr-1 font-normal text-slate-300"
                      >
                        {name}
                        {i === 2 && (
                          <small className="block text-xs">
                            *1.25=最终属性
                          </small>
                        )}
                      </th>
                      <td className="pr-2">
                        <input
                          aria-label={name + '原值'}
                          className={fieldClass}
                          inputMode="numeric"
                          value={input.current[i]}
                          onChange={(e) =>
                            write({ [currentKeys[i]]: e.target.value })
                          }
                        />
                      </td>
                      <td>
                        <input
                          aria-label={name + '目标'}
                          className={fieldClass}
                          inputMode={i === 0 ? 'decimal' : 'numeric'}
                          value={targets[i]}
                          onChange={(e) =>
                            write({ [targetKeys[i]]: e.target.value })
                          }
                        />
                      </td>
                    </tr>
                    <tr>
                      <td colSpan={3} className="attribute-quote">
                        <RowQuote
                          current={input.current[i]}
                          target={targets[i]}
                          index={i}
                        />
                      </td>
                    </tr>
                  </Fragment>
                ))}
              </tbody>
            </table>
            {suggested && (
              <p className="mt-2 text-xs">建议经验目标 {suggested.join('–')}</p>
            )}
            {input.experienceOverride !== undefined && (
              <button
                className="calc-secondary"
                onClick={() => write({ 'target.exp': null })}
              >
                跟随暴击伤害目标
              </button>
            )}
            <label className="mt-4 block text-sm text-slate-300">
              目标等级
              <input
                className={fieldClass}
                inputMode="numeric"
                placeholder="留空则按属性目标计算"
                value={input.levelOverride ?? ''}
                onChange={(e) =>
                  write({ levelOverride: e.target.value || null })
                }
              />
            </label>
            {input.levelOverride !== undefined && (
              <button
                className="min-h-11 text-sky-200 underline"
                onClick={() => write({ levelOverride: null })}
              >
                改用属性目标
              </button>
            )}
          </section>
        </div>
        <section
          className={panelClass + ' border-t-sky-400/60'}
          aria-labelledby="results-title"
        >
          <h3 id="results-title" className="mb-4 font-semibold">
            {example === null ? '计算结果' : '示例计算结果'}
          </h3>
          {input.level || input.current.some(Boolean) ? (
            <ScenarioResults input={input} />
          ) : (
            <p className="text-sm">填写等级和属性即可计算。</p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            {example === null ? (
              <button
                className="calc-secondary"
                onClick={() => setExample(exampleFields())}
              >
                试算示例
              </button>
            ) : (
              <>
                <button
                  className="calc-secondary"
                  onClick={() => setExample(null)}
                >
                  返回我的计算
                </button>
                <button
                  className="calc-secondary"
                  onClick={() => setExample(exampleFields())}
                >
                  重置示例
                </button>
              </>
            )}
          </div>
        </section>
      </div>
    </section>
  )
}
