import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { curveRows, curveTracks, type Track } from '../domain/curves'
import type { GrowthProjection } from '../domain/roundTrend'
import { HOUR } from '../domain/time'
import { useApp, useFields } from '../app/context'
import { Card } from '../ui/shared'
import { Horizon, horizonLabel } from './overview/Horizon'
import { Compare } from './curves/compare'
import { Legend } from './curves/lists'
import { Plot } from './curves/plot'
import { legacyFields, projected, selection, matchesTrack, type Metric } from './curves/graph'
import './curves.css'

const metrics: Metric[] = ['power', 'level', 'rate']
const tabs = { power: '神力', level: '等级', rate: '增速', all: '三图' }
type View = keyof typeof tabs
const views: View[] = [...metrics, 'all']

interface Props {
  projection: GrowthProjection
  horizonHours: number
  chooseHours: (hours: number) => void
}

export default function Curves({ horizonHours, chooseHours, projection }: Props) {
  const { data, line, structure = line } = useApp()
  const legacy = Object.hasOwn(data.drafts, 'curves') ? {} : legacyFields(data.workspace)
  const { fields, patch, set } = useFields('curves', legacy)
  const [view, show] = useState<View>(() =>
    window.matchMedia?.('(max-width: 740px)').matches ? 'power' : 'all',
  )
  const [hidden, hide] = useState<Set<string>>(() => new Set())
  const all = fields.scope === 'all'
  const aligned = all && fields.aligned === '1'
  const hourly = fields.hourly === '1'
  const predicting = fields.projected !== '0'
  const tracks = useMemo(() => curveTracks(structure), [structure])
  const eligible = useMemo(() => tracks.filter((t) => t.round.start !== undefined), [tracks])
  const visible = useMemo(() => {
    if (!all) return tracks.slice(-1)
    if (aligned) return selection(eligible, fields.compareRounds)
    return tracks.filter((t) => !hidden.has(t.id))
  }, [tracks, all, aligned, eligible, fields.compareRounds, hidden])
  const active = useMemo(() => new Set(visible.map((t) => t.id)), [visible])
  const rows = useMemo(() => curveRows(visible, aligned), [visible, aligned])
  const maxHour = Math.floor(visible.reduce((n, t) => Math.max(n, t.endAge), 0) / HOUR)
  const clamp = (value: number) =>
    Math.min(maxHour, Math.max(0, Number.isFinite(value) ? Math.floor(value) : 0))
  const hour = clamp(Number(fields.compareHour || 24))
  const base = visible.find((t) => matchesTrack(t, fields.compareBase)) ?? visible[0]
  const slowdowns = visible.filter((t) => t.slowdown).length
  const showForecast = predicting && !aligned && rows.at(-1)?.point === line.latest
  const gridStart = rows[0]?.x
  const overlay = useMemo(
    () => (showForecast ? projected(line, horizonHours, gridStart, projection) : undefined),
    [showForecast, line, horizonHours, gridStart, projection],
  )

  function choose(list: Track[], extra: Record<string, string> = {}) {
    const ids = list.map((t) => t.id)
    patch({
      compareRounds: list === eligible ? '' : JSON.stringify(ids),
      compareBase: list.find((t) => matchesTrack(t, fields.compareBase))?.id ?? ids[0] ?? '',
      ...extra,
    })
  }
  function toggle(t: Track) {
    if (aligned) {
      const selected = new Set(active)
      if (!selected.delete(t.id)) selected.add(t.id)
      choose(
        selected.size === eligible.length
          ? eligible
          : eligible.filter((item) => selected.has(item.id)),
      )
    } else {
      const next = new Set(hidden)
      if (!next.delete(t.id)) next.add(t.id)
      hide(next)
    }
  }
  function scope(full: boolean) {
    if (!full) hide(new Set())
    set('scope', full ? 'all' : 'current')
  }
  function setHour(next: number) {
    set('compareHour', String(clamp(next)))
  }
  function setHourly(value: boolean) {
    set('hourly', value ? '1' : '0')
  }

  if (!tracks.length)
    return (
      <Card id="curves" title="成长曲线" icon="graph-up">
        <p className="muted">记下当前等级后，就能查看理论神力和等级曲线。</p>
        <Link to="/records" className="button">
          记录等级
        </Link>
      </Card>
    )

  const chosen: Metric[] = view === 'all' ? metrics : [view]
  const zone = data.settings.timeZone
  const available = aligned ? eligible : tracks
  const omitted = tracks.length - eligible.length
  const showHourly = view !== 'rate' || aligned
  return (
    <div id="curves" className="stack curves" tabIndex={-1}>
      <Card
        title="成长曲线"
        className="curves-main"
        icon="graph-up"
        actions={
          eligible.length >= 2 && (
            <button
              className="small quiet"
              aria-label="曲线只比较最近两轮"
              onClick={() => choose(eligible.slice(-2), { scope: 'all', aligned: '1' })}
            >
              对比近两轮
            </button>
          )
        }
      >
        {line.mixedPlayers && (
          <p className="error">本档有不同的玩家 ID，已暂停增速和跨轮比较。请先核对记录。</p>
        )}
        <div className="between curves-toolbar">
          <div className="curves-tabs segmented" role="group" aria-label="切换曲线">
            {views.map((key) => (
              <button key={key} aria-pressed={view === key} onClick={() => show(key)}>
                {tabs[key]}
              </button>
            ))}
          </div>
          <div className="curves-range">
            <div className="segmented curves-scope" role="group" aria-label="周期范围">
              <button className="small" aria-pressed={!all} onClick={() => scope(false)}>
                本轮
              </button>
              <button className="small" aria-pressed={all} onClick={() => scope(true)}>
                全部周期
              </button>
            </div>
            {predicting && !aligned && (
              <details className="ov-curve-period">
                <summary>预测 · {horizonLabel(horizonHours)}</summary>
                <Horizon label="曲线预测时段" hours={horizonHours} choose={chooseHours} />
              </details>
            )}
            {all && (
              <label className="curves-check">
                <input
                  type="checkbox"
                  checked={aligned}
                  onChange={(e) => set('aligned', e.target.checked ? '1' : '0')}
                />
                按转生后小时对齐
              </label>
            )}
          </div>
        </div>
        {aligned && omitted > 0 && (
          <p className="small muted">有 {omitted} 轮缺少转生时刻，可在日期轴查看。</p>
        )}
        {all && (
          <Legend
            key={aligned ? 'aligned' : 'calendar'}
            tracks={available}
            active={active}
            toggle={toggle}
          />
        )}
        <div className={view === 'all' ? 'curves-plots curves-triple' : 'curves-plots'}>
          {chosen.map((metric) => (
            <Plot
              key={metric}
              metric={metric}
              tracks={available}
              rows={rows}
              zone={zone}
              all={all}
              aligned={aligned}
              slowdowns={slowdowns}
              hourly={hourly}
              hour={hour}
              setHour={setHour}
              overlay={overlay}
            />
          ))}
        </div>
        {!aligned && (
          <div className="curves-tools">
            {showHourly && (
              <label className="curves-check">
                <input
                  type="checkbox"
                  checked={hourly}
                  onChange={(e) => setHourly(e.target.checked)}
                />
                按 1 小时查看拟合数据
              </label>
            )}
            <button
              className="small"
              aria-pressed={predicting}
              onClick={() => set('projected', predicting ? '0' : '1')}
            >
              {predicting ? '收起预测' : '叠加预测'}
            </button>
          </div>
        )}
        {predicting && !aligned && (
          <div className="between small muted curves-note">
            {overlay ? (
              <>
                <span className="curves-key">
                  <span className="sr-only">虚线为</span>
                  {view === 'rate' ? '预测均速' : '预测'}
                  {overlay.complete
                    ? '，至当前时刻后 ' + horizonLabel(horizonHours)
                    : '，仅预测到当前。请缩短时段。'}
                </span>
                <Link
                  to="#forecast"
                  aria-label={projection.trend ? '查看跨轮预测依据' : '查看预测依据'}
                >
                  预测依据
                </Link>
                {overlay.initial && <span>样本少，仅供初估。</span>}
                {overlay.stale && <span>实测已过期，建议补记。</span>}
              </>
            ) : (
              <span>请先显示最新轮次并补充有效记录。</span>
            )}
          </div>
        )}
        {slowdowns > 0 && hourly && showHourly && (
          <p className="small muted">
            拟合已排除 {slowdowns} 个降速末段。原始点和增速明细仍保留。
          </p>
        )}
      </Card>
      {aligned && (
        <Compare
          tracks={eligible}
          selected={visible}
          active={active}
          zone={zone}
          base={base}
          setBase={(id) => set('compareBase', id)}
          choose={choose}
          toggle={toggle}
          hourly={hourly}
          setHourly={setHourly}
          hour={hour}
          setHour={setHour}
          maxHour={maxHour}
        />
      )}
    </div>
  )
}
