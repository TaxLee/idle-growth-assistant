import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { useApp } from '../../app/context'
import type { Timeline } from '../../domain/model'
import { grouped } from '../../domain/power'
import {
  belowResolution,
  canCompareHit,
  compareHits,
  footprints,
  targets,
  type Hit,
} from '../../domain/reports'
import { ZONE } from '../../domain/time'
import { Card } from '../../ui/shared'
import { briefLevel, declineLink, exactTime, period, stamp } from './format'
import '../overview.css'

function delta(current: Hit, previous: Hit) {
  const amount = previous.elapsed - current.elapsed
  const rounds = '第 ' + current.round + ' 轮'
  if (!amount) return rounds + '和第 ' + previous.round + ' 轮用时相同'
  return (
    rounds +
    '比第 ' +
    previous.round +
    ' 轮' +
    (amount > 0 ? '少用了 ' : '多用了 ') +
    period(Math.abs(amount))
  )
}

function Bars({
  hits,
  author,
  zone,
  line,
}: {
  hits: Hit[]
  author: boolean
  zone: string
  line: Timeline
}) {
  const { slot } = useApp()
  const { recent, first, best, previous } = compareHits(hits)
  const last = recent.at(-1)
  if (!last) return <p>还没有符合的记录。记下转生起点和达到里程碑的等级后再来查看。</p>
  const drop =
    !author && last.needsReview
      ? line.mistakes.findLast((span) => span.to.round === last.round)?.to
      : undefined
  const firstVisible = recent[0]
  const barTime = (hit: Hit) => (canCompareHit(hit) && !belowResolution(hit) ? hit.elapsed : 0)
  const maximum = Math.max(...recent.map(barTime), 1)
  const evidence = author
    ? recent
    : hits.filter((h) => recent.includes(h) || h === first || h === previous || h === best)
  return (
    <>
      <ol className="ov-bars">
        {recent.map((hit) => (
          <li key={hit.point.id}>
            <span>第 {hit.round} 轮</span>
            <div className="ov-track" aria-hidden="true">
              <i
                style={{ width: (barTime(hit) / maximum) * 100 + '%' }}
                data-latest={hit === last}
              />
            </div>
            <span>
              {period(hit.elapsed)}
              {hit.needsReview ? ' · 待核对' : hit.fit === 'unavailable' ? ' · 仅实测' : ''}
            </span>
          </li>
        ))}
      </ol>
      <div className="ov-flow">
        {last.needsReview ? (
          <p>
            待核对的轮次仅展示原始用时，暂停比较。
            {drop && <Link to={declineLink(drop.id, slot)}>核对第 {last.round} 轮下降</Link>}
          </p>
        ) : last.elapsed === 0 ? (
          <p>这次达标与转生同刻，暂不比较用时。</p>
        ) : last.fit === 'unavailable' ? (
          <p>本轮缺少可拟合的连续记录，仅显示实测用时，不参与比较。</p>
        ) : belowResolution(last) ? (
          <p>拟合用时不足 1 秒，暂不比较快慢。</p>
        ) : author ? (
          firstVisible !== last &&
          canCompareHit(firstVisible) && <strong>{delta(last, firstVisible)}</strong>
        ) : previous ? (
          <>
            <strong>{delta(last, previous)}</strong>
            {first && previous !== first && <p>{delta(last, first)}</p>}
          </>
        ) : (
          <p>已记下首轮用时，下一轮达标后就能比较。</p>
        )}
        {!author && best && (
          <p className="good">
            个人最佳 · 第 {best.round} 轮 · {period(best.elapsed)}
          </p>
        )}
      </div>
      <details>
        <summary>查看记录依据</summary>
        <div className="ov-flow small">
          {evidence.map((hit) => {
            const fit = hit.fit === 'unavailable' ? undefined : hit.fit
            const recorded = fit?.recordedElapsed ?? hit.elapsed
            const start = hit.point.at - recorded
            return (
              <div key={hit.point.id}>
                <strong>
                  第 {hit.round} 轮 · {grouped(hit.point.level)} 级
                </strong>
                <p>
                  {stamp(start, zone)} 起，{stamp(hit.point.at, zone)} 首次记到，用时{' '}
                  {exactTime(recorded)}。
                </p>
                {fit && (
                  <p>
                    段内拟合 · 从 {stamp(fit.from.at, zone)} 的 {grouped(fit.from.level)} 级到{' '}
                    {grouped(hit.point.level)} 级，
                    {belowResolution(hit) ? (
                      '用时不足 1 秒。'
                    ) : (
                      <>
                        约在 {stamp(start + hit.elapsed, zone)} 达标，用时{' '}
                        {exactTime(hit.elapsed)}。
                      </>
                    )}
                  </p>
                )}
              </div>
            )
          })}
          <p className="muted">
            从转生起点计时。恰好记到目标等级时用实测时间，跳过目标时按前后两笔的理论神力变化估算。记录间隔越长，估算误差可能越大。
          </p>
        </div>
      </details>
    </>
  )
}

interface Props {
  line: Timeline
  author?: boolean
  zone?: string
}
export function MilestoneChart({ line, author = false, zone = ZONE }: Props) {
  const [choice, choose] = useState<string>()
  const initial = useMemo(() => {
    if (author) return '10000000'
    let high = 0n
    let second = 0n
    for (const round of line.rounds) {
      if (round.start === undefined) continue
      let peak = 1n
      for (const p of round.points) {
        if (p.synthetic) continue
        const level = BigInt(p.level)
        if (level > peak) peak = level
      }
      if (peak > high) [high, second] = [peak, high]
      else if (peak > second) second = peak
    }
    if (!high) return
    // The runner-up peak is the highest level measured in at least two rounds.
    return String(
      targets.findLast((t) => t <= second) ?? targets.findLast((t) => t <= high) ?? targets[0],
    )
  }, [author, line])
  const selected = choice ?? initial
  const hits = useMemo(
    () => (selected ? footprints(line, BigInt(selected)) : []),
    [selected, line],
  )
  if (!initial) return null
  const chart = (
    <div className="ov-flow">
      <label className="ov-pick">
        <span>拟合达标用时</span>
        <select
          aria-label="切换里程碑"
          value={selected}
          onChange={(e) => choose(e.currentTarget.value)}
        >
          {targets.map((target) => (
            <option key={String(target)} value={String(target)}>
              {briefLevel(target)}
            </option>
          ))}
        </select>
      </label>
      <Bars key={selected} hits={hits} author={author} zone={zone} line={line} />
    </div>
  )
  return author ? (
    chart
  ) : (
    <Card title="我的成长足迹" icon="signpost-split" id="milestones">
      {chart}
    </Card>
  )
}

export function AuthorMilestones({ line }: { line?: Timeline }) {
  const [sample, setSample] = useState<Timeline>()
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState(false)
  async function load() {
    setFailed(false)
    try {
      const { authorTimeline } = await import('../guides/example')
      setSample(await authorTimeline())
    } catch {
      setFailed(true)
    }
  }
  const source = line ?? sample
  return (
    <details
      onToggle={(e) => {
        const opened = e.currentTarget.open
        setOpen(opened)
        if (opened && !source) void load()
      }}
    >
      <summary>
        <span>查看作者实测示例</span>
        {/* This fixed example is checked against the lazy history in GrowthReport.test.tsx. */}
        {!open && !line && (
          <span className="muted small">
            {' '}
            · 按拟合用时，第 17 轮升到千万级比第 15 轮少用了 90.1 小时
          </span>
        )}
      </summary>
      {open && (
        <div className="ov-flow">
          <p className="small muted">截至北京时间 2026-12-08 10:02 的作者记录，仅供演示。</p>
          {source ? (
            <MilestoneChart line={source} author />
          ) : failed ? (
            <div role="alert">
              示例加载失败。
              <button type="button" onClick={() => void load()}>
                重试
              </button>
            </div>
          ) : (
            <p role="status">正在读取作者示例…</p>
          )}
        </div>
      )}
    </details>
  )
}
