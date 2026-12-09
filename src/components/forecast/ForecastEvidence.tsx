import { Link } from 'react-router'
import type { Observation, HistoryEvent } from '../../domain/history'
import type { ForecastResult } from '../../forecast/predict'
import { modelNames, observationTime, rateText } from './fields'

import {
  displayTime,
  displayValue,
  kindLabels,
  kindOf,
} from '../records/recordForm'

const riskLabels = { low: '低', medium: '中', high: '高', unknown: '待评估' }
export function ForecastEvidence({
  result,
  observations,
  events,
  zone,
}: {
  result: ForecastResult
  observations: readonly Observation[]
  events: readonly HistoryEvent[]
  zone: string
}) {
  const selected = result.candidates.find((c) => c.modelId === result.modelId)
  const byId = new Map(observations.map((o) => [o.id, o]))
  const eventById = new Map(events.map((e) => [e.id, e]))
  const usedEvents = [
    ...new Set([...result.eventIds, ...(selected?.eventIds ?? [])]),
  ].flatMap((id) => eventById.get(id) ?? [])
  const { environment } = result
  return (
    <>
      <dl className="grid gap-3 sm:grid-cols-2">
        <div>
          <dt>估算方式</dt>
          <dd>
            {result.modelId ? modelNames[result.modelId] : '尚无可用速率'}
          </dd>
        </div>
        <div>
          <dt>预计每天增加</dt>
          <dd>
            {result.rateAaPerDay === undefined
              ? '—'
              : rateText(result.rateAaPerDay) + ' AA/天'}
          </dd>
        </div>
        <div>
          <dt>预测偏差风险</dt>
          <dd>{riskLabels[result.risk]}</dd>
        </div>
        <div>
          <dt>参考时段（{zone}）</dt>
          <dd>
            {selected?.startAt === undefined || selected.endAt === undefined
              ? '—'
              : observationTime(selected.startAt, zone) +
                ' 至 ' +
                observationTime(selected.endAt, zone)}
          </dd>
        </div>
        <div>
          <dt>用于估算的记录</dt>
          <dd>{result.observationIds.length} 条等级记录</dd>
        </div>
        <div>
          <dt>当前环境</dt>
          <dd>
            秘境 {environment.realmName ?? '未确定'} · 异能{' '}
            {environment.talentTier ?? '未确定'} {environment.expBonusDisplay}
            {environment.gameVersion && ' · 版本 ' + environment.gameVersion}
          </dd>
        </div>
      </dl>
      {result.warnings.length > 0 && (
        <ul
          className="mt-3 list-disc space-y-1 pl-5 text-sm text-amber-200"
          aria-label="预测提示"
          aria-live="polite"
        >
          {result.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      {(!result.anchorUsable ||
        result.status === 'insufficient_data' ||
        result.stale) && (
        <Link
          className="mt-1 inline-flex min-h-11 items-center text-sky-300"
          to="/records"
        >
          去记录页
        </Link>
      )}
      <details className="mt-3 border-t border-slate-700 text-sm">
        <summary>查看计算依据</summary>
        <p className="mb-2">
          假设本轮持续、环境及神力增长速率保持稳定。以最近记录的等级的立方为起点，按实际经过的小时外推理论神力。
        </p>
        <ul className="my-2 space-y-2">
          {result.candidates.map((c) => (
            <li key={c.modelId}>
              <strong>{modelNames[c.modelId]}</strong> ·{' '}
              {c.rateAaPerDay === undefined
                ? '不可用'
                : rateText(c.rateAaPerDay) + ' AA/天'}
              。{c.reason}
              {c.modelId === 'recent_theil_sen_v1' && (
                <span>
                  {' '}
                  纳入 {c.pairCount} 对，排除 {c.excludedPairCount} 对。
                </span>
              )}
            </li>
          ))}
        </ul>
        <p>
          另有 {result.excludedObservationCount} 条等级记录没有用于这次估算。
        </p>
        {usedEvents.length > 0 && (
          <details>
            <summary>参考的转生和环境变化（{usedEvents.length}）</summary>
            <ul>
              {usedEvents.map((e) => (
                <li key={e.id}>
                  {displayTime(e, zone)} · {kindLabels[kindOf(e)]} ·{' '}
                  {displayValue(e)}
                </li>
              ))}
            </ul>
          </details>
        )}
        {selected && selected.observationIds.length > 0 && (
          <details>
            <summary>查看所用观测（{selected.observationIds.length}）</summary>
            <ol className="max-h-60 space-y-2 overflow-y-auto">
              {selected.observationIds.map((id) => {
                const row = byId.get(id) ?? eventById.get(id)
                return (
                  row && (
                    <li key={id}>
                      {displayTime(row, zone)} · {displayValue(row)}
                    </li>
                  )
                )
              })}
            </ol>
          </details>
        )}
      </details>
    </>
  )
}
