import { useState } from 'react'
import { Link } from 'react-router'
import { comparison, type Track } from '../../domain/curves'
import { formatPower, grouped } from '../../domain/power'
import { Card } from '../../ui/shared'
import { rateText, stamp } from './graph'
import { newestPage, Pager, Swatch } from './lists'

type Props = {
  tracks: Track[]
  selected: Track[]
  active: Set<string>
  zone: string
  base?: Track
  setBase: (id: string) => void
  choose: (list: Track[]) => void
  toggle: (track: Track) => void
  hourly: boolean
  setHourly: (v: boolean) => void
  hour: number
  maxHour: number
  setHour: (v: number) => void
}

function Cell({ value, diff }: { value?: string; diff?: string }) {
  return (
    <td>
      {value ?? '—'}
      {diff && (
        <small
          className={diff.startsWith('+') ? 'good' : diff.startsWith('−') ? 'danger' : 'muted'}
        >
          {diff}
        </small>
      )}
    </td>
  )
}

function ComparisonRow({ track, base, hour }: { track: Track; base: Track; hour: number }) {
  const { reading, change } = comparison(track, base, hour)
  const { power, level, span } = reading
  return (
    <tr>
      <th scope="row">
        <span>
          <Swatch round={track.round.number} />第 {track.round.number} 轮
        </span>
        <small>
          {reading.source}
          {track === base ? ' · 基准' : ''}
        </small>
        {track.declineId && (
          <Link to={'/records?from=overview&decline=' + encodeURIComponent(track.declineId)}>
            核对下降
          </Link>
        )}
      </th>
      <Cell value={level === undefined ? undefined : grouped(level)} diff={change.level} />
      <Cell value={power === undefined ? undefined : formatPower(power)} diff={change.power} />
      <Cell value={span ? rateText(span) : undefined} diff={change.rate} />
    </tr>
  )
}

export function Compare({
  tracks,
  selected,
  active,
  zone,
  base,
  setBase,
  choose,
  toggle,
  hourly,
  setHourly,
  hour,
  maxHour,
  setHour,
}: Props) {
  const [pickPage, setPickPage] = useState(0)
  const [viewPage, setViewPage] = useState(0)
  const pick = Math.min(pickPage, Math.max(0, Math.floor((tracks.length - 1) / 20)))
  const page = Math.min(viewPage, Math.max(0, Math.floor((selected.length - 1) / 20)))
  const shown = selected.slice(page * 20, (page + 1) * 20)
  const affected = selected.some((t) => t.round.declined)
  // Keep a huge list of options out of the DOM. The selected baseline always
  // stays available and may be changed to any round on the visible page.
  const options =
    selected.length <= 200
      ? selected.toReversed()
      : base && !shown.includes(base)
        ? [...shown, base].sort((a, b) => b.round.number - a.round.number)
        : shown.toReversed()
  return (
    <Card title="同轮龄对比" icon="clock-history" className="curves-compare">
      <details>
        <summary>
          选择轮次（{selected.length}/{tracks.length}）
        </summary>
        <div className="curves-picker">
          <div className="row">
            <button onClick={() => choose(tracks)}>全选</button>
            <button onClick={() => choose([])}>清空选择</button>
            <Pager
              page={pick}
              total={tracks.length}
              change={setPickPage}
              prev="上一页轮次"
              next="下一页轮次"
            />
          </div>
          <div className="curves-picks">
            {newestPage(tracks, pick, 20).map((t) => (
              <label key={t.id} className="curves-check">
                <input
                  type="checkbox"
                  aria-label={'第 ' + t.round.number + ' 轮'}
                  checked={active.has(t.id)}
                  onChange={() => toggle(t)}
                />
                <Swatch round={t.round.number} />
                <span>
                  第 {t.round.number} 轮
                  <small className="muted">{stamp(t.round.points[0].at, zone)}</small>
                </span>
              </label>
            ))}
          </div>
        </div>
      </details>
      {!base ? (
        <p className="hint">
          {tracks.length
            ? '请选择要比较的轮次。'
            : '还没有明确的转生时刻。可切回日期轴查看已有记录。'}
        </p>
      ) : (
        <>
          <label className="curves-check">
            <input
              type="checkbox"
              checked={hourly}
              onChange={(e) => setHourly(e.target.checked)}
            />
            按 1 小时查看拟合数据
          </label>
          {hourly && (
            <>
              <div className="curves-controls">
                <label>
                  对照基准
                  <select value={base.id} onChange={(e) => setBase(e.target.value)}>
                    {options.map((t) => (
                      <option key={t.id} value={t.id}>
                        第 {t.round.number} 轮
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  比较轮龄（小时）
                  <input
                    min={0}
                    max={maxHour}
                    type="number"
                    value={hour}
                    onChange={(e) => setHour(Number(e.target.value))}
                  />
                </label>
                <input
                  type="range"
                  aria-label="滑动选择比较轮龄"
                  min={0}
                  max={maxHour}
                  disabled={!maxHour}
                  value={hour}
                  onChange={(e) => setHour(Number(e.target.value))}
                />
              </div>
              {selected.length > 200 && (
                <p className="small muted">当前基准保留在选单中。翻页可选择其他轮次为基准。</p>
              )}
              {base.mixed && (
                <p className="error">
                  本档有不同玩家 ID，已暂停增速和跨轮比较。请在记录页核对。
                </p>
              )}
              {affected && (
                <p className="error">
                  等级下降待核对，已暂停涉及该轮的差值比较。更正记录后会自动重算。
                </p>
              )}
              <Pager
                page={page}
                total={selected.length}
                change={setViewPage}
                prev="前一页对比"
                next="后一页对比"
              />
              <div className="scroll">
                <table className="curves-table">
                  <caption>
                    转生后 {hour} h · 相对第 {base.round.number} 轮
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">轮次</th>
                      <th scope="col">等级</th>
                      <th scope="col">理论神力</th>
                      <th scope="col">区间增速</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((t) => (
                      <ComparisonRow key={t.id} track={t} base={base} hour={hour} />
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="small muted">
                整点优先取同刻最后一条实测。段内按原始神力插值，再向下取整得到等级。增速取所在区间的均速。末段增速若比前一段低至少
                30%，仅保留原始记录和明细。
              </p>
            </>
          )}
        </>
      )}
    </Card>
  )
}
