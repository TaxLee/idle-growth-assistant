import { TrendBasis } from '../TrendBasis'
import { useMemo, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router'
import { useApp } from '../../app/context'
import { exampleTimeline, type Prediction } from '../../domain/forecast'
import { growthProjection } from '../../domain/roundTrend'
import { cube, formatPower, grouped } from '../../domain/power'
import { ZONE, formatLocal } from '../../domain/time'
import { dailyRate } from '../../domain/workbook'
import { Card, Icon } from '../../ui/shared'
import { arrival, elapsed, moment } from '../forecast/presentation'
import { recentGrowth } from '../../domain/reports'
import { declineLink } from '../overview/format'
import { worksheetZone, type Editor } from './form'
import type { Outcome } from './worksheet'

export type Mode = 'personal' | 'author' | 'worksheet'
type Props = {
  editor: Editor
  mode: Mode
  result: Outcome
  change: (mode: Mode) => void
  editing: boolean
  showIntro?: boolean
  jump?: ReactNode
}

function EntryLinks({ showIntro }: { showIntro: boolean }) {
  const { tutorial } = useApp()
  return (
    <div className="calc-start">
      {showIntro && (
        <div className="calc-landscape">
          <button className="quiet" onClick={() => tutorial('practice')}>
            <Icon name="rocket-takeoff" />3 步上手
          </button>
        </div>
      )}
      <div className="calc-pair">
        <Link className="button" to="/records#import">
          <Icon name="upload" />
          导入 TXT / CSV
        </Link>
        <Link className="button" to="/settings#backup">
          <Icon name="arrow-counterclockwise" />
          恢复备份
        </Link>
      </div>
    </div>
  )
}

function RecentChange({ goal }: { goal?: bigint }) {
  const { line, slot } = useApp()
  const report = recentGrowth(line, goal)
  if (!report) return null
  const { kind, decline, remaining, point, powerGain, powerHourly } = report
  let summary
  if (decline) summary = <Link to={declineLink(decline.to.id, slot)}>等级下降，先核对记录</Link>
  else if (kind === 'mixed')
    summary = <Link to="/records#history">请核对本档中不同的玩家 ID</Link>
  else if (kind === 'start') summary = '已记下转生起点 · 1 级'
  else if (remaining) summary = '末次实测距目标还差 ' + grouped(remaining) + ' 级'
  else if (kind === 'same') summary = '同一时刻的记录暂不测速'
  else if (powerGain !== undefined) summary = '新增理论神力 +' + formatPower(powerGain)
  else summary = '理论神力 ' + formatPower(point.power)
  return (
    <section className="small calc-change" aria-label="最近实测变化">
      {summary}
      {powerHourly !== undefined && (
        <span>
          {' '}
          · {!!remaining && '理论神力 '}
          {powerHourly === 0n ? '不到 1' : formatPower(powerHourly)}/小时
        </span>
      )}
    </section>
  )
}

function fillIncome() {
  const input = document.getElementById('calculator-income')
  const panel = input?.closest('details')
  if (panel) panel.open = true
  input?.focus({ preventScroll: true })
  input?.scrollIntoView?.({ block: 'center' })
}

function ForecastValue({
  prediction: p,
  author,
  sharedOrigin,
}: {
  prediction: Prediction
  author: boolean
  sharedOrigin: boolean
}) {
  const { line } = useApp()
  const origin = author ? '示例实测' : line.latest?.synthetic ? '转生起点' : '本档最近实测'
  const { originAt, originLevel, at } = p
  if (originAt === undefined || !originLevel)
    return <p className="muted small">请先在本档保存一次等级观测。</p>
  const expired = !p.reached && at !== undefined && at <= p.asOf
  const estimate =
    at !== undefined &&
    (author ? moment(at, ZONE).slice(0, 13) + ' 时左右' : arrival(at, originAt, ZONE))
  return (
    <>
      {p.reached ? (
        <strong className="good">实测已达标</strong>
      ) : at === undefined ? (
        <p>{p.reason ?? '观测不足，暂无法估算。'}</p>
      ) : (
        <>
          {expired ? (
            <strong>已过预计时刻，待实测</strong>
          ) : (
            <strong className="calc-eta">{estimate}</strong>
          )}
          {expired ? (
            <p className="small muted">原预计 {estimate}</p>
          ) : (
            <p className="small">
              {author ? '从这次实测到目标' : '从现在起还需'}{' '}
              {elapsed(at - (author ? originAt : p.asOf), p.initial)}
            </p>
          )}
          {p.initial && <span className="small muted">初步估算，下一次记录后更新。</span>}
          {p.stale && !expired && (
            <span className="small muted">实测已过期，请补记当前等级。</span>
          )}
        </>
      )}
      {!sharedOrigin && (
        <p className="small muted">
          {origin} · {moment(originAt, ZONE)} · {grouped(originLevel)} 级
        </p>
      )}
    </>
  )
}

function duration(days: number) {
  return days > 0 && days < 1 / 1440 ? '短于 1 分钟' : days.toFixed(3) + ' 天'
}

function Estimates({ result, mode, editing }: Pick<Props, 'result' | 'mode' | 'editing'>) {
  const { line, asOf } = useApp()
  const [params] = useSearchParams()
  const supplement = new URLSearchParams(params)
  supplement.set('quick', '1')
  const personal = mode === 'personal'
  const projection = useMemo(
    () =>
      mode === 'worksheet'
        ? undefined
        : growthProjection(mode === 'author' ? exampleTimeline() : line),
    [line, mode],
  )
  const { scenario: s, goal, at, timing, reached } = result
  if (!goal) return null
  const prediction = projection?.predict({ kind: 'level', level: String(goal) })
  // A correction hides the last reading. A synthetic start can also differ
  // from the last editable row. Keep the actual forecast origin in both cases.
  const sharedOrigin = !!(
    personal &&
    !editing &&
    line.latest?.observation &&
    line.latest.at === prediction?.originAt &&
    line.latest.level === String(prediction.originLevel)
  )
  // Never merge two readings solely because their minute or displayed level matches.
  const shareFormOrigin =
    personal &&
    !editing &&
    line.latest?.observation &&
    String(result.observed) === line.latest.level &&
    s.observedAt &&
    formatLocal(line.latest.at, worksheetZone) ===
      (s.observedAt.length === 16 ? s.observedAt + ':00' : s.observedAt)
  const overdue = !!(personal && timing && !reached && timing.at <= asOf)
  const pending =
    overdue || !!(personal && prediction?.at && !prediction.reached && prediction.at <= asOf)
  return (
    <>
      <div className="calc-estimates">
        {prediction && (!personal || line.latest) && (
          <section
            aria-label="按已存记录 · 预计达成（北京时间）"
            aria-describedby={sharedOrigin ? 'calc-last-reading' : undefined}
          >
            <h3>按已存记录 · 预计达成（北京时间）</h3>
            <ForecastValue
              prediction={prediction}
              author={mode === 'author'}
              sharedOrigin={sharedOrigin}
            />
            {personal && <RecentChange goal={goal} />}
            {personal && projection?.note && !prediction.reached && (
              <p className="small muted">{projection.note}</p>
            )}
            {personal &&
              projection?.trend &&
              !prediction.reached &&
              prediction.at !== undefined && <TrendBasis trend={projection.trend} />}
          </section>
        )}
        {(reached ||
          timing ||
          result.relativeDays !== undefined ||
          !!s.experiencePerMinute?.trim()) &&
          !result.error && (
            <section
              aria-label="按表单收益 · 预计达成（北京时间）"
              aria-describedby={shareFormOrigin ? 'calc-last-reading' : undefined}
            >
              <h3>按表单收益 · 预计达成（北京时间）</h3>
              {reached ? (
                <strong className="good">观测时已达标</strong>
              ) : timing && at ? (
                <>
                  <strong className="calc-eta">{at}</strong>
                  <p className="small">
                    从表单观测到目标 <span>{duration(timing.days)}</span>
                  </p>
                  {overdue ? (
                    <p className="small">已过预计时刻，待实测</p>
                  ) : (
                    personal && (
                      <p className="small">从现在起还需 {elapsed(timing.at - asOf)}</p>
                    )
                  )}
                </>
              ) : (
                <p className="muted small">{!s.level ? '填写观测等级。' : '填写观测时间。'}</p>
              )}
              {result.relativeDays !== undefined && !reached && (
                <p className="small">
                  到目标还需 <span>{duration(result.relativeDays)}</span>
                </p>
              )}
              {!shareFormOrigin && s.observedAt && result.observed && (
                <p className="muted small">
                  表单观测 · {s.observedAt.replace('T', ' ')} · {grouped(result.observed)} 级
                </p>
              )}
            </section>
          )}
      </div>
      {personal &&
        !!result.observed &&
        !reached &&
        !s.experiencePerMinute?.trim() &&
        !result.error && (
          <button type="button" className="quiet small calc-add-income" onClick={fillIncome}>
            补填经验收益
          </button>
        )}
      {pending && (
        <Link
          to={{ pathname: '/calculator', search: supplement.toString(), hash: '#observation' }}
          className="button"
        >
          <Icon name="pencil" />
          补记当前等级
        </Link>
      )}
    </>
  )
}

function Breakdown({ result }: { result: Outcome }) {
  const { goal, budget, observed, timing, workbook } = result
  if (!goal && !observed && !budget) return null
  const power = observed && cube(observed)
  const target = goal && cube(goal)
  const rates = [
    ['观测前日均', timing?.currentPerDay],
    ['剩余时段日均', timing?.futurePerDay],
    ['全程日均', timing?.averagePerDay],
  ] as const
  return (
    <details className="calc-breakdown">
      <summary>计算明细</summary>
      <dl>
        {power && (
          <>
            <dt>观测理论神力</dt>
            <dd>{formatPower(power)}</dd>
          </>
        )}
        {budget && (
          <>
            <dt>属性预计消耗</dt>
            <dd>{formatPower(budget.cost)}</dd>
          </>
        )}
        {target && (
          <>
            <dt>目标等级理论神力</dt>
            <dd>{formatPower(target)}</dd>
          </>
        )}
        {timing?.totalDays !== undefined && (
          <>
            <dt>本轮预计总用时</dt>
            <dd>{duration(timing.totalDays)}</dd>
          </>
        )}
        {rates
          .filter(([, n]) => n !== undefined)
          .map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value !== undefined && dailyRate(value)}</dd>
            </div>
          ))}
        {workbook && Number.isFinite(workbook.physicalTarget) && (
          <>
            <dt>物法原值 × 1.25</dt>
            <dd>{grouped(workbook.physicalCurrent)}</dd>
            <dt>表内物法目标换算</dt>
            <dd>{grouped(Number(workbook.physicalTarget.toFixed(3)))}</dd>
          </>
        )}
      </dl>
      <details>
        <summary>精确数值</summary>
        <dl>
          {power && (
            <>
              <dt>观测神力原值</dt>
              <dd>{String(power)}</dd>
            </>
          )}
          {budget && (
            <>
              <dt>所需神力原值</dt>
              <dd>{String(budget.cost)}</dd>
            </>
          )}
          {target && (
            <>
              <dt>目标等级神力原值</dt>
              <dd>{String(target)}</dd>
            </>
          )}
          {workbook && (
            <>
              <dt>连续预算等级</dt>
              <dd>{workbook.continuous.toFixed(6)}</dd>
            </>
          )}
        </dl>
      </details>
      <p className="small muted">
        理论神力按等级的立方计算。属性消耗和经验收益按工作簿试算，实际到账以游戏为准。
      </p>
    </details>
  )
}

function ExampleCheck() {
  // Published retrospective .26 is fixed. Changing the .27 worksheet must
  // never change this historical comparison or the player's observation log.
  return (
    <details className="calc-example-check">
      <summary>作者历史预测对照</summary>
      <p>
        从 11 月 15 日 17:05 的 7,565,312 级出发，原预计次日 00:50 左右达到 7,835,202 级。实际在
        00:49 记到该等级。
      </p>
      <p className="small muted">
        这是末四轮中偏差最小的一次，约差 1 分 16 秒。同批 59 次平均相差约 1 小时 50 分钟。
      </p>
    </details>
  )
}

export function Results({
  editor: { fields: f, patch },
  mode,
  result,
  change,
  editing,
  showIntro = true,
  jump,
}: Props) {
  const { line } = useApp()
  const personal = mode === 'personal'
  const author = mode === 'author'
  const empty = personal && !line.latest
  const { goal, error, budgetIssue, observed } = result
  const manual = !!result.scenario.levelOverride
  const title = personal ? (
    <>
      <label htmlFor="goal">目标等级</label>
      <span className="sr-only">与计算结果</span>
    </>
  ) : author ? (
    '作者预测示例'
  ) : (
    '示例计算结果'
  )
  return (
    <Card
      title={title}
      icon="calculator"
      id="results"
      className={'calc-result' + (empty ? ' calc-empty' : '')}
      actions={
        personal ? (
          <>
            {jump}
            {!editing && (
              <button className="small quiet" onClick={() => change('author')}>
                <Icon name="play" />
                试算示例
              </button>
            )}
          </>
        ) : (
          <button className="small" onClick={() => change('personal')}>
            <Icon name="x-lg" />
            退出示例
          </button>
        )
      }
    >
      {!personal && (
        <div className="calc-examples">
          <p className="small muted">
            {author ? '作者实测与收益表对照' : '原收益表样例'}，调整只在当前示例生效。
          </p>
          <div className="actions">
            <button onClick={() => change(author ? 'worksheet' : 'author')}>
              {author ? '收益表试算' : '作者预测示例'}
            </button>
            <button onClick={() => change(mode)}>
              <Icon name="arrow-clockwise" />
              重置示例
            </button>
          </div>
        </div>
      )}
      <div className="calc-target">
        {(!personal || (goal && !manual)) && (
          <div className="calc-goal">
            {!personal && <label htmlFor="goal">目标等级</label>}
            {goal && !manual && (
              <span id="calc-derived">
                按属性 <strong>{grouped(goal)}</strong> 级
              </span>
            )}
          </div>
        )}
        <div className="calc-input">
          <input
            name="levelOverride"
            id="goal"
            aria-describedby={goal && !manual ? 'calc-derived' : undefined}
            value={f.levelOverride ?? ''}
            placeholder={goal && !manual ? '可手填其他等级' : '留空时按属性目标计算'}
            inputMode="numeric"
            autoComplete="off"
            onChange={(event) => patch({ levelOverride: event.target.value })}
          />
          {manual && (
            <button className="small" onClick={() => patch({ levelOverride: '' })}>
              改用属性目标
            </button>
          )}
        </div>
      </div>
      {error && (
        <p className="error" role="status">
          {error}
        </p>
      )}
      {!goal && !error && (
        <p className="muted calc-instruction" role="status">
          <Icon name="info-circle" />
          {budgetIssue ??
            (line.latest
              ? '填入目标可估算达标时间。'
              : observed
                ? '保存观测或填写目标试算。'
                : '先记当前等级，目标可以稍后再填。')}
        </p>
      )}
      {personal && line.latest && !goal && <RecentChange />}
      {goal && <Estimates result={result} mode={mode} editing={editing} />}
      {goal && personal && (
        <div className="actions">
          <Link to="/forecast?view=attributes">核对转生与配点</Link>
          {(empty || result.timing || result.relativeDays !== undefined) && (
            <Link to="/guides?article=two-times">两个时间怎么看？</Link>
          )}
        </div>
      )}
      {empty && <EntryLinks showIntro={showIntro} />}
      <Breakdown result={result} />
      {author && <ExampleCheck />}
    </Card>
  )
}
