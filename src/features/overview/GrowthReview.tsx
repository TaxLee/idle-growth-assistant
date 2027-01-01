import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import { useApp } from '../../app/context'
import { archive, score, type Hit, type Mark } from '../../domain/reports'
import { grouped } from '../../domain/power'
import { Card, Icon } from '../../ui/shared'
import { Keepsake } from './Keepsake'
import { briefLevel, declineLink, exactTime, historyLink, period, stamp } from './format'

function change(mark: Mark) {
  if (mark.needsReview) return '待核对'
  if (!mark.elapsed) return '与转生同刻'
  if (mark.delta === undefined) return '首次可比记录'
  if (mark.delta === 0) return '与第 ' + mark.previous + ' 轮用时相同'
  return (
    '比第 ' +
    mark.previous +
    ' 轮' +
    (mark.delta > 0 ? '少用 ' : '多用 ') +
    period(Math.abs(mark.delta))
  )
}

function Scorecard({ number }: { number: number }) {
  const { line, data, slot } = useApp()
  const summary = useMemo(() => score(line, number), [line, number])
  if (!summary) return null
  const { round, peak, record, elapsed, groups, marks } = summary
  const zone = data.settings.timeZone
  const decline = line.mistakes.findLast((span) => span.to.round === number)
  const highest = marks.at(-1)
  const records = marks.filter((m) => m.record).length
  return (
    <div className="ov-flow">
      <div className="ov-round-title">
        <div>
          <p className="muted small">第 {number} 轮 · 最高实测等级</p>
          <strong className="ov-emphasis">{peak ? briefLevel(peak) : '暂无实测'}</strong>
          {record && <span className="good small"> · 刷新当时最高等级</span>}
        </div>
        <p>{elapsed === undefined ? '缺少转生起点' : '整轮用时 · ' + period(elapsed)}</p>
      </div>
      {decline && (
        <div className="error">
          本轮有下降待核对。<Link to={declineLink(decline.to.id, slot)}>核对等级下降</Link>
        </div>
      )}
      {!groups.length && peak !== undefined && elapsed !== undefined && (
        <p className="small muted">这轮还没有记到千级。</p>
      )}
      {groups.map((group) => (
        <div className="ov-mark" key={group[0].point.id}>
          <div className="between">
            <strong>{group.map((mark) => briefLevel(mark.target)).join('、')}</strong>
            <span>{period(group[0].elapsed)}</span>
          </div>
          {group.map((m, i) => {
            const one = group.every(
              (x) =>
                x.previous === group[0].previous &&
                x.delta === group[0].delta &&
                x.record === group[0].record,
            )
            if (one && i > 0) return null
            return (
              <p key={String(m.target)} className="small muted">
                {one ? '' : briefLevel(m.target) + ' · '}
                {change(m)}
                {m.record && <span className="good"> · 刷新当时最佳</span>}
              </p>
            )
          })}
        </div>
      ))}
      <div className="between">
        <details className="ov-evidence">
          <summary>查看成绩依据</summary>
          <div className="ov-flow small">
            <p>
              {round.start === undefined ? '起点未记录' : stamp(round.start, zone) + ' 开始'} ·{' '}
              {stamp(round.end!, zone)} 转生
            </p>
            {elapsed !== undefined && <p>整轮用时 {exactTime(elapsed)}</p>}
            {groups.map((group) => (
              <p key={group[0].point.id}>
                {stamp(group[0].point.at, zone)} 首次记到 {grouped(group[0].point.level)} 级 ·{' '}
                {exactTime(group[0].elapsed)}
              </p>
            ))}
            <p>按首次记到里程碑的实测计算，只与此前可比轮次核对。实际达标可能更早。</p>
          </div>
        </details>
        {!line.mixedPlayers && (
          <Keepsake
            report={{
              kind: '转生成绩单',
              round: number,
              elapsed,
              peak,
              milestone: highest?.target,
              milestoneElapsed: highest?.elapsed,
              records,
              needsReview: round.declined,
            }}
          />
        )}
      </div>
    </div>
  )
}

function Best({ label, hit }: { label: string; hit?: Hit }) {
  const { slot } = useApp()
  return (
    <div className="between">
      <span className="muted small">最快记到{label}</span>
      {hit ? (
        <Link
          to={historyLink(hit.point.id, slot)}
          aria-label={'查看' + label + '最佳实测，第 ' + hit.round + ' 轮'}
        >
          第 {hit.round} 轮 · {period(hit.elapsed)} <Icon name="arrow-up-right" />
        </Link>
      ) : (
        <span>暂无可比记录</span>
      )}
    </div>
  )
}

type ReviewList = NonNullable<ReturnType<typeof archive>>
interface ArchiveProps {
  result: ReviewList
  expanded: boolean
  toggle: () => void
  select: (id: string, top: number) => void
  page: number
  changePage: (page: number) => void
}

function Archive({ result, expanded, toggle, select, page, changePage }: ArchiveProps) {
  const { line } = useApp()
  const {
    days,
    recordedDays,
    entries,
    starts,
    peak,
    peakRound,
    million,
    tenMillion,
    rounds,
    since,
  } = result
  const size = 50
  const limit = Math.ceil(rounds.length / size)
  const offset = Math.min(page, limit - 1) * size
  const rows = rounds
    .slice(Math.max(0, rounds.length - offset - (expanded ? size : 5)), rounds.length - offset)
    .reverse()
  return (
    <section aria-label="长期成长档案" className="ov-flow">
      <div>
        <p className="ov-emphasis">今天是第 {grouped(days)} 天</p>
        <p>
          从 {since} 起，其中 {grouped(recordedDays)} 天有等级实测。
        </p>
        <p className="muted small">
          {grouped(entries)} 条实测 · 已记 {grouped(starts)} 个转生起点 · 共{' '}
          {grouped(rounds.length)} 轮
        </p>
      </div>
      <div className="subtle ov-flow">
        <div className="between">
          <span className="muted small">最高实测等级</span>
          <strong>{peak ? '第 ' + peakRound + ' 轮 · ' + briefLevel(peak) : '暂无实测'}</strong>
        </div>
        <Best label="百万级" hit={million} />
        <Best label="千万级" hit={tenMillion} />
      </div>
      <div className="between">
        <h3>各轮最高等级</h3>
        {rounds.length > 5 && (
          <button
            type="button"
            className="small quiet"
            onClick={toggle}
            aria-expanded={expanded}
          >
            {expanded ? '只看最近五轮' : '展开全部轮次'}
          </button>
        )}
      </div>
      <ol className="ov-archive">
        {rows.map((row) => (
          <li key={row.id}>
            <div>
              <div className="between small">
                <span>
                  第 {row.number} 轮{row.needsReview && ' · 待核对'}
                </span>
                <strong>{row.peak ? briefLevel(row.peak) : '暂无实测'}</strong>
              </div>
              {row.peak && peak && (
                <div className="ov-track" aria-hidden="true">
                  <i style={{ width: Number((row.peak * 10000n) / peak) / 100 + '%' }} />
                </div>
              )}
            </div>
            {row.closed ? (
              <button
                type="button"
                data-ov-id={row.id}
                className="small"
                aria-label={'查看第 ' + row.number + ' 轮成绩单'}
                onClick={(e) => select(row.id, e.currentTarget.getBoundingClientRect().top)}
              >
                成绩单
              </button>
            ) : (
              <span className="muted small">进行中</span>
            )}
          </li>
        ))}
      </ol>
      {expanded && limit > 1 && (
        <div className="between">
          <button
            type="button"
            disabled={offset === 0}
            onClick={() => changePage(offset / size - 1)}
          >
            上一页
          </button>
          <span>
            {offset / size + 1} / {limit}
          </span>
          <button
            type="button"
            disabled={offset / size + 1 >= limit}
            onClick={() => changePage(offset / size + 1)}
          >
            下一页
          </button>
        </div>
      )}
      {!line.mixedPlayers && (
        <div>
          <Keepsake
            report={{
              kind: '长期成长档案',
              days,
              recordedDays,
              entries,
              starts,
              rounds: rounds.length,
              peak,
              peakRound,
              million: million?.elapsed,
              millionRound: million?.round,
              tenMillion: tenMillion?.elapsed,
              tenMillionRound: tenMillion?.round,
            }}
          />
        </div>
      )}
    </section>
  )
}

export function GrowthReview() {
  const { data, line } = useApp()
  const [selected, setSelected] = useState<string>()
  const [showArchive, setArchive] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [page, setPage] = useState(0)
  const ended = useMemo(() => line.rounds.filter((r) => r.end !== undefined), [line])
  const current =
    (selected ? ended.find((r) => r.points[0].id === selected) : undefined) ?? ended.at(-1)
  const limit = 100
  const range = Math.floor(((current?.number ?? 1) - 1) / limit)
  const choices = ended.slice(range * limit, (range + 1) * limit).reverse()
  const ranges = Array.from({ length: Math.ceil(ended.length / limit) }, (_, i) => i).reverse()
  const summary = useMemo(
    () => (showArchive ? archive(line, data.settings.timeZone) : undefined),
    [line, showArchive, data.settings.timeZone],
  )
  const panel = useRef<HTMLDivElement>(null)
  const picker = useRef<HTMLSelectElement>(null)
  const place = useRef<{ id: string; top: number } | null>(null)
  const pending = useRef(false)
  useLayoutEffect(() => {
    if (!pending.current) return
    pending.current = false
    if (!showArchive) {
      picker.current?.focus({ preventScroll: true })
      panel.current?.scrollIntoView?.({ block: 'start' })
    } else if (place.current) {
      const saved = place.current
      const row = Array.from(
        panel.current?.querySelectorAll<HTMLButtonElement>('[data-ov-id]') ?? [],
      ).find((button) => button.dataset.ovId === saved.id)
      if (!row) return
      row.focus({ preventScroll: true })
      window.scrollBy(0, row.getBoundingClientRect().top - saved.top)
    }
  }, [showArchive])
  if (!line.latest) return null
  return (
    <div className="ov-review" ref={panel}>
      <Card id="growth-review" title="成长回顾" icon="journal-bookmark">
        <div className="segmented" role="group" aria-label="回顾方式">
          <button type="button" aria-pressed={!showArchive} onClick={() => setArchive(false)}>
            转生成绩单
          </button>
          <button
            type="button"
            aria-pressed={showArchive}
            onClick={() => {
              pending.current = !showArchive
              setArchive(true)
            }}
          >
            长期成长档案
          </button>
        </div>
        {showArchive && summary ? (
          <Archive
            result={summary}
            expanded={expanded}
            page={page}
            changePage={(n) => {
              setPage(n)
              place.current = null
            }}
            toggle={() => {
              setPage(0)
              setExpanded(!expanded)
              place.current = null
            }}
            select={(id, top) => {
              place.current = { id, top }
              pending.current = true
              setSelected(id)
              setArchive(false)
            }}
          />
        ) : null}
        <section aria-label="转生成绩单" className="ov-flow" hidden={showArchive}>
          {current ? (
            <>
              {ranges.length > 1 && (
                <label className="ov-pick">
                  <span>回顾轮次范围</span>
                  <select
                    value={range}
                    onChange={(e) => {
                      const end = Math.min(
                        ended.length,
                        (Number(e.currentTarget.value) + 1) * limit,
                      )
                      setSelected(ended[end - 1].points[0].id)
                      place.current = null
                    }}
                  >
                    {ranges.map((i) => (
                      <option value={i} key={i}>
                        第 {i * limit + 1}–{Math.min((i + 1) * limit, ended.length)} 轮
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label className="ov-pick">
                <span>回顾已结束轮次</span>
                <select
                  ref={picker}
                  value={current.points[0].id}
                  onChange={(e) => {
                    setSelected(e.currentTarget.value)
                    place.current = null
                  }}
                >
                  {choices.map((r) => (
                    <option key={r.points[0].id} value={r.points[0].id}>
                      第 {r.number} 轮
                    </option>
                  ))}
                </select>
              </label>
              <Scorecard number={current.number} />
            </>
          ) : (
            <p>转生后就能回看上轮成绩。现在可以打开长期成长档案，查看已记录的实测。</p>
          )}
        </section>
      </Card>
    </div>
  )
}
