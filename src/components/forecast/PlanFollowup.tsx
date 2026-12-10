import { useState } from 'react'
import { useSlot } from '../../app/useSlot'
import type { ScheduleReply } from '../../forecast/scheduleRun'
import type { PlanTrial } from '../../forecast/planTrial'
import { freezePlan } from '../../storage/planTrials'
import { FrozenComparison } from './FrozenComparison'
import { duration, stamp, panelText } from './scheduleFormat'

function mae(m: { count: number; absoluteSum: bigint }, scale = 1n) {
  const denominator = BigInt(m.count) * scale
  const n = (m.absoluteSum * 100n + denominator / 2n) / denominator
  return n / 100n + '.' + String(n % 100n).padStart(2, '0')
}

const errorMeasures = [
  ['settlement', '到账', '原始神力'],
  ['spending', '支出', '原始神力'],
  ['cubeAtFinal', '实测等级对应的结算', '原始神力'],
  ['sameBasket', '实际购买项的费用', '原始神力'],
  ['growth', '成长', '级'],
  ['commonGrowth', '相同区间的规划成长', '级'],
  ['carried', '相同区间沿用本轮增速', '级'],
  ['panel', '期末最低项', '点'],
  ['unchangedPanel', '维持起点面板', '点'],
  ['etaMs', '首次购齐', '小时'],
] as const

export function PlanFollowup({
  result,
  trials,
  zone,
}: {
  result: ScheduleReply
  trials: PlanTrial[]
  zone: string
}) {
  const { database, id } = useSlot()
  const [choice, setChoice] = useState('')
  const [message, setMessage] = useState('')
  const options = result.drafts ?? []
  const selected = options.find((v) => v.label === choice) ?? options[0]
  const saved = trials.some((t) => t.anchor === result.anchor && t.slot === id)
  const reports = result.followups ?? []
  const accuracy = result.advice?.accuracy
  const scored = errorMeasures.filter(
    ([key]) => accuracy && accuracy[key].count > 0,
  )
  const latest = reports.toSorted((a, b) => b.anchor - a.anchor)[0]
  return (
    <>
      {database && selected && !saved && (
        <details>
          <summary>保存并跟进日程</summary>
          <label>
            准备执行的日程
            <select
              value={selected.label}
              onChange={(e) => setChoice(e.target.value)}
            >
              {options.map((v) => (
                <option key={v.label}>{v.label}</option>
              ))}
            </select>
          </label>
          <p>
            首次转生{' '}
            {stamp(
              selected.draft.anchor + selected.draft.steps[0].offset,
              zone,
            )}
            。
          </p>
          <button
            type="button"
            onClick={async () => {
              try {
                await freezePlan(database, id, selected.draft)
                setMessage('日程已冻结。')
              } catch (e) {
                setMessage(
                  e instanceof Error ? e.message : '保存失败，请重试。',
                )
              }
            }}
          >
            冻结这条日程
          </button>
        </details>
      )}
      {message && <p role="status">{message}</p>}
      {latest && (
        <p>
          最近一次跟进 ·{' '}
          {latest.status === 'missing' || latest.status === 'waiting'
            ? '已保存日程，尚无完整实测可对照。'
            : latest.reason}
        </p>
      )}
      {!!reports.length && (
        <details>
          <summary>查看冻结日程与随访误差（{reports.length}）</summary>
          <p>
            已核对 {reports.filter((r) => r.status === 'complete').length}{' '}
            份，执行偏离 {reports.filter((r) => r.status === 'deviated').length}{' '}
            份，未按期购齐 {reports.filter((r) => r.status === 'missed').length}{' '}
            份，尚待补齐{' '}
            {
              reports.filter(
                (r) => r.status === 'missing' || r.status === 'waiting',
              ).length
            }{' '}
            份。
          </p>
          {accuracy && scored.length > 0 && (
            <details>
              <summary>平均绝对误差</summary>
              {scored.map(([key, label, unit]) => (
                <p key={key}>
                  {label} {mae(accuracy[key], key === 'etaMs' ? 3600000n : 1n)}{' '}
                  {unit}
                </p>
              ))}
            </details>
          )}
          {reports
            .toSorted((a, b) => b.anchor - a.anchor)
            .map((r) => {
              const t = trials.find((t) => t.id === r.id)!
              return (
                <article key={r.id} className="round-projection">
                  <h4>
                    {stamp(t.frozenAt, zone)} · {duration(t.horizon)} ·{' '}
                    {t.goals ? '最快购齐' : '期末最低项'}
                  </h4>
                  <p>
                    {r.status === 'missing' || r.status === 'waiting'
                      ? '现有实测不足以核对这份日程。'
                      : r.reason}
                  </p>
                  <p>
                    计划转生{' '}
                    {t.steps
                      .map((v) => stamp(t.anchor + v.offset, zone))
                      .join('、')}
                    。截止 {stamp(t.anchor + t.horizon, zone)}。
                  </p>
                  {r.deviations.map((d, i) => (
                    <p key={i}>
                      第 {i + 1} 次 · 等级误差 {String(d.levelError)}{' '}
                      级，到账误差 {String(d.settlementError)}、支出误差{' '}
                      {String(d.costError)} 原始神力。按实测等级立方误差{' '}
                      {String(d.actualSettlement - d.predictedSettlement)}
                      ，按实际购买数量的工作簿费用误差{' '}
                      {String(d.paid - d.basketPrice)} 原始神力。转生偏移{' '}
                      {duration(d.timingMs)}。
                    </p>
                  ))}
                  {r.endpoint && (
                    <p>
                      终点实测 {panelText(r.endpoint.panel)}，余额{' '}
                      {r.endpoint.balance} 原始神力。
                    </p>
                  )}
                  {r.panelError !== undefined && (
                    <p>
                      期末最低项误差 {String(r.panelError)}{' '}
                      点，维持起点面板的误差 {String(r.unchangedPanelError)}{' '}
                      点，余款误差 {String(r.balanceError)} 原始神力。
                    </p>
                  )}
                  {r.etaErrorMs !== undefined && (
                    <p>首次购齐用时误差 {duration(r.etaErrorMs)}。</p>
                  )}
                  <details>
                    <summary>预计转生与购买</summary>
                    {t.steps.map((v, i) => (
                      <p key={i}>
                        第 {i + 1} 次预计 {v.level} 级，预计结算 {v.settled}
                        ，花费 {v.spent}，余 {v.balance} 原始神力。
                      </p>
                    ))}
                  </details>
                  <FrozenComparison trial={t} />
                </article>
              )
            })}
        </details>
      )}
    </>
  )
}
