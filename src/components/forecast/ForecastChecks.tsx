import { useMemo, useState } from 'react'
import { playerDatabase, useSlot } from '../../app/useSlot'
import { observedChanges } from '../../domain/environments'
import type { RecordAlias } from '../../domain/history'
import type { HistoryTimeline } from '../../domain/timeline'
import {
  checkForecast,
  checkId,
  forecastCheckDraft,
  type CheckDraft,
  type ForecastCheck,
} from '../../forecast/forecastCheck'
import type { ForecastResult } from '../../forecast/types'
import { saveForecastCheck } from '../../storage/forecastChecks'
import { stamp } from './scheduleFormat'

export function SaveForecastCheck({
  result,
  basis,
  revision,
  rows,
}: {
  result: ForecastResult
  basis: CheckDraft['basis']
  revision: number
  rows: ForecastCheck[]
}) {
  const slot = useSlot()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const draft = forecastCheckDraft(result, basis)
  if (!draft) return null
  const saved = rows.some((row) => row.id === checkId(draft))
  const expired = result.asOf >= draft.targetAt
  return (
    <div className="mt-2">
      <button
        className="mist-action min-h-11"
        type="button"
        disabled={!!slot.example || saved || busy || expired}
        onClick={async () => {
          setBusy(true)
          setError('')
          try {
            await saveForecastCheck(playerDatabase(slot), draft, revision)
          } catch (e) {
            setError(e instanceof Error ? e.message : '未能保存预测，请重试。')
          } finally {
            setBusy(false)
          }
        }}
      >
        {saved
          ? '已保存预测'
          : expired
            ? '已过目标时刻'
            : busy
              ? '正在保存…'
              : '保存这次预测'}
      </button>
      {error && <p role="alert">{error}</p>}
    </div>
  )
}

export function ForecastChecks({
  rows,
  error,
  timeline,
  aliases,
  zone,
}: {
  rows: ForecastCheck[]
  error: boolean
  timeline: HistoryTimeline
  aliases?: RecordAlias[]
  zone: string
}) {
  const [expanded, setExpanded] = useState(false)
  const changes = useMemo(
    () => (rows.length ? observedChanges(timeline.obs, timeline.known) : []),
    [rows.length, timeline],
  )
  if (error) return <p role="alert">预测对账读取失败，请重新打开此页。</p>
  if (!rows.length) return null
  return (
    <section
      className="mt-3 min-w-0 rounded-xl border border-slate-700 p-3 wrap-anywhere"
      aria-label="预测对账"
    >
      <h3 className="font-semibold">预测对账</h3>
      {(expanded ? rows : rows.slice(0, 1)).map((row) => {
        const id =
          aliases?.find((a) => a.id === row.originId)?.recordId ?? row.originId
        const reading = checkForecast(row, timeline, id, changes)
        const diff = reading.difference
        const approximate = reading.source === '插值'
        let headline = reading.status
        if (diff !== undefined) {
          if (diff === 0n)
            headline = approximate ? '插值与预测持平' : '与预测持平'
          else
            headline =
              reading.source +
              (diff > 0n ? '比预测高' : '比预测低') +
              (approximate ? '约 ' : ' ') +
              (diff > 0n ? diff : -diff).toLocaleString('zh-CN') +
              ' 级'
        }
        return (
          <article key={row.id} className="mt-2 border-t border-slate-700 py-2">
            <p className="text-sm">对账时刻 · {stamp(row.targetAt, zone)}</p>
            <strong className="block text-xl">{headline}</strong>
            {reading.notes.length > 0 && (
              <p className="my-1 font-semibold">{reading.notes.join(' · ')}</p>
            )}
            <dl className="mt-2 grid grid-cols-2 gap-2 text-sm">
              <div>
                <dt>当时预测</dt>
                <dd className="font-semibold">
                  {BigInt(row.predictedLevel).toLocaleString('zh-CN')} 级
                </dd>
              </div>
              <div>
                <dt>{reading.source ?? '到点读数'}</dt>
                <dd className="font-semibold">
                  {reading.level === undefined
                    ? '暂无读数'
                    : reading.level.toLocaleString('zh-CN') + ' 级'}
                </dd>
              </div>
            </dl>
          </article>
        )
      })}
      {rows.length > 1 && (
        <button
          type="button"
          aria-expanded={expanded}
          className="min-h-11"
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? '只看最新一份' : `查看全部 ${rows.length} 份对账`}
        </button>
      )}
    </section>
  )
}
