import { useId, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { useApp } from '../../app/context'
import type { Point } from '../../domain/model'
import { formatPower, grouped } from '../../domain/power'
import { sameAge, segmentPace, type settlements } from '../../domain/reports'
import { roundConditions } from '../../domain/roundPace'
import { compareOrder } from '../../domain/timeline'
import { HOUR } from '../../domain/time'
import { Card, Icon } from '../../ui/shared'
import { displayRealm, skinForRealm } from '../skins/catalog'
import { declineLink, exactTime, historyLink, stamp } from './format'

type Compare = ReturnType<typeof sameAge>
type Totals = { total: ReturnType<typeof settlements> }

function comparisonWords(result: Compare) {
  const diff = result.difference
  if (diff === undefined) return
  const approximate = result.source === '插值' ? '约' : ''
  if (diff === 0n) return '与上轮' + approximate + '持平'
  return (
    '比上轮' +
    (diff > 0n ? '高' : '低') +
    approximate +
    ' ' +
    grouped(diff > 0n ? diff : -diff) +
    ' 级'
  )
}
function performance({ difference, changeBps, source, age }: Compare) {
  if (difference === undefined) return
  if (changeBps === undefined)
    return age === 0 ? '刚开始新一轮，暂不比较速度。' : '上轮同一时刻仍是 1 级，暂不比较速度。'
  if (difference === 0n) return '平均升级速度与上轮持平'
  const percent =
    changeBps === 0n
      ? '不足 0.01%'
      : (source === '插值' ? '约 ' : ' ') +
        grouped(changeBps / 100n) +
        '.' +
        String(changeBps % 100n).padStart(2, '0') +
        '%'
  return '平均升级速度比上轮' + (difference > 0n ? '快' : '慢') + percent
}

function evidence(point: Point, zone: string) {
  return (
    '第 ' +
    point.round +
    ' 轮 · ' +
    stamp(point.at, zone) +
    ' · ' +
    grouped(point.level) +
    ' 级' +
    (point.synthetic ? '（转生起点）' : '（实测）')
  )
}

function Comparison({
  result,
  latest,
  zone,
}: {
  result: Compare
  latest: Point
  zone: string
}) {
  const { line, slot } = useApp()
  const { source, age, evidence: points, previous, reason } = result
  const priorDecline = line.mistakes.findLast((span) => span.to.round === latest.round - 1)
  return (
    <section className="ov-compare ov-flow" aria-label="与上轮同一时刻比">
      <div className="between">
        <strong>{age === undefined ? '与上轮同一时刻比' : '转生后 ' + exactTime(age)}</strong>
      </div>
      {reason ? (
        <p className="muted">
          {reason}{' '}
          {priorDecline && <Link to={declineLink(priorDecline.to.id, slot)}>核对上轮下降</Link>}
        </p>
      ) : (
        <p className="small">{performance(result)}</p>
      )}
      {points.length > 0 && (
        <div className="ov-flow small">
          {previous !== undefined && (
            <p>
              上轮同轮龄
              {source === '插值'
                ? '（估算）'
                : source === '转生起点'
                  ? '（转生起点）'
                  : ''}{' '}
              {grouped(previous)} 级
            </p>
          )}
          <p>{evidence(latest, zone)}</p>
          {points.map((p) => (
            <p key={p.id}>{evidence(p, zone)}</p>
          ))}
          {source === '插值' && (
            <p>
              上轮相邻点间隔 {exactTime(points[1].at - points[0].at)}
              ，按理论神力插值后取整数等级。
            </p>
          )}
          {result.changeBps !== undefined && (
            <p>
              从转生的 1 级算起，按相同经过时间比较两轮净升等级。秘境和强化等差异也会影响结果。
            </p>
          )}
        </div>
      )}
    </section>
  )
}

export function Latest({ total }: Totals) {
  const { line, data } = useApp()
  const { latest, current } = line
  const zone = data.settings.timeZone
  const result = useMemo(() => sameAge(line), [line])
  const detailsId = useId()
  const [exact, showExact] = useState(false)
  const identity = line.mixedPlayers
    ? undefined
    : line.points.findLast(
        ({ observation }) => observation?.playerName?.trim() || observation?.playerId,
      )?.observation
  const name =
    identity?.playerName?.trim() ||
    (identity?.playerId &&
      line.points.findLast(
        ({ observation }) =>
          observation?.playerName?.trim() && observation.playerId === identity.playerId,
      )?.observation?.playerName)
  if (!latest || !current) return null
  const conditions =
    result.previous === undefined ? [] : roundConditions(line, result.evidence[0])
  const warning = conditions.filter(
    (note) => !conditions.includes('两轮秘境不同') || !note.endsWith('有秘境更新'),
  )
  const greeting = '第 ' + current.number + ' 轮' + (name ? ' · ' + name : '')
  return (
    <Card
      title={greeting}
      icon="sunrise"
      className="ov-latest"
      actions={
        <Link className="button primary" to="/records?from=overview">
          <Icon name="plus-lg" />
          记录等级
        </Link>
      }
    >
      <section aria-label="最后观测" className="ov-flow">
        <div className="ov-metrics">
          <div>
            <span>{latest.synthetic ? '转生起点' : '最近实测'}</span>
            <strong>{grouped(latest.level)} 级</strong>
          </div>
          <button
            type="button"
            className="ov-power"
            aria-expanded={exact}
            aria-controls={detailsId}
            onClick={() => showExact(!exact)}
          >
            <span>
              理论神力 <Icon name={exact ? 'chevron-up' : 'chevron-down'} />
            </span>
            <strong>{formatPower(latest.power)}</strong>
            <span className="sr-only">精确值与实际到账</span>
          </button>
        </div>
        <p className="small muted">
          {stamp(latest.at, zone)} · {zone === 'Asia/Shanghai' ? '北京时间' : zone}
        </p>
        {line.asOf - latest.at > 72 * HOUR && (
          <p className="error">这笔记录已超过 72 小时，建议补记当前等级。</p>
        )}
        <div id={detailsId} hidden={!exact}>
          <div className="ov-flow small">
            <p>等级立方 · {grouped(latest.power)}</p>
            <p>原始神力 {String(latest.power)}</p>
            {total.count > 0 ? (
              <p>
                历次实际结算合计 {formatPower(total.sum)} · 已填 {total.count} 笔，原值{' '}
                {grouped(total.sum)}。
              </p>
            ) : (
              <p>尚无已填写的转生到账金额。</p>
            )}
          </div>
        </div>
      </section>
      <details
        aria-label="同轮龄比较"
        className="ov-same-age"
        open={line.mistakes.some((m) => m.to.round === latest.round - 1) || undefined}
      >
        <summary>
          {result.difference !== undefined ? '同轮龄' + comparisonWords(result) : '与上轮比较'}
        </summary>
        <Comparison latest={latest} zone={zone} result={result} />
        {conditions.length > warning.length && (
          <p className="small muted">
            {conditions.filter((note) => !warning.includes(note)).join('，')}。
          </p>
        )}
      </details>
      {warning.length > 0 && <p className="small muted">{warning.join('，')}。</p>}
    </Card>
  )
}

function dailyText(daily: bigint) {
  if (daily < 1000000000n) return formatPower(daily) + '/天'
  const rounded = (daily + 500000000n) / 1000000000n
  const decimal = String(rounded % 1000000000n)
    .padStart(9, '0')
    .replace(/0+$/, '')
  return grouped(rounded / 1000000000n) + (decimal ? '.' + decimal : '') + ' AA/天'
}

export function RoundStatus({ total }: Totals) {
  const { line, data } = useApp()
  const { latest, current } = line
  const zone = data.settings.timeZone
  const pace = useMemo(() => segmentPace(line), [line])
  if (!latest || !current) return null
  const start = current.start ?? current.points[0].at
  const realm = line.currentRealm
  const skin = skinForRealm(realm)
  return (
    <Card title="本轮状态" icon="compass" className="ov-state">
      <dl className="ov-facts">
        <div>
          <dt>本轮记录</dt>
          <dd>{grouped(current.points.length)} 条</dd>
        </div>
        <div>
          <dt>{current.start === undefined ? '本轮首笔' : '转生起点'}</dt>
          <dd>{stamp(start, zone)}</dd>
        </div>
        <div>
          <dt>{current.start === undefined ? '本段观测时长' : '转生至末次记录'}</dt>
          <dd>{exactTime(latest.at - start)}</dd>
        </div>
        <div>
          <dt>当前秘境</dt>
          <dd>
            {realm ? (
              <span className="row ov-realm">
                {skin && (
                  <span
                    className="skin-swatch"
                    aria-hidden="true"
                    style={{ backgroundColor: skin.sky, color: skin.accent }}
                  />
                )}
                {displayRealm(realm)}
              </span>
            ) : line.currentUncertain ? (
              '变更时刻待核对'
            ) : (
              <Link to="/records?from=overview&add=realm_change">选择秘境</Link>
            )}
          </dd>
        </div>
        <div>
          <dt>当前异能</dt>
          <dd>
            {line.currentTalent ?? (line.currentUncertain ? '变更时刻待核对' : '未记录')}
            {line.currentTalentDisplay && ' · 经验加成显示值 ' + line.currentTalentDisplay}
          </dd>
        </div>
        {pace && (
          <div>
            <dt>同段实测日均</dt>
            <dd>{dailyText(pace.daily)}</dd>
          </div>
        )}
        {total.count > 0 && (
          <div>
            <dt>历次实际结算合计（{grouped(total.count)} 笔）</dt>
            <dd>{formatPower(total.sum)}</dd>
          </div>
        )}
      </dl>
      {line.environmentChanged || line.currentUncertain ? (
        <p className="hint">游戏环境有变，请补记一次等级后再看近期速度。</p>
      ) : (
        pace && (
          <p className="small muted">
            实测区间 {stamp(pace.start.at, zone)} 至 {stamp(pace.end.at, zone)}。
          </p>
        )
      )}
      <div className="actions">
        <Link to="/records?from=overview&level=1" className="button small">
          记录 1 级
        </Link>
        <Link to="/records?from=overview&transaction=rebirth#ledger" className="button small">
          标记转生
        </Link>
        {realm && (
          <Link to="/records?from=overview&add=realm_change" className="button small">
            标记秘境变化
          </Link>
        )}
      </div>
    </Card>
  )
}

export function Recent() {
  const { line, data, slot } = useApp()
  const zone = data.settings.timeZone
  const samples: Point[] = []
  for (let i = line.points.length - 1; i >= 0 && samples.length < 3; i--) {
    if (!line.points[i].synthetic) samples.push(line.points[i])
  }
  samples.sort((left, right) => right.at - left.at || compareOrder(left, right))
  return (
    <Card
      title="最近等级记录"
      icon="clock-history"

      actions={
        <Link to="/records#history">
          全部记录 <Icon name="chevron-right" />
        </Link>
      }
    >
      {samples.length ? (
        <ol className="ov-recent">
          {samples.map((point) => (
            <li key={point.id}>
              <Link className="between" to={historyLink(point.id, slot)}>
                <span className="small muted">{stamp(point.at, zone)}</span>
                <strong>
                  {grouped(point.level)} 级 <Icon name="chevron-right" />
                </strong>
              </Link>
            </li>
          ))}
        </ol>
      ) : (
        <p>已记录转生起点，尚无等级实测。</p>
      )}
    </Card>
  )
}

export function Receipt() {
  const [params] = useSearchParams()
  const { data, slot } = useApp()
  const id = params.get('record')
  if (!id || params.get('slot') !== slot) return null
  const item = data.observations.find((row) => row.id === id)
  if (!item) return null
  return (
    <section aria-label="刚保存的等级" className="between hint">
      <span>
        <Icon name="check-circle" /> 已保存 {grouped(item.level)} 级 ·{' '}
        {stamp(item.time.timestamp, data.settings.timeZone)}
      </span>
      <Link to={'/records?from=overview&edit=' + encodeURIComponent(id) + '&slot=' + slot}>
        修改这条记录
      </Link>
    </section>
  )
}
