import { useState, useRef, useEffect } from 'react'
import { Link, useNavigate } from 'react-router'
import { useApp, type useFields } from '../../app/context'
import { formatPower, grouped, powerUnits } from '../../domain/power'
import { TextField } from '../../ui/shared'
import {
  baseOptions,
  defaultRange,
  modes,
  offsets,
  selectedKind,
  settings,
  type View,
} from './inputs'
import { moment } from './presentation'

type Draft = ReturnType<typeof useFields>

function Goal({ draft, goal }: { draft: Draft; goal: string }) {
  const [clearing, setClearing] = useState(false)
  return (
    <label className="fc-goal-field">
      <span className="sr-only">预测目标等级</span>
      <input
        inputMode="numeric"
        placeholder="例如 1,000,000"
        value={(clearing ? draft.fields.goal : goal) ?? ''}
        onChange={(event) => {
          const value = event.target.value
          setClearing(!value.trim())
          draft.set('goal', value)
        }}
        onBlur={() => setClearing(false)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
        }}
      />
    </label>
  )
}

function GoalSource({ draft, goal }: { draft: Draft; goal: string }) {
  if (draft.fields.goal?.trim())
    return (
      <span className="fc-goal-source">
        <span className="muted">手填</span>
        <button type="button" className="quiet small" onClick={() => draft.set('goal', '')}>
          跟随计算器
        </button>
      </span>
    )
  return (
    <span className="fc-goal-source">
      {goal && <span className="muted">跟随中</span>}
      <Link to="/calculator#goal">{goal ? '调整计算器目标' : '核对计算器目标'}</Link>
    </span>
  )
}

function TimeFields({ draft, zone }: { draft: Draft; zone: string }) {
  const { fields, set, patch } = draft
  const choices = fields.at ? offsets(fields.at, zone) : []
  return (
    <>
      <label>
        时间输入方式
        <select
          value={fields.timeInput ?? 'hours'}
          onChange={(e) => set('timeInput', e.target.value)}
        >
          <option value="hours">经过时长</option>
          <option value="at">指定日期时间</option>
        </select>
      </label>
      {fields.timeInput === 'at' ? (
        <>
          <TextField
            label={'预计到（' + zone + '）'}
            type="datetime-local"
            step="1"
            value={fields.at ?? ''}
            onChange={(at) => patch({ at, offset: '' })}
          />
          {choices.length > 1 && (
            <label>
              当地时间重复，请选择 UTC 偏移
              <select
                value={fields.offset ?? ''}
                onChange={(e) => set('offset', e.target.value)}
              >
                <option value="">请选择</option>
                {choices.map((offset) => (
                  <option value={offset} key={offset}>
                    UTC{offset}
                  </option>
                ))}
              </select>
            </label>
          )}
        </>
      ) : (
        <TextField
          label="从上次记录起经过的小时数"
          inputMode="decimal"
          value={fields.hours ?? '24'}
          onChange={(value) => set('hours', value)}
        />
      )}
    </>
  )
}

function Scenario({ draft, issue }: { draft: Draft; issue?: string }) {
  const { fields, set, patch } = draft
  const values = { ...baseOptions, ...fields }
  const manual = values.mode === 'MANUAL_SCENARIO'
  const keys = (Object.keys(settings) as (keyof typeof settings)[]).filter(
    (key) => !manual || key === 'staleHours',
  )
  const invalid = keys.some((key) => issue?.startsWith(settings[key]))
  const range = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    if (invalid && range.current) range.current.open = true
  }, [invalid])
  return (
    <>
      <label>
        估算方式
        <select value={values.mode} onChange={(e) => set('mode', e.target.value)}>
          {!Object.hasOwn(modes, values.mode) && (
            <option value={values.mode}>无法识别已存的估算方式（{values.mode}）</option>
          )}
          {Object.entries(modes).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {values.mode === 'MANUAL_SCENARIO' && (
        <TextField
          label="假设速率（AA/天）"
          inputMode="decimal"
          value={values.manualRate}
          onChange={(value) => set('manualRate', value)}
        />
      )}
      <details ref={range}>
        <summary>调整估算范围</summary>
        {values.mode !== 'MANUAL_SCENARIO' && (
          <p className="small muted">
            最短间隔也适用于相邻测速、速度下限和个人校准。近期窗口只限制近期趋势取样。
          </p>
        )}
        <div className="fc-settings">
          {keys.map((key) => (
            <TextField
              key={key}
              label={settings[key]}
              aria-invalid={!!issue?.startsWith(settings[key])}
              inputMode="decimal"
              value={values[key]}
              onChange={(value) => set(key, value)}
            />
          ))}
          <button
            type="button"
            onClick={() =>
              manual ? set('staleHours', defaultRange.staleHours) : patch(defaultRange)
            }
          >
            恢复默认设置
          </button>
        </div>
      </details>
    </>
  )
}

export function ForecastForm({
  draft,
  view,
  goal,
  goalNotice,
  target,
  issue,
}: {
  draft: Draft
  view: View
  goal: string
  goalNotice?: string
  target?: string
  issue?: string
}) {
  const { fields, set } = draft
  const navigate = useNavigate()
  const { line, data } = useApp()
  const zone = data.settings.timeZone
  const kind = selectedKind(view, fields.kind)
  const latest = line.latest
  const gap = target && latest ? BigInt(target) - BigInt(latest.level) : undefined
  const title = view === 'main' ? '本轮目标' : view === 'custom' ? '情景设置' : '查询条件'
  return (
    <section className="card-body fc-inputs" aria-label={title}>
      <h2 className="sr-only">{title}</h2>
      {draft.conflict && (
        <div className="error" role="alert">
          <p>另一页面已修改草稿。当前输入尚未保存。</p>
          <button type="button" className="small" onClick={draft.reload}>
            放弃本页修改，读取已存草稿
          </button>
        </div>
      )}
      <div className={kind === 'level' ? 'fc-options fc-level' : 'fc-options'}>
        <label className="fc-type">
          <span className="sr-only">预测类型</span>
          <select
            value={kind}
            onChange={(e) => {
              const next = e.target.value
              set('kind', next)
              if (view !== 'custom') {
                const destination = next === 'level' ? 'main' : 'query'
                if (view !== destination)
                  void navigate(destination === 'main' ? '/forecast' : '/forecast?view=query', {
                    replace: true,
                  })
              }
            }}
          >
            <option value="level">目标等级</option>
            <option value="time">指定时间</option>
            <option value="power">目标理论神力</option>
          </select>
        </label>
        {kind === 'level' && <Goal draft={draft} goal={goal} />}
        <div className="fc-actions small">
          {kind === 'level' && <GoalSource draft={draft} goal={goal} />}
          {view === 'custom' ? (
            <Link to={kind === 'level' ? '/forecast' : '/forecast?view=query'}>
              恢复默认估算
            </Link>
          ) : (
            <Link
              to="/forecast?view=custom"
              onClick={() => {
                if (selectedKind('custom', fields.kind) !== kind) set('kind', kind)
              }}
            >
              应用自定义取样
            </Link>
          )}
        </div>
      </div>
      {/* Long inputs scroll inside the field. Keep the full normalized target readable. */}
      {kind === 'level' && target && goal.length > 10 && (
        <p className="small">目标 {grouped(target)} 级</p>
      )}
      {kind === 'level' && goalNotice && (
        <p role="status" className="small error">
          {goalNotice}
        </p>
      )}
      {kind === 'time' && <TimeFields draft={draft} zone={zone} />}
      {kind === 'power' && (
        <div className="fc-power">
          <TextField
            label="目标理论神力"
            inputMode="decimal"
            value={fields.power ?? ''}
            onChange={(value) => set('power', value)}
          />
          <label>
            目标神力单位
            <select value={fields.unit ?? 'AA'} onChange={(e) => set('unit', e.target.value)}>
              <option value="">原始值</option>
              {powerUnits.map((unit) => (
                <option key={unit}>{unit}</option>
              ))}
            </select>
          </label>
        </div>
      )}
      {view === 'custom' && (
        <>
          {fields.mode !== 'MANUAL_SCENARIO' && (
            <p className="small muted">
              已启用自定义取样 · 间隔须大于{' '}
              {fields.minPairMinutes ?? defaultRange.minPairMinutes} 分钟
            </p>
          )}
          <Scenario draft={draft} issue={issue} />
        </>
      )}
      {latest && !line.mixedPlayers && (
        <div className="fc-anchor small">
          <p className="muted">
            {latest.synthetic ? '转生起点' : '预测起点'} {moment(latest.at, zone)} ·{' '}
            {zone === 'Asia/Shanghai' ? '北京时间' : zone}
          </p>
          <div className="between">
            <strong>{grouped(latest.level)} 级</strong>
            <span>理论神力 {formatPower(latest.power)}</span>
          </div>
          {gap !== undefined && gap > 0n && (
            <p className="muted">
              {latest.synthetic ? '转生起点' : '末次实测'}距目标还差 {grouped(gap)} 级
            </p>
          )}
        </div>
      )}
    </section>
  )
}
