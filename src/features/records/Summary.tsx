import { useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { useApp } from '../../app/context'
import type { Interval, Round } from '../../domain/model'
import { grouped } from '../../domain/power'
import { formatLocal } from '../../domain/time'
import { cycleId, roundSegments } from './list'
import { recordLink } from './links'

function roundTime(at: number, zone: string) {
  return formatLocal(at, zone, at % 60000 ? 'second' : 'minute').replace('T', ' ')
}

function RoundSummary({ round }: { round: Round }) {
  const { data, line } = useApp()
  const zone = data.settings.timeZone
  const parts = roundSegments(round, line.mixedPlayers)
  const highest = parts.reduce<string | undefined>((value, segment) => {
    if (!segment.highest) return value
    return !value || BigInt(segment.highest) > BigInt(value) ? segment.highest : value
  }, undefined)
  const last = round.points.at(-1)
  return (
    <li className="records-evidence">
      <strong>
        第 {round.number} 轮 · {round.end !== undefined ? '已完成' : '进行中'}
      </strong>
      <p>转生起点 {round.start === undefined ? '未记录' : roundTime(round.start, zone)}</p>
      {last && (
        <p>
          最后记录 {roundTime(last.at, zone)} · {grouped(last.level)} 级
        </p>
      )}
      <p>本轮最高实测 {highest ? grouped(highest) + ' 级' : '未记录'}</p>
      {round.finalLevel && (
        <p>
          转生前 {grouped(round.finalLevel)} 级（{round.confirmed ? '已确认' : '估计'}）
        </p>
      )}
      {parts.map((part, i) => (
        <p key={part.first.id}>
          第 {i + 1} 段日均理论神力增长 · {part.daily ?? '暂无可比较的实测'}
        </p>
      ))}
    </li>
  )
}

export function Rounds() {
  const { line } = useApp()
  const [open, setOpen] = useState(false)
  const [count, show] = useState(12)
  if (!line.rounds.length) return null
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>查看每一轮的记录</summary>
      {open && (
        <>
          <ul className="small records-rounds">
            {line.rounds
              .slice(-count)
              .reverse()
              .map((round) => (
                <RoundSummary key={cycleId(round)} round={round} />
              ))}
          </ul>
          {count < line.rounds.length && (
            <button type="button" onClick={() => show(count + 12)}>
              查看更早轮次
            </button>
          )}
        </>
      )}
    </details>
  )
}

function Decline({ gap, focus }: { gap: Interval; focus: boolean }) {
  const { data, slot } = useApp()
  const zone = data.settings.timeZone
  const [query] = useSearchParams()
  const navigate = useNavigate()
  const [later, setLater] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (focus) {
      ref.current?.focus({ preventScroll: true })
      ref.current?.scrollIntoView?.({ block: 'center' })
    }
  }, [focus])
  const { from, to } = gap
  const name = grouped(from.level) + ' 级 → ' + grouped(to.level) + ' 级'
  return (
    <div
      className="records-decline"
      tabIndex={-1}
      role="group"
      ref={ref}
      aria-label={'核对下降 · ' + name}
    >
      <strong>
        {name} · 下降 {grouped(BigInt(from.level) - BigInt(to.level))} 级
      </strong>
      <p className="small">
        {roundTime(from.at, zone)} → {roundTime(to.at, zone)}
      </p>
      {later ? (
        <div className="between">
          <span>已保留原记录，仍待核对。</span>
          <button type="button" className="small" onClick={() => setLater(false)}>
            继续核对
          </button>
        </div>
      ) : (
        <div className="actions">
          <button
            type="button"
            className="small"
            onClick={() => navigate(recordLink(query, slot, { edit: from.id }))}
          >
            编辑上条
          </button>
          <button
            type="button"
            className="small"
            onClick={() => navigate(recordLink(query, slot, { edit: to.id }))}
          >
            核对并编辑
          </button>
          <button
            type="button"
            className="small"
            onClick={() => navigate(recordLink(query, slot, { repair: to.id }))}
          >
            确实转生，补记 1 级
          </button>
          <button type="button" className="small quiet" onClick={() => setLater(true)}>
            暂时保留
          </button>
        </div>
      )}
    </div>
  )
}

export function Declines({ target, focus }: { target: string | null; focus: boolean }) {
  const { line } = useApp()
  const [count, show] = useState(3)
  const entries = line.mistakes
  const active = target ? entries.find((gap) => gap.to.id === target) : entries.at(-1)
  if (!entries.length && !target) return null
  const rows = entries.slice(-count).reverse()
  if (active && !rows.includes(active)) rows.unshift(active)
  return (
    <div id="decline" className="stack">
      {!active && target && <p className="hint">找不到这次下降，请核对当前档位和最新记录。</p>}
      {entries.length > 0 && <strong>有 {entries.length} 次等级下降需要核对</strong>}
      {rows.map((gap) => (
        <Decline key={gap.to.id} gap={gap} focus={focus && gap === active} />
      ))}
      {rows.length < entries.length && (
        <button type="button" onClick={() => show(count + 6)}>
          查看更早的下降
        </button>
      )}
    </div>
  )
}
