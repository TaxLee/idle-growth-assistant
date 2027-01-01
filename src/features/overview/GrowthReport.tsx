import { Link } from 'react-router'
import { useApp } from '../../app/context'
import { calculatorGoalState } from '../../app/goals'
import { recentGrowth } from '../../domain/reports'
import { formatPower, grouped } from '../../domain/power'
import { HOUR } from '../../domain/time'
import { Card, Icon } from '../../ui/shared'
import { Keepsake } from './Keepsake'
import { briefLevel, declineLink, exactTime, period, stamp, validGoal } from './format'
import '../overview.css'

interface Props {
  compact?: boolean
  goal?: string
  recordId?: string
}

function Goal({
  compact,
  target,
  remaining,
  notice,
  paused,
}: {
  compact?: boolean
  target?: bigint
  remaining?: bigint
  notice?: string
  paused: boolean
}) {
  if (!target)
    return compact ? null : (
      <p className="small muted">
        {notice ? (
          <>
            {notice} <Link to="/calculator#goal">核对目标</Link>
          </>
        ) : (
          <>
            <Link to="/calculator#goal">设目标</Link>，下次记录就能看到还差多少级。
          </>
        )}
      </p>
    )
  const progress = !paused && remaining !== undefined
  return (
    <div className="ov-goal">
      <div className="between small">
        {progress ? (
          <strong>
            {remaining > 0n ? '距目标还差 ' + grouped(remaining) + ' 级' : '本次实测已达标'}
          </strong>
        ) : (
          <span>{paused ? '核对后再看实测进度' : '记录等级后可查看目标差距'}</span>
        )}
        <span>目标 {briefLevel(target)}</span>
        {!compact && <Link to="/calculator#goal">改目标</Link>}
      </div>
      {progress && (
        <progress
          aria-label="等级目标进度"
          max="10000"
          value={Number(((target - remaining) * 10000n) / target)}
        />
      )}
    </div>
  )
}

export function GrowthReport({ recordId, compact, goal }: Props) {
  const { data, line, slot } = useApp()
  const saved = goal === undefined ? calculatorGoalState(data) : undefined
  const target = validGoal(goal ?? saved?.level)
  const result = recentGrowth(line, target, recordId)
  if (!result) return null
  const {
    point,
    first,
    before,
    elapsed,
    gain,
    powerGain,
    powerHourly,
    hourly,
    crossed,
    span,
    total,
    kind,
    remaining,
    decline,
  } = result
  const zone = data.settings.timeZone
  const content = (
    <div
      className="ov-flow"
      role={compact ? 'region' : undefined}
      aria-label={compact ? '最近实测变化' : undefined}
    >
      {kind === 'start' ? (
        <>
          <strong>已记下转生起点 · 1 级</strong>
          <p>再记录两笔同轮实测，就能看到挂机战报。</p>
        </>
      ) : (
        <>
          <div className="between">
            <strong>
              {kind === 'interval' ? '挂机战报' : kind === 'first' ? '本轮第一笔' : '本轮成长'}
            </strong>
            <span className="small muted">
              {recordId ? '本次实测' : '最近实测'} · {grouped(point.level)} 级
            </span>
          </div>
          {kind === 'first' && (
            <p>理论神力 {formatPower(point.power)}。再记一笔，就能查看这段时间的变化。</p>
          )}
          {kind === 'same' && <p>两笔记录在同一时刻，保留先后顺序，暂不测速。</p>}
          {kind === 'mixed' && (
            <p className="error">
              请先在<Link to="/records#history">记录页</Link>核对不同的玩家 ID。
            </p>
          )}
          {decline && (
            <div className="error ov-flow">
              <p>第 {point.round} 轮有等级下降待核对，暂不比较快慢。</p>
              <p>
                {grouped(decline.from.level)} 级 → {grouped(decline.to.level)} 级
              </p>
              <Link to={declineLink(decline.to.id, slot)}>核对等级下降</Link>
            </div>
          )}
          {kind === 'interval' &&
            elapsed !== undefined &&
            gain !== undefined &&
            powerGain !== undefined &&
            before && (
              <>
                <div>
                  <div className="ov-emphasis">
                    最近 {period(elapsed)}
                    {gain ? '升了 ' + briefLevel(gain) : '等级不变'}
                  </div>
                  <p>
                    新增理论神力 +{formatPower(powerGain)}
                    {powerGain > 0n && point.power < 1000000n && (
                      <span className="small muted ov-step">
                        {grouped(before.power)} → {grouped(point.power)}
                      </span>
                    )}
                  </p>
                </div>
                {hourly !== undefined && powerHourly !== undefined ? (
                  <p className="small muted">
                    {hourly === 0n
                      ? '平均每小时升不到 1 级'
                      : '平均每小时升约 ' + briefLevel(hourly)}{' '}
                    · 理论神力{powerHourly === 0n ? '不到 1' : '约 ' + formatPower(powerHourly)}
                    /小时
                  </p>
                ) : result.changed ? (
                  <p className="small muted">两笔实测的条件有变或时间不明，不比较速度。</p>
                ) : elapsed < HOUR / 6 && gain > 0n ? (
                  <p className="small muted">间隔不足 10 分钟，不折算每小时速度。</p>
                ) : null}
                {crossed && (
                  <p className="good">
                    <Icon name="flag" /> 本轮首次记到 {briefLevel(crossed)}
                  </p>
                )}
                {first !== before && span > 0 && (
                  <p>
                    {first.level === '1' ? '转生以来' : '从本轮首笔算起'}，{period(span)}升了{' '}
                    {briefLevel(total)}
                  </p>
                )}
                <div className="between">
                  <details className="ov-evidence">
                    <summary>查看战报依据</summary>
                    <div className="ov-flow small">
                      <p>
                        {stamp(before.at, zone)} · {grouped(before.level)} 级 · 理论神力{' '}
                        {grouped(before.power)}
                      </p>
                      <p>
                        {stamp(point.at, zone)} · {grouped(point.level)} 级 · 理论神力{' '}
                        {grouped(point.power)}
                      </p>
                      <p>
                        实测间隔 {exactTime(elapsed)}，新增理论神力 {grouped(powerGain)}。
                      </p>
                      {powerHourly !== undefined && (
                        <p>
                          折算每小时
                          {powerHourly === 0n ? '不到 1' : '约 ' + grouped(powerHourly)}。
                        </p>
                      )}
                      <p className="muted">
                        间隔按两笔记录的时间差计算，无法区分在线和离线。理论神力按等级立方计算，实际到账另记。
                      </p>
                    </div>
                  </details>
                  <Keepsake
                    report={{
                      kind: '挂机战报',
                      round: point.round,
                      level: BigInt(point.level),
                      gain,
                      elapsed,
                      powerGain,
                      hourly,
                      remaining,
                    }}
                  />
                </div>
              </>
            )}
          {!compact && first.level !== '1' && (
            <p className="muted small">
              本轮从中途开始记录。转生时记下 1 级，就能比较各轮用时。
            </p>
          )}
        </>
      )}
      {kind !== 'mixed' && (
        <Goal
          compact={compact}
          target={target}
          remaining={remaining}
          notice={saved?.notice}
          paused={kind === 'decline'}
        />
      )}
    </div>
  )
  return compact ? (
    <section aria-label="本轮成长" className="subtle ov-report">
      {content}
    </section>
  ) : (
    <Card title="本轮成长" icon="graph-up-arrow" className="ov-report">
      {content}
    </Card>
  )
}
