import { liveRoundRate } from '../../forecast/liveForecast'
import { useForecastChecks } from '../../app/useForecastChecks'
import { ForecastChecks, SaveForecastCheck } from './ForecastChecks'
import { useMemo, useState } from 'react'
import { useHistorySnapshot } from '../../app/useHistorySnapshot'
import { useWorkspace } from '../../app/useWorkspace'
import { timelineAt } from '../../domain/timeline'
import { powerUnits } from '../../domain/power'
import {
  defaultForecastSettings,
  projectForecast,
} from '../../forecast/predict'
import { formatGamePower } from '../../format/scenarioPower'
import { Link } from 'react-router'
import { calculatorGoal } from './workbookInput'
import {
  approximateTime,
  etaText,
  forecastFromFields,
  forecastOptions,
  observationTime,
  settingLabels,
  settingKeys,
  rateText,
} from './fields'

const scenarioModes = {
  AUTO: '自动选择',
  AUTO_BASELINE: '原自动策略（对照）',
  RECENT: '按近期增长趋势',
  UNIMODAL_TAIL: '单峰速率尾段',
  LATEST_ADJACENT: '最近相邻区间中位数',
  SEGMENT_AVG: '本段平均速度',
  HISTORICAL: '参考相同环境下的往期记录',
  MANUAL_SCENARIO: '按自填速度估算',
}
export function HistoryForecast({
  view,
}: {
  view: 'summary' | 'query' | 'custom'
}) {
  const checks = useForecastChecks()
  const { values, write } = useWorkspace()
  const { snapshot, asOf, error, retry } = useHistorySnapshot()
  const custom = view === 'custom'
  const summary = view === 'summary'
  const kind = summary
    ? 'level'
    : (values['prediction.kind'] ?? (custom ? 'level' : 'time'))
  const calculator = useMemo(() => calculatorGoal(values), [values])
  const manualGoal = values['prediction.level']?.trim()
    ? values['prediction.level']
    : undefined
  const [clearing, setClearing] = useState(false)
  const level = clearing
    ? ''
    : (manualGoal ?? calculator.level?.toString() ?? '')
  const mode = custom ? (values['prediction.mode'] ?? 'AUTO') : 'AUTO'
  const timeInput = values['prediction.timeInput'] ?? 'hours'
  const zone = snapshot?.settings.timeZone ?? 'Asia/Shanghai'
  const timeline = useMemo(
    () => snapshot && timelineAt(snapshot, asOf),
    [snapshot, asOf],
  )
  const options = useMemo(
    () => (custom ? forecastOptions(values) : undefined),
    [custom, values],
  )
  const rate = useMemo(
    () => timeline && liveRoundRate(timeline, options),
    [timeline, options],
  )
  const result =
    rate &&
    forecastFromFields(
      { ...values, 'prediction.kind': kind, 'prediction.level': level },
      rate,
      zone,
    )
  const timed =
    summary && rate
      ? projectForecast(rate, { kind: 'hours', hours: 24 })
      : kind === 'time'
        ? result
        : undefined
  const gapAfterDay =
    summary && !result?.reached && result?.targetLevel && timed?.estimatedLevel
      ? BigInt(result.targetLevel) - BigInt(timed.estimatedLevel)
      : undefined
  const needsLevel = kind === 'level' && !level.trim()
  const state =
    result &&
    {
      ok: needsLevel ? '等待目标等级' : '',
      stale: '该补记等级了',
      insufficient_data: '观测不足',
      invalid_input: '输入待核对',
    }[result.status]
  return (
    <section
      className="mist-cool-panel history-panel mt-5 text-slate-300"
      aria-labelledby="history-forecast-title"
    >
      <h2
        id="history-forecast-title"
        className="text-xl font-semibold text-slate-100"
      >
        {summary ? '本轮预测' : custom ? '自定义本轮情景' : '指定时间与神力'}
      </h2>
      <div className={summary ? '' : 'grid gap-x-4 sm:grid-cols-2'}>
        {!summary && (
          <label>
            预测类型
            <select
              value={kind}
              onChange={(e) => write({ 'prediction.kind': e.target.value })}
            >
              <option value="level">目标等级 → 到达时间</option>
              <option value="time">指定时间 → 等级与神力</option>
              <option value="power">目标神力 → 到达时间</option>
            </select>
          </label>
        )}
        {custom && (
          <label>
            估算方式
            <select
              value={mode}
              onChange={(e) => write({ 'prediction.mode': e.target.value })}
            >
              {!Object.hasOwn(scenarioModes, mode) && (
                <option value={mode}>未识别的已存模型（{mode}）</option>
              )}
              {Object.entries(scenarioModes).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        )}
        {kind === 'level' && (
          <div className="flex flex-wrap items-end gap-x-3">
            <label className="min-w-0 flex-1">
              预测目标等级
              <input
                inputMode="numeric"
                placeholder="输入你想达到的等级"
                value={level}
                onChange={(e) => {
                  const next = e.target.value
                  setClearing(!next.trim())
                  write({ 'prediction.level': next.trim() ? next : null })
                }}
                onBlur={() => setClearing(false)}
              />
            </label>
            {manualGoal ? (
              <button
                type="button"
                className="secondary my-3"
                onClick={() => {
                  setClearing(false)
                  write({ 'prediction.level': null })
                }}
              >
                跟随计算器
              </button>
            ) : (
              <Link
                className="my-3 inline-flex min-h-11 items-center text-sm text-sky-200 underline"
                to="/calculator"
              >
                {calculator.level
                  ? '随计算器更新'
                  : calculator.notice === '请核对计算器输入'
                    ? '核对计算器目标'
                    : '设置计算器目标'}
              </Link>
            )}
          </div>
        )}
        {kind === 'power' && (
          <>
            <label>
              目标理论神力
              <input
                inputMode="decimal"
                value={values['prediction.power'] ?? '1'}
                onChange={(e) => write({ 'prediction.power': e.target.value })}
              />
            </label>
            <label>
              目标神力单位
              <select
                value={values['prediction.unit'] ?? 'AA'}
                onChange={(e) => write({ 'prediction.unit': e.target.value })}
              >
                {Array.from(powerUnits.keys(), (u) => (
                  <option key={u} value={u}>
                    {u || '原始神力'}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        {kind === 'time' && (
          <>
            <label>
              时间输入方式
              <select
                value={timeInput}
                onChange={(e) =>
                  write({ 'prediction.timeInput': e.target.value })
                }
              >
                <option value="hours">从上次记录起的小时数</option>
                <option value="at">指定日期时间</option>
              </select>
            </label>
            {timeInput === 'at' ? (
              <label>
                预计到（{zone}）
                <input
                  type="datetime-local"
                  step="1"
                  value={values['prediction.at'] ?? ''}
                  onChange={(e) => write({ 'prediction.at': e.target.value })}
                />
              </label>
            ) : (
              <label>
                从上次记录起经过的小时数
                <input
                  inputMode="decimal"
                  value={values['prediction.hours'] ?? '24'}
                  onChange={(e) =>
                    write({ 'prediction.hours': e.target.value })
                  }
                />
              </label>
            )}
          </>
        )}
        {mode === 'MANUAL_SCENARIO' && (
          <label>
            假设速率（AA/天）
            <input
              inputMode="decimal"
              value={values['prediction.manualRate'] ?? ''}
              onChange={(e) =>
                write({ 'prediction.manualRate': e.target.value })
              }
            />
          </label>
        )}
      </div>
      {custom && (
        <details className="mb-3 text-sm">
          <summary>调整估算范围</summary>
          <div className="grid gap-x-4 sm:grid-cols-2">
            {settingKeys.map((name) => (
              <label key={name}>
                {settingLabels[name]}
                <input
                  inputMode="decimal"
                  value={
                    values[`prediction.${name}`] ??
                    defaultForecastSettings[name]
                  }
                  onChange={(e) =>
                    write({ [`prediction.${name}`]: e.target.value })
                  }
                />
              </label>
            ))}
          </div>
          <button
            type="button"
            className="secondary"
            onClick={() =>
              write(
                Object.fromEntries(
                  settingKeys.map((key) => [`prediction.${key}`, null]),
                ),
              )
            }
          >
            恢复默认设置
          </button>
        </details>
      )}
      {error ? (
        <p role="alert">
          本地历史读取失败。 <button onClick={retry}>重新读取</button>
        </p>
      ) : !result || !timeline ? (
        <p>正在读取本地历史…</p>
      ) : (
        <section
          className="min-w-0 rounded-lg border border-slate-700 bg-slate-950/60 p-3 sm:p-4"
          aria-label="历史预测结果"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold text-slate-100">
              {mode === 'MANUAL_SCENARIO'
                ? '按自填速度估算的结果'
                : custom
                  ? '自定义情景结果'
                  : summary
                    ? '目标达成时间'
                    : '查询结果'}
            </h3>
            {state && (
              <span className="text-sm" aria-live="polite">
                {state}
              </span>
            )}
          </div>
          {kind === 'power' && result.targetLevel !== undefined && (
            <p className="mt-2 wrap-anywhere">
              达到目标神力的最低等级{' '}
              {BigInt(result.targetLevel).toLocaleString('zh-CN')} 级
            </p>
          )}
          {result.unreachable && (
            <p className="mt-3" role="status">
              按当前增速无法达到目标，预计最高{' '}
              {BigInt(result.maximumLevel!).toLocaleString('zh-CN')} 级。
            </p>
          )}
          {result.etaHours !== undefined && (
            <div className="mt-2" aria-live="polite">
              {result.reached ? (
                <p className="text-lg font-semibold text-sky-200">
                  记录时已达到 · 0 小时
                </p>
              ) : (
                result.estimatedAt !== undefined && (
                  <>
                    <p className="text-lg font-semibold text-sky-200">
                      <span className="sr-only">预计到达时间 </span>
                      {approximateTime(result.estimatedAt, zone)}
                    </p>
                    <p className="mt-1 text-sm">
                      从上次记录至目标 · <span>{etaText(result.etaHours)}</span>
                    </p>
                    {result.estimatedAt <= asOf && (
                      <p className="text-sm">预计已达标，待实测</p>
                    )}
                  </>
                )
              )}
            </div>
          )}
          {(result.status === 'invalid_input' ||
            result.status === 'insufficient_data') && (
            <p role="status" className="mt-2 text-sm">
              {result.warnings.at(-1)}
            </p>
          )}
          {summary && (
            <h3 className="mt-4 border-t border-slate-700 pt-3 font-semibold text-slate-100">
              实测后 24 小时
            </h3>
          )}
          {timed?.estimatedLevel !== undefined && (
            <div className="mt-2 wrap-anywhere" aria-live="polite">
              <p className="text-2xl font-semibold text-sky-200">
                预计 {BigInt(timed.estimatedLevel).toLocaleString('zh-CN')} 级
              </p>
              <p>
                预计理论神力 {formatGamePower(BigInt(timed.levelPowerRaw!))}
              </p>
              {gapAfterDay !== undefined && (
                <p>
                  {gapAfterDay > 0n
                    ? '届时距目标约 ' +
                      gapAfterDay.toLocaleString('zh-CN') +
                      ' 级'
                    : '预计本轮可在这 24 小时内达标'}
                </p>
              )}
              <p className="mt-1 text-sm">
                预计到 {observationTime(timed.estimatedAt!, zone)} · {zone}
              </p>
              {!summary && (
                <details className="text-sm">
                  <summary>原始理论神力</summary>
                  {timed.levelPowerRaw}
                </details>
              )}
              {snapshot && (
                <SaveForecastCheck
                  result={timed}
                  basis="observation"
                  revision={snapshot.revision}
                  rows={checks.rows}
                />
              )}
            </div>
          )}
          {summary && !timed?.estimatedLevel && (
            <p className="my-1 text-sm">暂无法估算</p>
          )}

          {result.lastObservedAt !== undefined && (
            <p className="mt-3 text-sm">
              {result.anchorUsable ? '预测起点' : '上次记录'}{' '}
              {observationTime(result.lastObservedAt, zone)} · {zone} ·{' '}
              {BigInt(result.lastObservedLevel!).toLocaleString('zh-CN')} 级
            </p>
          )}

          {result.rateAaPerDay !== undefined &&
            result.status !== 'invalid_input' && (
              <p className="mt-2 text-sm">
                {result.modelId === 'unimodal_tail_v1'
                  ? '当前预计增速'
                  : '预计增速'}{' '}
                <span>{rateText(result.rateAaPerDay)} AA/天</span>
              </p>
            )}
          {(result.status === 'insufficient_data' || result.stale) && (
            <Link
              className="mt-1 inline-flex min-h-11 items-center text-sky-300"
              to="/records"
            >
              去记录页
            </Link>
          )}

          <ForecastChecks
            {...checks}
            timeline={timeline}
            aliases={snapshot?.aliases}
            zone={zone}
          />
        </section>
      )}
    </section>
  )
}
