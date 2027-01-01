import { useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import { useApp } from '../../app/context'
import { problem } from '../../app/files'
import { check, checks, checkTarget, type CheckResult } from '../../domain/checks'
import type { Prediction } from '../../domain/forecast'
import { grouped } from '../../domain/power'
import { Card, Icon } from '../../ui/shared'
import type { View } from './inputs'
import { differenceText, moment } from './presentation'
import '../forecast.css'

type Scope = CheckResult['scope']

export function SaveCheck({ scope, prediction }: { scope: Scope; prediction: Prediction }) {
  const { line, data, record, snapshot, busy } = useApp()
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState<{ id: string; message: string }>()
  const locked = useRef(false)
  const candidate = useMemo(() => {
    if (
      !line.latest ||
      line.mixedPlayers ||
      !prediction.model ||
      !prediction.level ||
      prediction.at === undefined ||
      prediction.at <= line.asOf ||
      prediction.at !== checkTarget(line, scope)
    )
      return
    try {
      return check(line, prediction, scope)
    } catch (error) {
      return problem(error)
    }
  }, [line, prediction, scope])
  if (!candidate || prediction.at === undefined) return null
  if (typeof candidate === 'string')
    return (
      <p role="alert" className="error">
        {candidate}
      </p>
    )
  const { id } = candidate
  const saveLabel = '保存 ' + moment(prediction.at, data.settings.timeZone) + ' 的预测'
  const saved = data.entries.some((row) => row.id === id)

  async function save() {
    if (locked.current || saved || busy) return
    locked.current = true
    setFailure(undefined)
    setSaving(true)
    try {
      // Validate again at the click time, preserving the shown asOf and origin.
      const entry = check(line, prediction, scope, Date.now())
      await record(entry, snapshot)
    } catch (error) {
      setFailure({ id, message: problem(error) })
    } finally {
      locked.current = false
      setSaving(false)
    }
  }
  return (
    <>
      <button
        type="button"
        className="fc-save"
        aria-label={scope === 'overview' && !saved && !saving ? saveLabel : undefined}
        disabled={busy || saved || saving}
        onClick={save}
      >
        <Icon name={saved ? 'check2' : 'bookmark-plus'} />
        {saved
          ? '已保存预测'
          : saving
            ? '正在保存…'
            : scope === 'overview'
              ? '保存次日预测'
              : saveLabel}
      </button>
      {failure?.id === id && !saved && (
        <p className="error" role="alert">
          {failure.message}
        </p>
      )}
    </>
  )
}

function Receipt({
  item,
  zone,
  records,
}: {
  item: CheckResult
  zone: string
  records: string
}) {
  const { source, actual, difference, scenario } = item
  return (
    <article className="fc-receipt">
      <div className="between">
        <h3>对账时刻 · {moment(item.targetAt, zone)}</h3>
        <span className="small muted">{item.scope === 'overview' ? '概览' : '本轮预测'}</span>
      </div>
      <div className="row">
        <span>预测 {grouped(item.level)} 级</span>
        {source && actual && (
          <span>
            {source}
            {source === '插值' ? '约 ' : ' '}
            {grouped(actual)} 级
          </span>
        )}
      </div>
      {scenario && <p className="small">手动情景 · {scenario.rate} AA/天</p>}
      {source && difference !== undefined ? (
        <strong>{differenceText(source, difference)}</strong>
      ) : (
        <div className="between">
          <strong>{item.status}</strong>
          {item.status.includes('需补录历史') && (
            <Link to={records + '&add=history#entry'}>补录历史等级</Link>
          )}
        </div>
      )}
      {item.notes.length > 0 && <p className="small">{item.notes.join(' · ')}</p>}
      <details>
        <summary>核对记录</summary>
        <div className="fc-evidence small">
          <p>
            已保存于 {moment(item.createdAt, zone)} · {zone}
          </p>
          <p>
            预测起点 {moment(item.originAt, zone)} · {grouped(item.originLevel)} 级
          </p>
          {scenario && (
            <p>
              存档取样参数（手填速度不参与拟合） · 窗口 {scenario.windowHours} 小时 · 最短跨度{' '}
              {scenario.minSpanHours} 小时 · 最小间隔 {scenario.minPairMinutes} 分钟 · 过期阈值{' '}
              {scenario.staleHours} 小时 · 高风险阈值 {scenario.highRiskHours} 小时或起点等级的{' '}
              {scenario.highRiskLevelFactor} 倍
            </p>
          )}
          {item.points.map((point) => (
            <p key={point.id}>
              对账记录 {moment(point.at, zone)} · {grouped(point.level)} 级
            </p>
          ))}
        </div>
      </details>
    </article>
  )
}

export function CheckHistory({ scope, view = 'main' }: { scope: Scope; view?: View }) {
  const { data, asOf } = useApp()
  const [page, setPage] = useState(0)
  const history = useMemo(() => {
    try {
      return checks(data, asOf)
    } catch (error) {
      return problem(error)
    }
  }, [data, asOf])
  if (typeof history === 'string')
    return (
      <p id="checks" className="error" role="alert">
        对账读取失败，{history}
      </p>
    )
  if (!history.length) return null
  const records = '/records?from=' + scope + (view === 'main' ? '' : '&view=' + view)
  const pages = Math.ceil(history.length / 10)
  const active = Math.min(page, pages)
  const items = active ? history.slice((active - 1) * 10, active * 10) : history.slice(0, 1)
  return (
    <Card id="checks" title="预测对账" icon="journal-check">
      {items.map((item) => (
        <Receipt key={item.id} item={item} zone={data.settings.timeZone} records={records} />
      ))}
      {history.length > 1 && (
        <div className="between">
          <button
            type="button"
            className="small"
            onClick={() => setPage(active ? 0 : 1)}
            aria-expanded={!!active}
          >
            {active ? '只看最新一份' : '查看全部 ' + history.length + ' 份对账'}
          </button>
          {active > 0 && pages > 1 && (
            <div className="row">
              <button
                type="button"
                className="small"
                disabled={active <= 1}
                onClick={() => setPage(active - 1)}
              >
                上一页
              </button>
              <span className="small" aria-live="polite">
                {active} / {pages}
              </span>
              <button
                type="button"
                className="small"
                disabled={active >= pages}
                onClick={() => setPage(active + 1)}
              >
                下一页
              </button>
            </div>
          )}
        </div>
      )}
    </Card>
  )
}
