import { useState } from 'react'
import { detailPage, type CurveRow, type Track } from '../../domain/curves'
import { grouped, formatPower } from '../../domain/power'
import { Icon } from '../../ui/shared'
import { ageText, rateText, stamp, styleFor, type Metric } from './graph'

export function Pager({
  total,
  page,
  change,
  prev = '上一页',
  next = '下一页',
  size = 20,
}: {
  total: number
  page: number
  change: (n: number) => void
  prev?: string
  next?: string
  size?: number
}) {
  const pages = Math.ceil(total / size)
  if (pages <= 1) return null
  return (
    <div className="curves-pager">
      <button
        className="small"
        aria-label={prev}
        title={prev}
        disabled={page === 0}
        onClick={() => change(page - 1)}
      >
        <Icon name="chevron-left" />
      </button>
      <span aria-live="polite">
        {page + 1} / {pages}
      </span>
      <button
        className="small"
        aria-label={next}
        title={next}
        disabled={page >= pages - 1}
        onClick={() => change(page + 1)}
      >
        <Icon name="chevron-right" />
      </button>
    </div>
  )
}

export function Swatch({ round }: { round: number }) {
  const style = styleFor(round)
  return (
    <span
      aria-hidden="true"
      className={'curves-swatch curves-' + style.symbol}
      style={{ color: style.color, borderTopStyle: style.line }}
    />
  )
}

// Reverse only the visible page. Tracks themselves stay chronological.
export function newestPage(tracks: Track[], page: number, size: number) {
  const end = tracks.length - page * size
  return tracks.slice(Math.max(0, end - size), end).reverse()
}

export function Legend({
  tracks,
  active,
  toggle,
}: {
  tracks: Track[]
  active: Set<string>
  toggle: (track: Track) => void
}) {
  const [index, set] = useState(0)
  const size = 4
  const page = Math.min(index, Math.max(0, Math.ceil(tracks.length / size) - 1))
  if (!tracks.length) return null
  return (
    <div role="group" aria-label="轮次图例" className="curves-legend">
      {newestPage(tracks, page, size).map((track) => (
        <button
          className="small"
          key={track.id}
          onClick={() => toggle(track)}
          aria-pressed={active.has(track.id)}
        >
          <Swatch round={track.round.number} />第 {track.round.number} 轮
        </button>
      ))}
      <Pager
        total={tracks.length}
        size={size}
        page={page}
        change={set}
        prev="上一组图例"
        next="下一组图例"
      />
    </div>
  )
}

function Detail({
  sample,
  metric,
  aligned,
  zone,
}: {
  sample: CurveRow
  metric: Metric
  aligned: boolean
  zone: string
}) {
  const { point, span, x } = sample
  const round = '第 ' + point.round + ' 轮'
  if (metric === 'rate' && span)
    return (
      <li>
        <strong>
          {round}
          {aligned && ' · ' + ageText(x - span.elapsed).slice(0, -2) + '–' + ageText(x)}
        </strong>
        <span>
          {stamp(span.from.at, zone)} 至 {stamp(point.at, zone)}
        </span>
        <span>
          {grouped(span.from.level)} 级 → {grouped(point.level)} 级
        </span>
        <strong>{rateText(span)}</strong>
        <span>
          原始神力增量 {String(span.delta)} · 相隔 {span.elapsed / 1000} 秒
        </span>
        {span.issue === 'slowdown' && <span className="danger">末段降速 · 拟合时排除</span>}
      </li>
    )
  return (
    <li>
      <strong>
        {round} · {point.synthetic ? '转生起点' : '实测'} · {grouped(point.level)} 级
      </strong>
      <span>
        {stamp(point.at, zone)}
        {aligned && ' · 转生后 ' + ageText(x)}
      </span>
      <span>理论神力 {formatPower(point.power)}</span>
      <span className="muted">原始神力 {String(point.power)}</span>
    </li>
  )
}

export function Details({
  rows,
  metric,
  aligned,
  zone,
  unsafe,
}: {
  rows: CurveRow[]
  metric: Metric
  aligned: boolean
  zone: string
  unsafe: boolean
}) {
  const [open, expand] = useState(unsafe)
  const [index, set] = useState(0)
  if (!rows.length) return null
  const page = Math.min(index, Math.floor((rows.length - 1) / 20))
  const label = metric === 'power' ? '原始观测' : metric === 'level' ? '等级明细' : '增速明细'
  return (
    <details
      className="curves-details"
      open={open}
      onToggle={(e) => expand(e.currentTarget.open)}
    >
      <summary>
        {label}（{rows.length}）
      </summary>
      {open && (
        <>
          <p className="small muted">按记录时间从新到旧 · {zone}</p>
          <Pager total={rows.length} page={page} change={set} />
          <ol className="curves-list small">
            {detailPage(rows, page).map((sample) => (
              <Detail
                key={sample.point.id}
                sample={sample}
                metric={metric}
                aligned={aligned}
                zone={zone}
              />
            ))}
          </ol>
        </>
      )}
    </details>
  )
}
