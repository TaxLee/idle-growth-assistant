import { TutorialLauncher } from '../tutorial/TutorialLauncher'
import { RealmBackdrop } from '../app/RealmBackdrop'
import { RoundComparisonCard } from '../components/RoundComparisonCard'
import { compareLastRounds } from '../analysis/roundComparison'
import { timelineAt } from '../domain/timeline'
import { liveRoundRate } from '../forecast/liveForecast'
import { defaultForecastSettings } from '../forecast/predict'
import { useMemo } from 'react'
import { useHistorySnapshot } from '../app/useHistorySnapshot'
import { Link, useLocation } from 'react-router'
import { useSlot } from '../app/useSlot'
import { summarizeHistory } from '../analysis/overview'
import { ObservationChart } from '../components/ObservationChart'
import { Icon } from '../components/Icon'
import { powerFromLevel } from '../domain/power'
import { formatInstant } from '../format/instant'
import { formatGamePower } from '../format/scenarioPower'
import { OverviewForecast } from '../components/forecast/OverviewForecast'
import { useWorkspace } from '../app/useWorkspace'

import { RealmArtwork } from '../components/RealmArtwork'

function duration(ms: number) {
  if (ms > 0 && ms < 60000) return `${Math.floor(ms / 1000)} 秒`
  const mins = Math.floor(ms / 60000)
  return `${Math.floor(mins / 60)} 小时 ${mins % 60} 分`
}

const recordLevel = '/records?add=level&return=overview'

function OverviewActions({ first = false }: { first?: boolean }) {
  return (
    <div className="overview-actions">
      <Link className="mist-action" to={recordLevel}>
        <Icon name="plus" />
        {first ? '添加首条记录' : '记录等级'}
      </Link>
      <Link className="skin-shortcut" to="/settings#skin-heading">
        <Icon name="palette" />
        皮肤设置
      </Link>
    </div>
  )
}

function EmptyOverview({ firstVisit }: { firstVisit: boolean }) {
  const { values, write } = useWorkspace()
  const tutorial = firstVisit && values['overview.tutorial'] !== 'done'
  return (
    <div className="empty-overview">
      <section className="ridge-hero empty-hero">
        <h2>尚无等级记录</h2>
        <OverviewActions first />
      </section>
      <div className="empty-shortcuts">
        <Link
          className="shortcut"
          to="/records#import"
          aria-label="导入历史 TXT / CSV"
        >
          <Icon name="upload" />
          <span>
            <strong>导入历史 TXT / CSV</strong>
          </span>
          <Icon name="arrow" />
        </Link>
        <Link className="shortcut" to="/guides" aria-label="了解计算规则">
          <Icon name="guides" />
          <span>
            <strong>了解计算规则</strong>
          </span>
          <Icon name="arrow" />
        </Link>
      </div>
      {tutorial && (
        <section
          className="first-steps overview-panel"
          aria-labelledby="tutorial-title"
        >
          <h2 id="tutorial-title">第一次用成长助手</h2>
          <TutorialLauncher />
          <button onClick={() => write({ 'overview.tutorial': 'done' })}>
            收起入门提示
          </button>
        </section>
      )}
    </div>
  )
}

export function OverviewPage() {
  const { snapshot, error, retry, asOf } = useHistorySnapshot()
  const { values } = useWorkspace()
  const staleHours = defaultForecastSettings.staleHours
  const timeline = useMemo(
    () => snapshot && timelineAt(snapshot, asOf),
    [snapshot, asOf],
  )
  const summary = useMemo(
    () =>
      timeline &&
      summarizeHistory(
        timeline.sourceObservations,
        timeline.sourceEvents,
        asOf,
        staleHours,
        timeline,
      ),
    [asOf, staleHours, timeline],
  )
  const rate = useMemo(() => timeline && liveRoundRate(timeline), [timeline])
  const comparison = useMemo(
    () => timeline && compareLastRounds(timeline),
    [timeline],
  )
  const zone = snapshot?.settings.timeZone ?? 'Asia/Shanghai'
  const { state } = useLocation()
  const slot = useSlot()
  const receipt = state?.savedLevel
  const savedLevel =
    receipt?.slot === slot.id
      ? snapshot?.observations.find((row) => row.id === receipt.id)
      : undefined
  const last = summary?.last
  const raw = last && powerFromLevel(BigInt(last.level))
  const current = summary?.current
  const first = current?.observations[0]
  const currentLast = current?.observations.at(-1)
  const start = current?.startTime ?? current?.observations[0]?.time.timestamp
  const span =
    start !== undefined && currentLast
      ? duration(currentLast.time.timestamp - start)
      : '等待本轮记录'
  const realm = summary?.context.state.realmName
  return (
    <div className="mist-dashboard">
      <div className="mist-heading">
        <h1>成长概览</h1>
        {last && <OverviewActions />}
      </div>
      {error ? (
        <p role="alert">
          本地历史读取失败。<button onClick={retry}>重新读取</button>
        </p>
      ) : !summary || !snapshot || !timeline || !rate ? (
        <p role="status">正在读取本地历史…</p>
      ) : (
        <>
          {savedLevel && (
            <section
              className="overview-panel saved-level"
              aria-label="刚保存的等级"
            >
              <div role="status">
                <h2>刚保存的等级</h2>
                <strong>
                  {BigInt(savedLevel.level).toLocaleString('zh-CN')} 级
                </strong>
                <p>记录时间 · {formatInstant(savedLevel.time, zone)}</p>
              </div>
              <Link
                className="skin-shortcut"
                to={
                  recordLevel +
                  '&' +
                  new URLSearchParams({ edit: savedLevel.id, slot: slot.id })
                }
              >
                修改这条记录
              </Link>
            </section>
          )}
          {comparison && <RoundComparisonCard result={comparison} />}
          {!last && (
            <EmptyOverview
              firstVisit={
                !snapshot.events.length &&
                !snapshot.observations.length &&
                !snapshot.sources.length &&
                !snapshot.deletions.length &&
                !Object.keys(values).some((key) => !key.startsWith('overview.'))
              }
            />
          )}
          <div className="mist-board">
            <section aria-label="最后观测" className="mist-observed">
              <div className="realm-card mist-panel">
                <RealmBackdrop />
                <RealmArtwork name={realm} />
                <h2>当前秘境</h2>
                <strong>
                  {realm ??
                    (summary.context.uncertainTypes.includes('realm_change')
                      ? '待核实'
                      : '未记录')}
                </strong>
              </div>
              <div className="mist-stat mist-level">
                <h2>最后实测等级</h2>
                <strong>
                  {last ? BigInt(last.level).toLocaleString('zh-CN') : '—'}
                </strong>
                <small>
                  {last
                    ? formatInstant(last.time, zone) + ' · ' + zone
                    : '等待首条等级记录'}
                </small>
              </div>
              <div className="mist-stat mist-power">
                <h2>最后理论神力</h2>{' '}
                <strong>
                  {raw !== undefined ? formatGamePower(raw) : '—'}
                </strong>
                {raw !== undefined && (
                  <details>
                    <summary
                      aria-label={
                        '查看原始神力，理论神力 ' + formatGamePower(raw)
                      }
                    >
                      查看原始神力
                    </summary>
                    <small>{String(raw)}</small>
                  </details>
                )}
              </div>
            </section>
            <section aria-label="本轮状态" className="mist-cycle">
              <span>
                本轮记录 <b>{current?.observations.length ?? 0} 条</b> · {span}
              </span>
              <details>
                <summary>本轮详情</summary>
                {summary.settled !== undefined && (
                  <p>
                    历次实际结算合计（{summary.settlementCount} 笔）{' '}
                    {formatGamePower(summary.settled)}
                  </p>
                )}
                <p>
                  秘境 {realm ?? '未记录'} · 异能{' '}
                  {summary.context.state.talentTier ?? '未记录'}{' '}
                  {summary.context.state.expBonusDisplay}
                </p>
                {current?.startTime !== undefined && first && (
                  <p>转生时刻 {formatInstant(first.time, zone)}</p>
                )}
              </details>
              {summary.futureCount > 0 && (
                <p>
                  有 {summary.futureCount} 条观测的时间晚于现在。
                  <Link to="/records">核对记录时间</Link>
                </p>
              )}
              {summary.stale && <p>已超过 {staleHours} 小时，建议补记</p>}
              {summary.changed && (
                <p>秘境或其他条件已变化，请记一次现在的等级。</p>
              )}
              {summary.suggestions.length > 0 && (
                <Link to="/records#boundaries">
                  核对 {summary.suggestions.length} 次等级下降
                </Link>
              )}
            </section>
            <OverviewForecast
              timeline={timeline}
              revision={snapshot.revision}
              aliases={snapshot.aliases}
              rate={rate}
              asOf={asOf}
              zone={zone}
            />
            <ObservationChart
              summary={summary}
              rate={rate.timed ?? rate}
              zone={zone}
            />
            <section
              className="overview-panel recent-records"
              aria-label="最近等级记录"
            >
              <h2 id="recent-title">最近观测</h2>
              {!last && <p>等待首条等级记录。</p>}
              <ul>
                {summary.recentObservations.map((row) => {
                  const time = formatInstant(row.time, zone)
                  return (
                    <li key={row.id}>
                      <time
                        dateTime={new Date(row.time.timestamp).toISOString()}
                        title={time + ' · ' + zone}
                      >
                        {time.slice(5)}
                      </time>
                      <span>
                        {BigInt(row.level).toLocaleString('zh-CN')}{' '}
                        <small>级</small>
                      </span>
                    </li>
                  )
                })}
              </ul>
              <Link className="panel-link" to="/records#history-list">
                查看历史列表
                <Icon name="arrow" />
              </Link>
              <div className="overview-actions">
                <Link to="/records?add=rebirth&return=overview">记录 1 级</Link>
              </div>
            </section>

            <section className="overview-panel growth-rate">
              <h2>本段日均神力增长</h2>
              {summary.rate !== undefined && summary.recent ? (
                <>
                  <p className="my-2 wrap-anywhere text-xl text-slate-100">
                    {summary.rate}{' '}
                    <span className="text-base text-slate-300">AA/天</span>
                  </p>
                  <p className="text-sm">
                    {formatInstant(summary.recent.observations[0].time, zone)}{' '}
                    至{' '}
                    {formatInstant(
                      summary.recent.observations.at(-1)!.time,
                      zone,
                    )}{' '}
                    · {zone}
                  </p>
                </>
              ) : (
                <p className="mt-2 text-sm">
                  {summary.context.uncertain
                    ? '环境变更时刻待核实。'
                    : '需要同一环境段内两个不同时刻的等级记录。'}{' '}
                  <Link to="/records">查看记录</Link>
                </p>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  )
}
