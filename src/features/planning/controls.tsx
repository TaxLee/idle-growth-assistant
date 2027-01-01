import { useEffect, useRef, type ReactNode } from 'react'
import type { ScheduleInput } from '../../domain/planner'
import { Link } from 'react-router'
import type { useFields } from '../../app/context'
import type { Panel } from '../../domain/model'
import { combat, fields } from '../../domain/workbook'
import { Card, Icon, TextField } from '../../ui/shared'
import { editTarget, restoreTargets, scopes, type Goals, type View } from './form'

export type Editor = ReturnType<typeof useFields>

type GoalControls = {
  editor: Editor
  view: View
  goals: Goals
  confirmed: Panel
  feesOpen: boolean
  onFees: (open: boolean) => void
}

export function GoalEditor({ editor, view, goals, confirmed, feesOpen, onFees }: GoalControls) {
  const { fields: draft, patch, set, replace } = editor
  const { policy, common, manual, preview, scope, values, originals, targets, errors, deltas } =
    goals
  const calculator = '/calculator?from=forecast&view=' + view + '#attributes'
  const fallback = scope.filter((k) => originals[k] && !confirmed[k])
  const missing = scope.some((k) => !originals[k] && !goals.conflicts[k])
  const conflict = scope.some((k) => goals.conflicts[k])
  function choosePolicy(next: string) {
    if (next === 'priority' && draft.exp === undefined && draft.other === undefined)
      patch({
        policy: next,
        exp: policy === 'stats' ? '' : (values.exp ?? ''),
        other: policy === 'stats' ? '' : (values.other ?? ''),
      })
    else set('policy', next)
  }
  function toggleCommon(checked: boolean) {
    const same = combat.every((k) => values[k] === values.attack)
    if (checked)
      patch({ individual: '0', common: draft.common ?? (same ? (values.attack ?? '') : '') })
    else set('individual', '1')
  }
  return (
    <Card
      title="属性目标"
      icon="sliders2"
      actions={
        (manual || policy === 'priority') && (
          <button className="quiet small" onClick={() => replace(restoreTargets(draft))}>
            恢复计算器目标
          </button>
        )
      }
    >
      <div className="plan-options">
        <label>
          规划范围
          <select value={policy} onChange={(e) => choosePolicy(e.currentTarget.value)}>
            <option value="all">五维一起升</option>
            <option value="stats">{scopes.stats}</option>
            <option value="priority">{scopes.priority}</option>
          </select>
        </label>
        <label className="plan-check">
          <input
            type="checkbox"
            checked={common}
            onChange={(e) => toggleCommon(e.currentTarget.checked)}
          />
          战斗三项同值
        </label>
      </div>
      {common && (
        <TextField
          label="战斗三项共同目标"
          inputMode="numeric"
          value={draft.common ?? ''}
          onChange={(v) => set('common', v)}
        />
      )}
      {policy === 'priority' && (
        <p className="small muted">
          先升经验加成，再升生命值。只填要优先提高的项目，其余神力用于所选战斗目标。
        </p>
      )}
      <table className="plan-fields">
        <caption className="sr-only">所选属性的当前值、计划目标与待提高的点数</caption>
        <thead>
          <tr>
            <th scope="col">属性</th>
            <th scope="col">原值</th>
            <th scope="col">目标</th>
            <th scope="col">差额</th>
          </tr>
        </thead>
        <tbody>
          {scope.map((key) => {
            const shared = common && key !== 'exp' && key !== 'other'
            const name = key === 'bonus' ? '物理／法术加成' : fields[key]
            return (
              <tr key={key}>
                <th scope="row">{fields[key]}</th>
                <td>{goals.conflicts[key] ? '待核对' : (originals[key] ?? '—')}</td>
                <td>
                  {shared ? (
                    <strong>{values[key] || '—'}</strong>
                  ) : (
                    <input
                      aria-label={name + '目标'}
                      inputMode={key === 'exp' ? 'decimal' : 'numeric'}
                      aria-invalid={!!errors[key] && !!originals[key]}
                      value={values[key] ?? ''}
                      placeholder={preview ? (targets[key] ?? '—') : '—'}
                      onChange={(e) => patch(editTarget(goals, key, e.currentTarget.value))}
                    />
                  )}
                </td>
                <td>{deltas[key] ?? '—'}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <div className="plan-caption small muted">
        <p>
          {preview
            ? '还没填目标，暂按战斗三项最低值加 1 点试算。'
            : (manual || policy === 'priority' ? '本档自定目标' : '跟随计算器目标') +
              '，留空项保持原值。'}
        </p>
        {fallback.length > 0 && (
          <p>{fallback.map((k) => fields[k]).join('、')}采用计算器原值。</p>
        )}
      </div>
      <div className="between">
        <Link to={calculator}>
          <Icon name="pencil" /> {missing ? '填写属性原值' : '打开计算器'}
        </Link>
        {conflict && <Link to={'/records?from=forecast&view=' + view}>核对实测原值</Link>}
      </div>
      <details
        className="plan-disclosure"
        open={feesOpen}
        onToggle={(e) => onFees(e.currentTarget.open)}
      >
        <summary>费用、配点与结算</summary>
        <div className="stack">
          <label>
            升级费用
            <select
              value={draft.cost ?? 'workbook'}
              onChange={(e) => set('cost', e.currentTarget.value)}
            >
              <option value="workbook">按收益表试算</option>
              <option value="receipt">仅用本档整笔购买回执</option>
            </select>
          </label>
          <label>
            预计结算
            <select
              id="plan-payout"
              value={draft.payout ?? 'cube'}
              onChange={(e) => set('payout', e.currentTarget.value)}
            >
              <option value="cube">按等级立方试算</option>
              <option value="paired">按本档已核对的结算比例</option>
              <option value="unknown">只算资金缺口</option>
            </select>
          </label>
          <p className="muted small">
            {policy !== 'stats' ? '先满足经验加成与生命值目标。' : ''}
            战斗三项先补最低项。预算与预计结算只用于情景比较，转生前请核对实际到账。
          </p>
        </div>
      </details>
    </Card>
  )
}

// Reveal invalid or missing settings. Correcting a field must not close a panel
// under the user's finger, so subsequent toggles stay with the native disclosure.
function useReveal(required: boolean) {
  const ref = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    if (required && ref.current) ref.current.open = true
  }, [required])
  return ref
}

export function ScheduleControls({
  editor,
  goals,
  zone,
  input,
  issue,
  feesOpen,
  children,
}: {
  editor: Editor
  goals: Goals
  zone: string
  input?: ScheduleInput
  issue?: string
  feesOpen: boolean
  children: ReactNode
}) {
  const reveal = useReveal(!input || feesOpen || editor.conflict)
  const overheadIssue = issue?.includes('操作耗时')
  const daysIssue = issue?.startsWith('搜索')
  const fallbackIssue = issue?.startsWith('假设日增量')
  const windowIssue = issue?.includes('可操作时段')
  const revealTime = useReveal(!!(overheadIssue || fallbackIssue || windowIssue))
  const warning = issue && (
    <p className="error small" role="alert" id="schedule-field-warning">
      {issue}
    </p>
  )
  const shared =
    goals.targets.attack && combat.every((key) => goals.targets[key] === goals.targets.attack)
  const label = !input
    ? '待补充'
    : input.mode === 'deadline'
      ? '期末最低项'
      : shared && goals.policy === 'stats'
        ? '战斗三项各 ' + goals.targets.attack
        : scopes[goals.policy] + '购齐'

  const { fields: draft, set, patch } = editor
  const preset = draft.horizonPreset ?? '7'
  const limited = draft.limited === '1'
  const choose = (value: string) => {
    if (value === 'custom' && draft.customDays === undefined)
      patch({ horizonPreset: value, customDays: preset })
    else set('horizonPreset', value)
  }
  return (
    <details className="plan-adjust" ref={reveal}>
      <summary>
        <span>调整日程与目标</span>
        <span className="small muted">
          {label}
          {input && ' · ' + input.days + ' 天'}
          {goals.preview && ' · 试算'}
        </span>
      </summary>
      <div className="stack">
        <Card title="日程设置" icon="calendar3">
          <div className="plan-options">
            <label>
              规划目标
              <select
                value={goals.mode}
                onChange={(e) => set('objective', e.currentTarget.value)}
              >
                <option value="target">最快购齐所选目标</option>
                <option value="deadline">期限内提高战斗三项最低值</option>
              </select>
            </label>
            <label>
              搜索期限
              <select value={preset} onChange={(e) => choose(e.currentTarget.value)}>
                {['7', '30', '90'].map((d) => (
                  <option value={d} key={d}>
                    {d} 天
                  </option>
                ))}
                <option value="custom">自定天数</option>
              </select>
            </label>
          </div>
          {preset === 'custom' && (
            <TextField
              label="自定天数"
              inputMode="decimal"
              value={draft.customDays ?? '7'}
              placeholder="例如 0.5，最多 366 天"
              onChange={(v) => set('customDays', v)}
            />
          )}
          {daysIssue && warning}
          {goals.mode === 'deadline' && (
            <p className="small muted">
              {goals.policy === 'stats' ? '' : '优先满足所选的经验加成和生命值。'}
              战斗三项不限目标上限，比较期末最低项。
            </p>
          )}
          <details className="plan-disclosure" ref={revealTime}>
            <summary>可操作时段与自定日程</summary>
            <div className="stack">
              <label className="plan-check">
                <input
                  type="checkbox"
                  checked={limited}
                  onChange={(e) => set('limited', e.currentTarget.checked ? '1' : '0')}
                />
                限定每日可操作时段
              </label>
              {limited && (
                <>
                  <div className="plan-time-pair">
                    <TextField
                      type="time"
                      label="窗口开始"
                      value={draft.windowStart ?? '08:00'}
                      onChange={(v) => set('windowStart', v)}
                    />
                    <TextField
                      type="time"
                      label="窗口结束"
                      value={draft.windowEnd ?? '22:00'}
                      onChange={(v) => set('windowEnd', v)}
                    />
                  </div>
                  {windowIssue && warning}
                  <p className="muted small">
                    时区 {zone}。时段可跨午夜，整次操作需在时段内完成。
                  </p>
                </>
              )}
              <TextField
                label="每次转生额外操作耗时（分钟）"
                aria-invalid={overheadIssue}
                aria-describedby={overheadIssue ? 'schedule-field-warning' : undefined}
                inputMode="numeric"
                value={draft.overhead ?? '0'}
                onChange={(v) => set('overhead', v)}
              />
              {overheadIssue && warning}
              <TextField
                label="自定各次转生间隔（天）"
                placeholder="例如 3+5+6"
                value={draft.intervals ?? ''}
                onChange={(v) => set('intervals', v)}
              />
              <p className="muted small">
                用加号或逗号分隔每次等待的天数。3+5+6 表示第 3、8、14 天转生。
              </p>
              <TextField
                label="缺随访时假设日增量（原始神力）"
                placeholder="选填，0 表示没有增长"
                inputMode="numeric"
                value={draft.fallback ?? ''}
                onChange={(v) => set('fallback', v)}
              />
              {fallbackIssue && warning}
              <p className="muted small">
                有同面板历史时先按共同覆盖的时长估算，只有超出的时间才使用假设日增量或本轮速率。
              </p>
              {!draft.fallback && (
                <label className="plan-check">
                  <input
                    type="checkbox"
                    checked={draft.carry !== '0'}
                    onChange={(e) => set('carry', e.currentTarget.checked ? '1' : '0')}
                  />
                  缺少同轮龄实测时沿用本轮预计日增量
                </label>
              )}
            </div>
          </details>
        </Card>
        {!(daysIssue || overheadIssue || fallbackIssue || windowIssue) && warning}
        {children}
      </div>
    </details>
  )
}

export function RoundEditor({ editor, issue }: { editor: Editor; issue?: string }) {
  const reveal = useReveal(!!issue)

  const { fields: draft, set, replace } = editor
  const schedule = draft['rounds.schedule'] ?? 'auto',
    growth = draft['rounds.growth'] ?? 'auto'
  function defaults() {
    replace(Object.fromEntries(Object.entries(draft).filter(([k]) => !k.startsWith('rounds.'))))
  }
  return (
    <details className="plan-adjust plan-round-editor" ref={reveal}>
      <summary>
        <span>调整多轮推演</span>
        <span className="small muted">
          {schedule === 'fixed'
            ? '自填日程'
            : schedule === 'historical'
              ? '参考历史轮长'
              : '自动安排'}
          {growth === 'manual' && ' · 自填增速'}
        </span>
        {issue && (
          <span className="plan-round-issue" role="alert">
            {issue}
          </span>
        )}
      </summary>
      <div className="stack">
        <div className="plan-round-row">
          <TextField
            label="推演时长（小时）"
            inputMode="decimal"
            value={draft['rounds.horizon'] ?? '72'}
            onChange={(v) => set('rounds.horizon', v)}
          />
          <label>
            转生日程
            <select
              value={schedule}
              onChange={(e) => set('rounds.schedule', e.currentTarget.value)}
            >
              <option value="auto">自动安排</option>
              <option value="historical">参考历史轮长</option>
              <option value="fixed">自填日程</option>
            </select>
          </label>
        </div>
        {schedule === 'auto' && draft['rounds.horizon'] === undefined && (
          <p className="small muted">
            从末次实测起，自动推演至少 72 小时，覆盖首转及下一轮。手填时长优先。
          </p>
        )}
        {schedule === 'fixed' && (
          <div className="plan-round-row">
            <TextField
              label="距首次转生的小时数"
              inputMode="decimal"
              value={draft['rounds.wait'] ?? '12'}
              onChange={(v) => set('rounds.wait', v)}
            />
            <TextField
              label="后续每轮成长小时数"
              inputMode="decimal"
              value={draft['rounds.duration'] ?? '24'}
              onChange={(v) => set('rounds.duration', v)}
            />
            <TextField
              label="每次转生后停顿小时数"
              inputMode="decimal"
              value={draft['rounds.pause'] ?? '0'}
              onChange={(v) => set('rounds.pause', v)}
            />
          </div>
        )}
        <label>
          后续各轮增长依据
          <select value={growth} onChange={(e) => set('rounds.growth', e.currentTarget.value)}>
            <option value="auto">自动估算</option>
            <option value="historical">对照历史同轮龄</option>
            <option value="current_rate">沿用本轮参考速率</option>
            <option value="manual">自填每轮神力增速</option>
          </select>
        </label>
        {growth === 'manual' && (
          <TextField
            label="后续各轮假设速率（AA/天）"
            inputMode="decimal"
            placeholder="0 表示保持 1 级"
            value={draft['rounds.rate'] ?? ''}
            onChange={(v) => set('rounds.rate', v)}
          />
        )}
        <button onClick={defaults}>恢复自动推演</button>
        <div className="plan-target-links">
          <Link to="/forecast">
            调整本轮目标等级 <Icon name="arrow-right" />
          </Link>
          <Link to="/forecast?view=attributes">
            调整属性目标与预算 <Icon name="arrow-right" />
          </Link>
        </div>
      </div>
    </details>
  )
}
