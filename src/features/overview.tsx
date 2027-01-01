import { useEffect, useMemo } from 'react'
import { Link, useLocation } from 'react-router'
import { useApp, useFields } from '../app/context'
import { growthProjection } from '../domain/roundTrend'
import { settlements } from '../domain/reports'
import { Card, Icon, PageTitle } from '../ui/shared'
import Curves from './curves'
import { CurrentSettlement } from './ledger'
import { GrowthReport } from './overview/GrowthReport'
import { MilestoneChart } from './overview/Milestones'
import { GrowthReview } from './overview/GrowthReview'
import { Latest, RoundStatus, Recent, Receipt } from './overview/Latest'
import { horizonHours } from './overview/Horizon'
import { CheckSummary, Projections } from './overview/Projections'
import { historyLink } from './overview/format'
import './overview.css'

function EmptyOverview({ intro, dismiss }: { intro: boolean; dismiss: () => void }) {
  const { tutorial, line } = useApp()
  const future = line.futureObservations
  return (
    <>
      <Card
        title={future ? '已存观测均在未来' : '尚无等级记录'}
        icon="journal-plus"
        className="ov-empty"
      >
        <p>记下等级和时间，下一次就能看到升了多少级、增加了多少理论神力。</p>
        <div className="actions">
          <Link className="button primary" to="/records?from=overview">
            <Icon name="plus-lg" />
            {future ? '记录当前等级' : '添加首条记录'}
          </Link>
          <Link className="button" to="/records#import">
            导入历史 TXT / CSV
          </Link>
        </div>
        {intro && (
          <div className="row small">
            <button type="button" className="quiet" onClick={() => tutorial('practice')}>
              3 步上手
            </button>
            <span className="muted">练习不写入存档</span>
            <button type="button" className="quiet" onClick={dismiss}>
              收起入门提示
            </button>
          </div>
        )}
      </Card>
      <CheckSummary />
    </>
  )
}

function FutureNotice() {
  const { line, slot } = useApp()
  if (!line.futureObservations) return null
  const { count, firstId } = line.futureObservations
  return (
    <p className="hint" role="status">
      {count} 条观测的时间晚于现在，未计入概览。请
      <Link to={historyLink(firstId, slot)}>核对时间和时区</Link>。
    </p>
  )
}

export default function Overview() {
  const { line, data, snapshot } = useApp()
  const { fields, set } = useFields('overview')
  const { hash } = useLocation()
  const panel =
    hash === '#milestones' || hash === '#growth-review'
      ? 'growth-review'
      : hash === '#report'
        ? 'report'
        : 'curves'
  const total = useMemo(() => settlements(line), [line])
  const projection = useMemo(() => growthProjection(line), [line])
  const hours = horizonHours(fields.horizonHours)
  const chooseHours = (h: number) => set('horizonHours', String(h))
  const needsBackup =
    data.observations.length > 0 &&
    fields.backupHint !== 'dismissed' &&
    (snapshot.backedUpAt === undefined || snapshot.backedUpAt < (snapshot.changedAt ?? 0))
  useEffect(() => {
    if (!hash) return
    const section = document.getElementById(hash.slice(1))
    const heading = section?.querySelector('h2')
    if (heading) {
      heading.tabIndex = -1
      heading.focus({ preventScroll: true })
    }
  }, [hash])
  return (
    <div className="stack ov-page">
      {line.latest ? (
        <h1 className="sr-only" tabIndex={-1}>
          成长概览
        </h1>
      ) : (
        <PageTitle title="成长概览" />
      )}
      <Receipt />
      <FutureNotice />
      {!line.latest ? (
        <EmptyOverview
          intro={fields.tutorial !== 'done'}
          dismiss={() => set('tutorial', 'done')}
        />
      ) : (
        <>
          <CurrentSettlement />
          <div className="ov-lead">
            <Latest total={total} />
            <Projections projection={projection} hours={hours} choose={chooseHours} />
          </div>
          <nav className="ov-jumps" aria-label="概览内导航">
            {(
              [
                ['curves', '实测曲线'],
                ['report', '本轮详情'],
                ['growth-review', '成长回顾'],
              ] as const
            ).map(([id, label]) => (
              <Link key={id} to={'#' + id} aria-current={panel === id ? 'location' : undefined}>
                {label}
              </Link>
            ))}
            <Link to="/records#history">查记录</Link>
          </nav>
          {panel === 'curves' && (
            <Curves projection={projection} horizonHours={hours} chooseHours={chooseHours} />
          )}
          {panel === 'report' && (
            <div id="report" className="grid ov-pair-grid">
              <GrowthReport />
              <RoundStatus total={total} />
              <Recent />
            </div>
          )}
          {panel === 'growth-review' && (
            <div className="grid ov-pair-grid">
              <GrowthReview />
              <MilestoneChart line={line} zone={data.settings.timeZone} />
            </div>
          )}
          {needsBackup && (
            <aside className="hint between">
              <p>记录仅存于本机，建议定期备份。</p>
              <div className="actions">
                <Link className="button" to="/settings#backup">
                  <Icon name="download" />
                  备份本档
                </Link>
                <button
                  type="button"
                  className="quiet"
                  onClick={() => set('backupHint', 'dismissed')}
                >
                  不再提醒
                </button>
              </div>
            </aside>
          )}
        </>
      )}
    </div>
  )
}
