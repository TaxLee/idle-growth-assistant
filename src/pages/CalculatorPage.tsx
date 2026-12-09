import { parseLevel, powerFromLevel } from '../domain/power'
import { Link, useSearchParams } from 'react-router'
import { MeasuredYield } from '../components/MeasuredYield'
import { CalculatorHistory } from '../components/forecast/CalculatorHistory'
import { workbookInput } from '../components/forecast/workbookInput'
import { useWorkspace } from '../app/useWorkspace'
import {
  currentKeys,
  targetKeys,
  forecastKeys,
  clearFields,
} from '../storage/workspace'
import {
  attributeNames,
  calculateWorkbookScenario,
  workbookBudget,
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
    return (
      <>
        <p role="status" className="text-amber-200">
          {error instanceof RangeError ? error.message : '无法计算此情景。'}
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
        <summary className="cursor-pointer py-2 text-sky-200">
          查看五项消耗与原始值
        </summary>
        <dl className="scenario-results">
          {result.costs.map((cost, i) => (
            <div className="contents" key={attributeNames[i]}>
              <dt>{attributeNames[i]}</dt>
              <dd>{formatScenarioPower(cost)}</dd>
            </div>
          ))}
          <dt>合计原始神力</dt>
          <dd>{String(result.totalRaw)}</dd>
          <dt>换算出的目标等级（未取整）</dt>
          <dd>{rateFormat.format(result.targetContinuous)}</dd>
          <dt>当前物理加成换算值</dt>
          <dd>{rateFormat.format(result.physicalCurrent)}</dd>
          <dt>目标物理加成换算值</dt>
          <dd>{rateFormat.format(result.physicalTarget)}</dd>
        </dl>
        <p className="mt-3 text-xs text-slate-400">
          目标换算值沿用原表的算法：将目标物理加成减半，再乘以上面未取整的目标等级。这个数值在游戏中的用途还未确认。
        </p>
      </details>
    </>
  )
}

export function CalculatorPage() {
  const { values, write, saving, error } = useWorkspace()
  const [params] = useSearchParams()
  const measured = params.get('mode') === 'measured'
  const input = workbookInput(values)
  const suggested = recommendedExperienceRange(input.targets)
  const sample = forecastKeys.every((key) => values[key] === undefined)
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
      <h1>收益计算器</h1>
      <div className="calculator-modes" role="group" aria-label="计算方式">
        <Link to="/calculator" aria-current={!measured ? 'page' : undefined}>
          按属性与经验估算
        </Link>
        <Link
          to="/calculator?mode=measured"
          aria-current={measured ? 'page' : undefined}
        >
          按实测等级计算
        </Link>
      </div>
      {measured ? (
        <MeasuredYield />
      ) : (
        <>
          <p className="mt-1 text-xs text-slate-400">
            {error
              ? '输入尚未保存'
              : saving
                ? '正在保存到本机…'
                : sample
                  ? '这里先放了一组示例。填入自己的等级和经验收益，修改会自动保存。'
                  : '你的输入已保存在本机'}
          </p>
          <div className="mt-5 grid items-start gap-4 md:grid-cols-[1.25fr_1fr]">
            <div className="grid min-w-0 gap-4">
              <section
                className={panelClass + ' mist-warm-panel'}
                aria-labelledby="observation-title"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 id="observation-title" className="font-semibold">
                    观测与经验收益
                  </h3>
                  <button
                    className="min-h-11 rounded px-2 text-sm text-sky-200 hover:bg-slate-800"
                    onClick={() => write(clearFields(forecastKeys))}
                  >
                    使用示例数据
                  </button>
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
                      onChange={(e) =>
                        edit('experiencePerMinute', e.target.value)
                      }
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
                    <label key={key} className="col-span-2">
                      {name}（北京时间）
                      <input
                        className={fieldClass}
                        type="datetime-local"
                        step="1"
                        value={input[key]}
                        onChange={(e) => edit(key, e.target.value)}
                      />
                    </label>
                  ))}
                </div>
              </section>
              <section
                className={panelClass + ' mist-cool-panel'}
                aria-labelledby="attribute-title"
              >
                <h3 id="attribute-title" className="font-semibold">
                  属性目标
                </h3>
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
                      <tr key={name}>
                        <th
                          scope="row"
                          className="pr-1 font-normal text-slate-300"
                        >
                          {name}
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
                            value={
                              i === 0
                                ? (input.experienceOverride ??
                                  experienceTarget(input.targets[2]))
                                : input.targets[i - 1]
                            }
                            onChange={(e) =>
                              write({ [targetKeys[i]]: e.target.value })
                            }
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="mt-3 text-xs text-slate-400">
                  建议将经验目标设为三维的 1.25–1.5
                  倍。三维指攻击力、暴击伤害和物理／法术加成，通常加到相同数值。
                  {suggested &&
                    `按当前三项目标，建议经验范围为 ${suggested.join('–')}。`}
                </p>
                <p className="mt-1 text-xs text-slate-400">
                  {input.experienceOverride === undefined
                    ? '经验目标会随暴击伤害目标调整，默认取它的 1.3 倍。也可以自己填。'
                    : '经验目标已手填。'}
                  {input.experienceOverride !== undefined && (
                    <button
                      className="ml-1 min-h-11 text-sky-200 underline"
                      onClick={() => write({ 'target.exp': null })}
                    >
                      跟随暴击伤害目标
                    </button>
                  )}
                </p>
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
                <p className="mt-1 text-xs text-slate-400">
                  {input.levelOverride === undefined ? (
                    '留空时，按属性所需神力换算的等级估算时间。'
                  ) : (
                    <>
                      达成时间按手填等级计算。{' '}
                      <button
                        className="min-h-11 text-sky-200 underline"
                        onClick={() => write({ levelOverride: null })}
                      >
                        改用属性目标
                      </button>
                    </>
                  )}
                </p>
              </section>
            </div>
            <section
              className={panelClass + ' border-t-sky-400/60'}
              aria-labelledby="results-title"
            >
              <h3 id="results-title" className="mb-4 font-semibold">
                {sample ? '示例计算结果' : '按你的输入估算'}
              </h3>
              <ScenarioResults input={input} />
              <details className="mt-4 text-sm">
                <summary>估算依据</summary>
                <p>
                  属性消耗和升级时间沿用收益表的情景公式，时间假设每分钟经验保持不变。低转生阶段的费用与经验曲线尚缺游戏实测验证，可切换到「按实测等级计算」。
                </p>
              </details>
            </section>
          </div>
          <CalculatorHistory input={input} values={values} />
        </>
      )}
    </section>
  )
}
