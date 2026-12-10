import { useMemo } from 'react'
import { Link } from 'react-router'
import { useWorkspace } from '../../app/useWorkspace'
import { useHistorySnapshot } from '../../app/useHistorySnapshot'
import { planningFacts } from '../../forecast/planningFacts'
import { planFunding, planningScenario } from '../../forecast/planInputs'
import { parseLevel } from '../../domain/power'
import { cubePayout, payoutLevel } from '../../domain/attributeBudget'
import { calculatorGoal } from './workbookInput'
import { projectForecast } from '../../forecast/predict'
import {
  compareRoundPower,
  projectRounds,
  roundFundingProgress,
  type RoundPlan,
} from '../../forecast/multiRound'
import { liveRoundRate } from '../../forecast/liveForecast'
import { hourMs } from '../../forecast/rates'
import { formatGamePower } from '../../format/scenarioPower'
import { decimal, observationTime, rateText } from './fields'

const inputs = {
  'rounds.horizon': ['从最后实测推演多少小时', '72'],
  'rounds.wait': ['距首次转生的小时数', '12'],
  'rounds.duration': ['后续每轮成长小时数', '24'],
  'rounds.pause': ['每次转生后停顿小时数', '0'],
  'rounds.rate': ['后续各轮假设速率（AA/天）', ''],
} as const

export function MultiRoundForecast() {
  const { values, write } = useWorkspace()
  const { snapshot, asOf, error, retry } = useHistorySnapshot()
  const zone = snapshot?.settings.timeZone ?? 'Asia/Shanghai'
  const recorded = useMemo(
    () => snapshot && planningFacts(snapshot, asOf),
    [snapshot, asOf],
  )
  const timeline = recorded?.timeline
  const scenario = recorded && planningScenario(recorded, values)
  const funds =
    scenario &&
    planFunding(values, scenario.facts.panel, scenario.facts.balance)
  const cube = values['plan.payout'] !== 'unknown'
  const manualLevel = values['prediction.level']?.trim()
  let goal =
    calculatorGoal(values).level ??
    (funds && cube && funds.needed > 0n
      ? payoutLevel(funds.needed, cubePayout)
      : undefined)
  if (manualLevel) {
    try {
      goal = parseLevel(manualLevel)
    } catch {
      goal = undefined
    }
  }
  const estimate = useMemo(
    () => timeline && liveRoundRate(timeline),
    [timeline],
  )
  const schedule = values['rounds.schedule'] ?? 'auto'
  const fixed = schedule === 'fixed'
  const growth = values['rounds.growth'] ?? 'auto'
  const manual = growth === 'manual'
  function number(key: keyof typeof inputs) {
    return decimal(values[key] ?? inputs[key][1])
  }
  function field(key: keyof typeof inputs) {
    return (
      <label>
        {inputs[key][0]}
        <input
          inputMode="decimal"
          value={
            values[key] ??
            (key === 'rounds.horizon' && result?.horizon !== undefined
              ? String(result.horizon / hourMs)
              : inputs[key][1])
          }
          onChange={(e) => write({ [key]: e.target.value })}
        />
      </label>
    )
  }
  const plan: RoundPlan = {
    horizonHours: number('rounds.horizon'),
    extendDefaultHorizon: values['rounds.horizon'] === undefined,
    schedule: fixed
      ? {
          kind: 'fixed',
          firstWaitHours: number('rounds.wait'),
          roundHours: number('rounds.duration'),
          overheadHours: number('rounds.pause'),
        }
      : schedule === 'auto'
        ? { kind: 'auto', targetLevel: goal }
        : { kind: 'historical' },
    growth: manual
      ? { kind: 'manual', rateAaPerDay: number('rounds.rate') }
      : {
          kind:
            growth === 'auto'
              ? 'auto'
              : growth === 'current_rate'
                ? 'current_rate'
                : 'historical',
        },
  }
  const result = timeline && estimate && projectRounds(timeline, estimate, plan)
  const held =
    estimate && result?.horizon !== undefined
      ? projectForecast(estimate, {
          kind: 'hours',
          hours: result.horizon / hourMs,
        })
      : undefined
  const comparison =
    result && compareRoundPower(result.rows, held?.estimatedLevel)
  const funding =
    result && funds && cube
      ? roundFundingProgress(result.rows, funds.needed)
      : undefined
  const reached =
    goal !== undefined &&
    result?.rows.find((row) => row.level !== undefined && row.level >= goal)
  const bestLevel = result?.rows.reduce<bigint | undefined>(
    (best, row) =>
      row.level !== undefined && (best === undefined || row.level > best)
        ? row.level
        : best,
    undefined,
  )
  const roundName = (n: number) => (n === 0 ? '本轮' : '未来第 ' + n + ' 轮')
  return (
    <section
      className="mist-cool-panel history-panel mt-5"
      aria-labelledby="round-title"
    >
      <h2 className="text-xl font-semibold" id="round-title">
        多轮等级与理论神力
      </h2>
      {error ? (
        <p role="alert">
          历史读取失败。 <button onClick={retry}>重新读取</button>
        </p>
      ) : !result || !estimate ? (
        <p>正在读取本地历史…</p>
      ) : (
        <>
          {estimate.lastObservedAt !== undefined && (
            <p className="text-sm">
              最后实测 {observationTime(estimate.lastObservedAt, zone)} · {zone}{' '}
              · {BigInt(estimate.lastObservedLevel!).toLocaleString('zh-CN')} 级
            </p>
          )}
          {result.error ? (
            <p className="mt-3" role="status">
              {result.error}
            </p>
          ) : (
            <>
              <h3 className="mt-4 font-semibold" aria-live="polite">
                {result.scheduleBasis} · 预计转生 {result.resets} 次
              </h3>
              {goal !== undefined && (
                <p>
                  <strong>目标 {goal.toLocaleString('zh-CN')} 级。</strong>
                  {reached
                    ? roundName(reached.round) +
                      '预计可达到，' +
                      observationTime(reached.at, zone) +
                      ' 的推演为 ' +
                      reached.level!.toLocaleString('zh-CN') +
                      ' 级。'
                    : bestLevel === undefined
                      ? '现有记录还无法估算达标轮次。'
                      : '可估算各轮中，最高等级还差 ' +
                        (goal - bestLevel).toLocaleString('zh-CN') +
                        ' 级。'}
                </p>
              )}
              {funds && (
                <p>
                  <strong>
                    三维目标预算 {formatGamePower(funds.budget)}。
                  </strong>
                  {funding?.ready
                    ? funds.budget === 0n
                      ? '起点面板已达标。'
                      : '按本档已记余额可直接购齐。'
                    : funding?.row
                      ? '若暂存每轮预计结算，' +
                        (funding.row.phase === 'horizon'
                          ? '在推演终点再转一次'
                          : '第 ' + (funding.row.round + 1) + ' 次计划转生') +
                        '可购齐（' +
                        observationTime(funding.row.at, zone) +
                        '）。'
                      : funding?.shortfall !== undefined
                        ? '即使在终点再计一次可结算的理论神力，仍差 ' +
                          formatGamePower(funding.shortfall) +
                          '。'
                        : '目前无法估算在哪一轮购齐。'}
                  {scenario?.excludesBalance && '本次只计新增神力。'}{' '}
                  <Link to="/forecast?view=attributes">查看三维达标</Link>
                </p>
              )}
              {comparison && (
                <div className="attribute-answer">
                  {comparison.difference !== 0n && result.resets > 0 ? (
                    <p>
                      <strong>
                        若看累计理论神力，建议
                        {comparison.difference > 0n
                          ? '按此日程转生'
                          : '保留本轮至终点'}
                        。
                      </strong>
                      同一终点预计多{' '}
                      {formatGamePower(
                        comparison.difference > 0n
                          ? comparison.difference
                          : -comparison.difference,
                      )}
                      。
                    </p>
                  ) : (
                    <p>
                      {result.resets
                        ? '两种日程的累计理论神力相同。'
                        : '所选期限内尚未到首转时刻，建议先保留本轮。'}
                    </p>
                  )}
                  <p>
                    按日程合计 {formatGamePower(comparison.scheduled)}，保留本轮{' '}
                    {formatGamePower(comparison.retained)}
                    。逐次按等级立方估算，终点剩余轮计入一次。
                  </p>
                </div>
              )}
              {!comparison && (
                <p>
                  {held?.estimatedLevel
                    ? '建议先保留本轮，至终点预计 ' +
                      BigInt(held.estimatedLevel).toLocaleString('zh-CN') +
                      ' 级。后续轮缺少可比较的增速。'
                    : '建议再记录同轮不同时刻的等级，以估算两种日程的差距。'}
                </p>
              )}
              {!fixed && (
                <p className="text-sm">
                  首次等待约 {rateText(result.wait! / hourMs)} 小时。
                  {result.samples.length < 2
                    ? '后续按每轮 24 小时比较。'
                    : '按历史轮长，后续每轮约 ' +
                      rateText(result.duration! / hourMs) +
                      ' 小时。'}
                </p>
              )}
              {growth === 'current_rate' &&
                result.carriedRate !== undefined && (
                  <p className="text-sm">
                    后续各轮预计增速 {rateText(result.carriedRate)} AA/天
                  </p>
                )}
              <ol className="mt-3 grid gap-2" aria-label="逐轮推演">
                {result.rows.map((row) => (
                  <li key={row.round} className="round-projection">
                    <div className="flex flex-wrap justify-between gap-x-3">
                      <strong>
                        {row.round === 0 ? '本轮' : `未来第 ${row.round} 轮`} ·{' '}
                        {
                          {
                            'before-reset': '转生前',
                            horizon: '推演终点',
                            pause: '停顿中',
                            reset: '转生时刻',
                          }[row.phase]
                        }
                      </strong>
                      <span className="text-sm">
                        {observationTime(row.at, zone)}
                      </span>
                    </div>
                    {row.level !== undefined ? (
                      <p>
                        <b>{row.level.toLocaleString('zh-CN')} 级</b> · 理论神力{' '}
                        {formatGamePower(row.power!)}
                      </p>
                    ) : (
                      <p>{row.reason}</p>
                    )}
                    <p className="text-sm">
                      {row.basis === 'current_rate' && '按本轮速率估算 · '}
                      {row.basis === 'historical' && '历史同龄对照 · '}
                      {row.round === 0 ? '距实测' : '有效成长'}{' '}
                      {rateText(row.activeMs / hourMs)} 小时
                    </p>
                  </li>
                ))}
              </ol>
            </>
          )}
          <Link
            className="inline-flex min-h-11 items-center text-sky-300"
            to="/forecast"
          >
            查看本轮预测
          </Link>
        </>
      )}
      <details>
        <summary>调整多轮推演</summary>
        <div className="grid gap-x-4 sm:grid-cols-2">
          {field('rounds.horizon')}
          <label>
            转生日程
            <select
              value={schedule}
              onChange={(e) =>
                write({
                  'rounds.schedule':
                    e.target.value === 'auto' ? null : e.target.value,
                })
              }
            >
              <option value="auto">自动安排首转与轮长</option>
              <option value="fixed">自填转生时间</option>
              <option value="historical">参考历史轮长</option>
            </select>
          </label>
          {fixed && (
            <>
              {field('rounds.wait')}
              {field('rounds.duration')}
              {field('rounds.pause')}
            </>
          )}
          <label>
            后续各轮增长依据
            <select
              value={growth}
              onChange={(e) =>
                write({
                  'rounds.growth':
                    e.target.value === 'auto' ? null : e.target.value,
                })
              }
            >
              <option value="auto">优先同龄实测，缺少时沿用本轮速率</option>
              <option value="historical">对照历轮相同时长的等级记录</option>
              <option value="current_rate">沿用本轮参考速率（假设）</option>
              <option value="manual">自填每轮神力增长速度</option>
            </select>
          </label>
          {manual && field('rounds.rate')}
        </div>
      </details>
    </section>
  )
}
