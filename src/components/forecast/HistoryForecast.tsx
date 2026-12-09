import { useMemo } from 'react'
import { useHistorySnapshot } from '../../app/useHistorySnapshot'
import { useWorkspace } from '../../app/useWorkspace'
import { powerUnits } from '../../domain/power'
import {
  defaultForecastSettings,
  estimateRate,
  type ForecastSettings,
} from '../../forecast/predict'
import { formatGamePower } from '../../format/scenarioPower'
import { ForecastEvidence } from './ForecastEvidence'
import {
  approximateTime,
  etaText,
  forecastFromFields,
  forecastOptions,
  observationTime,
  settingLabels,
} from './fields'

export function HistoryForecast() {
  const { values, write } = useWorkspace()
  const { snapshot, asOf, error, retry } = useHistorySnapshot()
  const kind = values['prediction.kind'] ?? 'level'
  const mode = values['prediction.mode'] ?? 'AUTO'
  const timeInput = values['prediction.timeInput'] ?? 'hours'
  const zone = snapshot?.settings.timeZone ?? 'Asia/Shanghai'
  const result = useMemo(
    () =>
      snapshot &&
      forecastFromFields(
        values,
        estimateRate(snapshot, asOf, forecastOptions(values)),
        zone,
      ),
    [snapshot, asOf, values, zone],
  )
  const needsLevel = kind === 'level' && !values['prediction.level']?.trim()
  const state =
    result &&
    {
      ok: '可计算',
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
        按历史记录预测
      </h2>
      <div className="grid gap-x-4 sm:grid-cols-2">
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
        <label>
          估算方式
          <select
            value={mode}
            onChange={(e) => write({ 'prediction.mode': e.target.value })}
          >
            <option value="AUTO">自动选择</option>
            <option value="RECENT">按近期增长趋势</option>
            <option value="SEGMENT_AVG">本段平均速度</option>
            <option value="MANUAL_SCENARIO">按自填速度估算</option>
          </select>
        </label>
        {kind === 'level' && (
          <label>
            预测目标等级
            <input
              inputMode="numeric"
              placeholder="输入你想达到的等级"
              value={values['prediction.level'] ?? ''}
              onChange={(e) => write({ 'prediction.level': e.target.value })}
            />
          </label>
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
      <details className="mb-3 text-sm">
        <summary>调整估算范围和提醒</summary>
        <div className="grid gap-x-4 sm:grid-cols-2">
          {(Object.keys(settingLabels) as (keyof ForecastSettings)[]).map(
            (name) => (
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
            ),
          )}
        </div>
        <button
          type="button"
          className="secondary"
          onClick={() =>
            write(
              Object.fromEntries(
                Object.keys(settingLabels).map((key) => [
                  `prediction.${key}`,
                  null,
                ]),
              ),
            )
          }
        >
          恢复默认设置
        </button>
      </details>
      {error ? (
        <p role="alert">
          本地历史读取失败。 <button onClick={retry}>重新读取</button>
        </p>
      ) : !result || !snapshot ? (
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
                : '历史预测结果'}
            </h3>
            <span className="text-sm" aria-live="polite">
              {needsLevel && result.status === 'ok' ? '等待目标等级' : state}
            </span>
          </div>
          {result.lastObservedAt !== undefined && (
            <p className="mt-2 text-sm">
              {result.anchorUsable ? '上次记录（预测起点）' : '上次记录'}{' '}
              {observationTime(result.lastObservedAt, zone)} · {zone} ·{' '}
              {BigInt(result.lastObservedLevel!).toLocaleString('zh-CN')} 级
            </p>
          )}
          {kind === 'power' && result.targetLevel !== undefined && (
            <p className="mt-2 wrap-anywhere">
              达到目标神力的最低等级{' '}
              {BigInt(result.targetLevel).toLocaleString('zh-CN')}{' '}
              级。到达时间按该整数等级估算。
            </p>
          )}
          {result.etaHours !== undefined && (
            <div className="mt-4" aria-live="polite">
              <p className="text-sm">从上次记录至目标</p>
              <p className="text-2xl font-semibold text-sky-200">
                {result.reached
                  ? '记录时已达到 · 0 小时'
                  : etaText(result.etaHours)}
              </p>
              {!result.reached && result.estimatedAt !== undefined && (
                <p>
                  预计到达时间 {approximateTime(result.estimatedAt, zone)} ·{' '}
                  {zone}
                </p>
              )}
            </div>
          )}
          {kind === 'time' && result.estimatedLevel !== undefined && (
            <div className="mt-4 wrap-anywhere" aria-live="polite">
              <p className="text-sm">
                预计到 {observationTime(result.estimatedAt!, zone)} · {zone}
              </p>
              <p className="text-2xl font-semibold text-sky-200">
                预计 {BigInt(result.estimatedLevel).toLocaleString('zh-CN')} 级
              </p>
              <p>
                预计理论神力{' '}
                {formatGamePower(BigInt(result.estimatedPowerRaw!))}
              </p>
              <details className="text-sm">
                <summary>查看预测的神力数值</summary>
                {result.estimatedPowerRaw}
                。连续模型的理论神力取整至原始单位，预计等级取其整数立方根。
              </details>
            </div>
          )}
          <ForecastEvidence
            result={result}
            observations={snapshot.observations}
            events={snapshot.events}
            zone={zone}
          />
        </section>
      )}
    </section>
  )
}
