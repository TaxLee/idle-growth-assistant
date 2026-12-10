import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import { useHistorySnapshot } from '../../app/useHistorySnapshot'
import { useSlot } from '../../app/useSlot'
import { useWorkspace } from '../../app/useWorkspace'
import { combatFields } from '../../domain/attributeBudget'
import { floorStat } from '../../forecast/schedule'
import type {
  ScheduleForm,
  ScheduleReply,
  ScheduleRequest,
} from '../../forecast/scheduleRun'
import { PlanAssumptions, PlanGoalFields } from './PlanFields'
import { PlanFollowup } from './PlanFollowup'
import { Gate, LedgerDisclosure } from './ScheduleDetails'
import { duration, panelText, planScore, stamp } from './scheduleFormat'

export function SchedulePlanner() {
  const { values, write } = useWorkspace()
  const { id: slot } = useSlot()
  const { snapshot, asOf, error, retry } = useHistorySnapshot()
  const preset = values['plan.horizonPreset'] ?? '7'
  const form = useMemo<ScheduleForm>(
    () => ({
      mode:
        values['plan.objective'] === 'target' ||
        (values['plan.objective'] === undefined &&
          (values['plan.common']?.trim() ||
            combatFields.some(
              (k) =>
                values[`target.${k}`]?.trim() || values[`plan.${k}`]?.trim(),
            )))
          ? 'target'
          : 'deadline',
      days: preset === 'custom' ? (values['plan.customDays'] ?? '7') : preset,
      overhead: values['plan.overhead'] ?? '0',
      limited: values['plan.limited'] === '1',
      open: values['plan.windowStart'] ?? '08:00',
      close: values['plan.windowEnd'] ?? '22:00',
      fallback: values['plan.fallback'] ?? '',
      custom: values['plan.intervals'] ?? '',
    }),
    [values, preset],
  )
  const [attempt, setAttempt] = useState(0)
  const worker = useRef<Worker | null>(null)
  const request = useMemo<ScheduleRequest | undefined>(
    () =>
      snapshot && {
        carryCurrentRate: true,
        trials: snapshot.planTrials,
        history: {
          observations: snapshot.observations,
          events: snapshot.events,
          balances: snapshot.balances,
          deletions: snapshot.deletions,
        },
        revision: snapshot.revision,
        zone: snapshot.settings.timeZone,
        asOf,
        slot,
        form,
        values: Object.fromEntries(
          Object.entries(values).filter(
            ([key]) =>
              key.startsWith('plan.') ||
              key.startsWith('target.') ||
              key.startsWith('current.'),
          ),
        ),
      },
    [snapshot, asOf, slot, form, values],
  )
  const [response, setResponse] = useState<{
    request: ScheduleRequest
    data: ScheduleReply
    attempt: number
  }>()
  useEffect(() => {
    if (!request) return
    const w = new Worker(
      new URL('../../forecast/schedule.worker.ts', import.meta.url),
      { type: 'module' },
    )
    worker.current = w
    w.onmessage = (e: MessageEvent<ScheduleReply>) =>
      setResponse({ request, data: e.data, attempt })
    w.onerror = () =>
      setResponse({
        request,
        data: {
          done: true,
          warnings: [],
          historyIds: [],
          refs: [],
          error: '本地搜索未能完成，请重新计算。',
        },
        attempt,
      })
    w.postMessage(request)
    return () => {
      w.terminate()
      worker.current = null
    }
  }, [request, attempt])
  const result =
    response && request === response.request && attempt === response.attempt
      ? response.data
      : undefined
  const zone = request?.zone ?? 'Asia/Shanghai',
    anchor = result?.anchor ?? 0
  const s = result?.search,
    best = s?.best,
    target = form.mode === 'target'
  const unsupported = s?.comparisons.find(
    (c) => c.plan.status === 'unsupported',
  )
  return (
    <section
      className="mist-cool-panel history-panel attribute-plan mt-5 text-slate-300"
      aria-labelledby="schedule-title"
    >
      <h2 id="schedule-title" className="text-xl font-semibold text-slate-100">
        转生与加点日程
      </h2>
      <div className="grid gap-x-4 sm:grid-cols-2">
        <label>
          规划目标
          <select
            value={form.mode}
            onChange={(e) => write({ 'plan.objective': e.target.value })}
          >
            <option value="deadline">期限内提高三维最低项</option>
            <option value="target">最快让三项都达标</option>
          </select>
        </label>
        <label>
          搜索期限
          <select
            value={preset}
            onChange={(e) => {
              const next = e.target.value
              if (next === 'custom' && values['plan.customDays'] === undefined)
                write({
                  'plan.horizonPreset': next,
                  'plan.customDays': form.days,
                })
              else write({ 'plan.horizonPreset': next })
            }}
          >
            {['7', '30', '90'].map((d) => (
              <option key={d} value={d}>
                {d} 天
              </option>
            ))}
            <option value="custom">自定期限</option>
          </select>
        </label>
        {preset === 'custom' && (
          <label>
            自定天数
            <input
              inputMode="decimal"
              value={form.days}
              onChange={(e) => write({ 'plan.customDays': e.target.value })}
            />
          </label>
        )}
      </div>
      {target && <PlanGoalFields panel={result?.panel} />}
      {error ? (
        <p role="alert">
          读取本档失败。<button onClick={retry}>重新读取</button>
        </p>
      ) : !result ? (
        <p role="status">正在读取本档并比较日程…</p>
      ) : (
        <>
          <div className="attribute-answer" aria-live="polite">
            {!!result.advice?.windows.length && (
              <p>
                {result.advice.status === 'qualified'
                  ? '建议首转'
                  : '可行首转时段'}{' '}
                ·{' '}
                {result.advice.windows
                  .map((w) =>
                    w === null ? '全程保留本轮' : stamp(anchor + w, zone),
                  )
                  .join('、')}
              </p>
            )}
            {result.error && <p>{result.error}</p>}
            {result.scenarioNote && <p>日程估算{result.scenarioNote}。</p>}
            {result.error && result.purchaseBudget !== undefined && (
              <p>
                {target ? '购齐三项目标' : '最低项再升 1 点'}的总购买预算为{' '}
                {String(result.purchaseBudget)} 原始神力。
              </p>
            )}
            {result.error && result.observedCube !== undefined && (
              <p>
                实测等级对应理论神力 {String(result.observedCube)} 原始神力。
              </p>
            )}
            {result.done && result.advice?.status !== 'qualified' && (
              <Gate value={unsupported?.plan.threshold ?? result.threshold} />
            )}
            {result.done &&
              best &&
              !s?.cancelled &&
              result.advice?.status !== 'qualified' && (
                <p>
                  {target &&
                  best.initialPurchase &&
                  best.reachedAt === best.initialPurchase.at &&
                  best.rows.length === 0
                    ? '按预计费用，建议先用现有余额购齐。'
                    : best.offsets.length
                      ? '按本次比较，可参考 ' +
                        stamp(anchor + best.offsets[0], zone) +
                        ' 首转的日程。'
                      : '按本次比较，可先保留本轮。'}
                </p>
              )}
            {result.already && <h3>按起点面板已达标 · 0 小时</h3>}
            {best && (
              <>
                <h3>已评估方案中 · {planScore(best, anchor, target)}</h3>
                <p>
                  {best.initialPurchase &&
                    '在 ' +
                      stamp(best.initialPurchase.at, zone) +
                      ' 用现款先购买。'}
                  {best.rows[0]?.residual
                    ? '全程保留本轮。'
                    : best.rows.length && best.offsets.length
                      ? '该推演首次转生 ' +
                        stamp(anchor + best.offsets[0], zone) +
                        '（等待 ' +
                        duration(best.offsets[0]) +
                        '）。'
                      : ''}
                  预计余款 {String(best.balance)} 原始神力。
                </p>
                <p>{panelText(best.panel)}</p>
                {!!s?.runnerUp && (
                  <p>
                    {target
                      ? '下一档达标用时多 ' +
                        duration(s.runnerUp.reachedAt! - best.reachedAt!)
                      : '与下一档相差 ' +
                        (floorStat(best.panel) - floorStat(s.runnerUp.panel)) +
                        ' 点'}
                    。
                  </p>
                )}
              </>
            )}
            {s && !best && (
              <h3>
                {s.feasible
                  ? '已算完的方案在期限内未达标'
                  : '当前条件不足以算完候选日程'}
              </h3>
            )}
            {result.anchor !== undefined && (
              <p>
                从最后实测 {stamp(anchor, zone)}（{zone}）的 {result.level}{' '}
                级起算。
              </p>
            )}
            {unsupported && !best && (
              <p>建议继续记录等级，积累可对照的轮龄。</p>
            )}
            {(result.error || !best) && result.daily && (
              <p>仅看本轮，再挂机 24 小时预计 {result.daily} 级。</p>
            )}
          </div>
          <PlanFollowup
            result={result}
            trials={snapshot?.planTrials ?? []}
            zone={zone}
          />
          <p>
            <Link to="/calculator">打开计算器</Link> ·{' '}
            <Link to="/records?add=level">补记等级</Link>
          </p>
          {s && (
            <>
              <p role="status">
                {s.cancelled
                  ? '搜索已取消，保留已算结果'
                  : result.done
                    ? '搜索完成'
                    : '正在本地搜索'}{' '}
              </p>
              {best && (
                <LedgerDisclosure
                  title="查看领先日程的逐轮账目"
                  plan={best}
                  zone={zone}
                  anchor={anchor}
                />
              )}
              <details>
                <summary>比较候选与并列日程</summary>
                {[
                  ...s.comparisons,
                  ...s.tied.map((plan, i) => ({
                    plan,
                    label: '并列示例 ' + (i + 1),
                  })),
                  ...(s.runnerUp
                    ? [{ plan: s.runnerUp, label: '下一档方案' }]
                    : []),
                ].map(({ plan, label }) => (
                  <LedgerDisclosure
                    key={label}
                    title={label + ' · ' + planScore(plan, anchor, target)}
                    plan={plan}
                    zone={zone}
                    anchor={anchor}
                  />
                ))}
              </details>
            </>
          )}
        </>
      )}
      {!error && (
        <button
          type="button"
          onClick={() =>
            !result?.done
              ? worker.current?.postMessage('cancel')
              : setAttempt((n) => n + 1)
          }
        >
          {!result?.done ? '取消搜索' : '重新计算日程'}
        </button>
      )}
      <details>
        <summary>可操作时段与自定日程</summary>
        <label>
          每次转生额外操作耗时（分钟）
          <input
            inputMode="numeric"
            value={form.overhead}
            onChange={(e) => write({ 'plan.overhead': e.target.value })}
          />
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={form.limited}
            onChange={(e) =>
              write({ 'plan.limited': e.target.checked ? '1' : '0' })
            }
          />
          限定每日可操作时段（{zone}）
        </label>
        {form.limited && (
          <>
            <label>
              窗口开始
              <input
                type="time"
                value={form.open}
                onChange={(e) => write({ 'plan.windowStart': e.target.value })}
              />
            </label>
            <label>
              窗口结束
              <input
                type="time"
                value={form.close}
                onChange={(e) => write({ 'plan.windowEnd': e.target.value })}
              />
            </label>
          </>
        )}
        <label>
          自定各次转生间隔（天）
          <input
            value={form.custom}
            placeholder="例如 3+5+6，首段可填 0"
            onChange={(e) => write({ 'plan.intervals': e.target.value })}
          />
        </label>
        <label>
          缺随访时假设的理论神力增量（原始神力／天）
          <input
            inputMode="numeric"
            value={form.fallback}
            placeholder="选填"
            onChange={(e) => write({ 'plan.fallback': e.target.value })}
          />
        </label>
      </details>
      <PlanAssumptions />
    </section>
  )
}
