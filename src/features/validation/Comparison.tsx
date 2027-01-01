import { useState } from 'react'
import { models, type Summary } from '../../domain/validation/types'
import { minutes, percent } from './format'
import { Fold, Step, Table } from './Parts'

export function Comparison({ summary }: { summary: Summary }) {
  const m1 = summary.all[1]
  return (
    <>
      <div className="validation-overview">
        <h3>到达时间误差</h3>
        <p className="muted small">
          平均绝对误差以分钟计，越小越接近参考时间。此处以 M1
          作历史对照。日常自动预测在条件满足时优先使用跨轮拟合。
        </p>
        <Table caption="各模型达标时间" head={['模型', '出值', '可评分', '平均绝对误差']}>
          {summary.all.map((item) => (
            <tr key={item.model}>
              <th scope="row">{item.model}</th>
              <td>
                {item.outputs}/{item.total}
              </td>
              <td>
                {item.count}/{item.total}
              </td>
              <td>{minutes(item.maeMs)}</td>
            </tr>
          ))}
        </Table>
        {summary.all.some((item) => item.count > 0) ? (
          <p className="muted small">
            M1 有 {m1.reasons['实测命中'] ?? 0} 个实测命中，{m1.reasons['神力插值'] ?? 0}{' '}
            个神力插值。多个目标可能共用一次实测。
          </p>
        ) : (
          <p className="hint">
            暂无可评分样本。请继续记录，达标前后两次同条件实测的间隔需在 24 小时内。
          </p>
        )}
      </div>
      <Fold title="同起点对比">
        <p className="small">
          逐一与 M1
          对比，只统计起点和目标相同、双方都可评分的记录。误差均为平均绝对误差，单位为分钟。
        </p>
        <Table
          caption="与 M1 配对比较"
          head={['模型', '配对数', '模型误差', 'M1 误差', '更准', '相同', '较差']}
        >
          {summary.paired
            .filter((p) => p.model !== 'M1')
            .map((p) => (
              <tr key={p.model}>
                <th scope="row">{p.model}</th>
                <td>{p.count}</td>
                <td>{minutes(p.maeMs)}</td>
                <td>{minutes(p.m1MaeMs)}</td>
                <td>{p.better}</td>
                <td>{p.tied}</td>
                <td>{p.worse}</td>
              </tr>
            ))}
        </Table>
        <h3>五种模型共同可评 · {summary.common[0].count} 个目标</h3>
        <Table
          caption="共同样本的绝对误差（分钟）"
          head={['模型', '平均', '中位数', '最大', '逐轮等权']}
        >
          {summary.common.map((s) => (
            <tr key={s.model}>
              <th scope="row">{s.model}</th>
              <td>{minutes(s.maeMs)}</td>
              <td>{minutes(s.medianMs)}</td>
              <td>{minutes(s.maxMs)}</td>
              <td>{minutes(s.roundMaeMs)}</td>
            </tr>
          ))}
        </Table>
        <p className="muted small">
          逐轮等权先合并同一起点、同一实测区间的目标误差，再计算各轮均值，最后给每轮相同的权重。
        </p>
      </Fold>
      <Fold title="逐轮误差">
        <Rounds rows={summary.byRound} />
      </Fold>
      <Fold title="评分依据与等级核对">
        <Evidence summary={summary} />
      </Fold>
    </>
  )
}

function Rounds({ rows }: { rows: Summary['byRound'] }) {
  const [selected, setSelected] = useState(0)
  const pages = Math.ceil(rows.length / 10)
  const page = Math.min(selected, pages - 1)
  return (
    <>
      <p className="small">
        各模型在本轮的平均绝对误差（分钟）。选择上方的实测轮次可单独查看样本数。
      </p>
      <Table caption="分轮达标时间误差" head={['轮次', ...models]}>
        {rows.slice(page * 10, page * 10 + 10).map(({ round, all }) => (
          <tr key={round}>
            <th scope="row">{round}</th>
            {all.map((s) => (
              <td key={s.model}>{minutes(s.maeMs)}</td>
            ))}
          </tr>
        ))}
      </Table>
      {pages > 1 && <Step index={page} count={pages} unit="页码" move={setSelected} />}
    </>
  )
}

function Evidence({ summary }: { summary: Summary }) {
  const [index, setIndex] = useState(1)
  const s = summary.all[index]
  return (
    <>
      <label>
        核对模型
        <select value={index} onChange={(e) => setIndex(Number(e.target.value))}>
          {models.map((m, i) => (
            <option key={m} value={i}>
              {m}
            </option>
          ))}
        </select>
      </label>
      <div className="subtle stack">
        <p>
          出值率 {percent(s.outputRate)} · 可评分比例 {percent(s.scoreRate)}，均按 {s.total}{' '}
          个目标计算。{s.missingWithFollowup} 个目标已有后续依据，但模型没有给出时间。
        </p>
        <p>
          {Object.entries(s.reasons)
            .map(([reason, n]) => reason + ' ' + n)
            .join(' · ')}
        </p>
      </div>
      {s.count > 0 && (
        <>
          <p>
            可评目标涉及 {s.rounds} 轮、{s.origins} 个起点和 {s.intervals}{' '}
            个实测区间。绝对误差中位数 {minutes(s.medianMs)} 分钟，最大值 {minutes(s.maxMs)}{' '}
            分钟，逐轮等权平均 {minutes(s.roundMaeMs)} 分钟。
          </p>
          <p>
            预计时间偏早 {s.early} 次，偏晚 {s.late} 次，正好相同 {s.count - s.early - s.late}{' '}
            次。落在实测区间内 {s.inBracket} 次（{percent(s.inBracketRate)}），平均超出{' '}
            {minutes(s.outsideMs)} 分钟，区间内按零计算。
          </p>
        </>
      )}
      <h3>等级和理论神力的平均绝对误差</h3>
      <Table
        caption="按起点核对下一条及定时等级"
        head={['核对时刻', '可评起点', '等级', '神力（AA）']}
      >
        {summary.levels.map((row) => {
          const result = row.models[index]
          return (
            <tr key={row.hours}>
              <th scope="row">{row.hours === '下一条' ? '下一条' : row.hours + ' 小时'}</th>
              <td>{result.count}</td>
              <td>{result.mae?.toFixed(2) ?? '—'}</td>
              <td>
                {result.powerMaeAa === null ? '—' : Number(result.powerMaeAa.toPrecision(5))}
              </td>
            </tr>
          )
        })}
      </Table>
    </>
  )
}
