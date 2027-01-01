import { useState } from 'react'
import { grouped } from '../../domain/power'
import type { OriginResult, Scored } from '../../domain/validation/types'
import { clock, minutes, percent } from './format'
import { Fold, Step, Table } from './Parts'

export function Origins({
  origins,
  zone,
  saved,
  all,
}: {
  origins: OriginResult[]
  zone: string
  saved: boolean
  all: boolean
}) {
  const [index, move] = useState(origins.length - 1)
  const origin = origins[index]
  return (
    <>
      {origins.length > 1 && (
        <Step index={index} count={origins.length} move={move} unit="起点" />
      )}
      <div className="subtle stack">
        <div aria-live="polite">
          <h3>
            第 {origin.round} 轮 · {grouped(origin.level)} 级
          </h3>
          <p className="small">实测于 {clock(origin.at, zone)}</p>
          {saved && <p className="small">预测保存于 {clock(origin.issued, zone)}</p>}
        </div>
        {all && saved && !origin.targets.some((t) => t.player) && (
          <p>
            保存时的玩家目标{origin.goal.level ? ' ' + grouped(origin.goal.level) + ' 级' : ''}{' '}
            · {origin.goalStatus}
          </p>
        )}
        <div>
          <strong>
            M3 {percent(origin.weights.M3)} · M4 {percent(origin.weights.M4)}
          </strong>
          <p className="muted small">
            分别为 M1 和 M2 的权重，其余取 M0。已学习 {origin.learning.length} 个增长区间。
          </p>
        </div>
      </div>
      {origin.targets.map((t) => (
        <Target key={t.level} target={t} source={origin.goal.source} zone={zone} />
      ))}
      <Fold title="本起点的等级核对">
        <Levels origin={origin} zone={zone} />
      </Fold>
      <Fold title="估速与权重依据">
        <Learning key={origin.origin} origin={origin} />
      </Fold>
    </>
  )
}

function Target({ target: t, zone, source }: { target: Scored; zone: string; source: string }) {
  const b = t.bracket
  const label = [
    t.player ? '玩家目标（' + source + '）' : '',
    t.rank ? '第 ' + t.rank + ' 个里程碑' : '',
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <div className="validation-overview">
      <h3>
        {grouped(t.level)} 级 · {label}
      </h3>
      <p>
        {t.basis}
        {b?.actual != null && ' · 参考时间 ' + clock(b.actual, zone)}
      </p>
      {b && (
        <p className="muted small">
          {clock(b.left, zone)} 的 {grouped(b.leftLevel)} 级至 {clock(b.right, zone)} 的{' '}
          {grouped(b.rightLevel)} 级
        </p>
      )}
      <Table
        caption={t.level + ' 级到达时间核对'}
        head={['模型', '预计到达', '偏差（分）', '区间外（分）', '状态']}
      >
        {t.scores.map((s) => (
          <tr key={s.model}>
            <th scope="row">{s.model}</th>
            <td>{clock(s.eta, zone)}</td>
            <td>{minutes(s.errorMs, true)}</td>
            <td>{minutes(s.outsideMs)}</td>
            <td>{s.status}</td>
          </tr>
        ))}
      </Table>
    </div>
  )
}

function Levels({ origin, zone }: { origin: OriginResult; zone: string }) {
  const [index, setIndex] = useState(0)
  const level = origin.levels[index]
  return (
    <>
      <label>
        核对时刻
        <select value={index} onChange={(e) => setIndex(Number(e.target.value))}>
          {origin.levels.map((l, i) => (
            <option key={l.hours} value={i}>
              {l.hours === '下一条' ? '下一条实测' : '实测后 ' + l.hours + ' 小时'}
            </option>
          ))}
        </select>
      </label>
      <p>
        {clock(level.when, zone)} · {level.status}
        {level.actual !== null && ' · 参考等级 ' + grouped(level.actual)}
      </p>
      <Table caption="等级偏差等于预计等级减参考等级" head={['模型', '预计等级', '偏差（级）']}>
        {level.scores.map((s) => (
          <tr key={s.model}>
            <th scope="row">{s.model}</th>
            <td>{s.estimated === null ? '—' : grouped(s.estimated)}</td>
            <td>{s.error === null ? '—' : grouped(s.error)}</td>
          </tr>
        ))}
      </Table>
      <p className="muted small">正值代表预计等级较高，负值代表较低。</p>
    </>
  )
}

function Learning({ origin: o }: { origin: OriginResult }) {
  const c = o.calibration
  const [index, move] = useState(o.learning.length - 1)
  const interval = o.learning[index]
  return (
    <>
      <p>
        M0 沿用最后一段正增长速度。M1 使用 {o.policy}
        {o.reason && '，' + o.reason}。
      </p>
      <p>
        M2 · {c.reason}
        {c.factor !== null && '，倍率 ' + c.factor.toFixed(4)}。可比历史 {c.count} 轮，其中{' '}
        {c.missing} 轮缺少独立异能记录。
      </p>
      {interval ? (
        <>
          <p>逐段比较三个模型的预计用时和实测用时，平均绝对对数误差越小，分配的权重越高。</p>
          {o.learning.length > 1 && (
            <Step index={index} count={o.learning.length} move={move} unit="区间" />
          )}
          <p>区间实测用时 {minutes(interval.ms)} 分钟</p>
          <Table
            caption="各增长区间的权重依据"
            head={['模型', '预计用时（分）', '绝对对数误差']}
          >
            {interval.predicted.map((ms, i) => (
              <tr key={i}>
                <th scope="row">M{i}</th>
                <td>{minutes(ms)}</td>
                <td>{interval.loss[i].toFixed(4)}</td>
              </tr>
            ))}
          </Table>
        </>
      ) : (
        <p className="muted small">还没有可配对的学习区间，M3 沿用 M1，M4 沿用 M2。</p>
      )}
    </>
  )
}
