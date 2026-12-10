import { useState } from 'react'
import type { Simulation, Threshold } from '../../forecast/schedule'
import { formatGamePower } from '../../format/scenarioPower'
import { stamp, panelText, duration } from './scheduleFormat'
export function Gate({ value }: { value?: Threshold }) {
  if (!value) return null
  return (
    <p>
      {value.label}，
      {value.raw === undefined
        ? '按当前费用情景暂无法估算。'
        : '还需结算 ' +
          formatGamePower(value.raw) +
          '（' +
          value.raw +
          ' 原始神力）。'}
      {value.level !== undefined &&
        '按当前结算情景，至少 ' + value.level + ' 级。'}
    </p>
  )
}
function PlanLedger({
  plan,
  zone,
  anchor,
}: {
  plan: Simulation
  zone: string
  anchor: number
}) {
  return (
    <>
      {plan.initialPurchase && (
        <p>
          {stamp(plan.initialPurchase.at, zone)} 按现款先购，购买前等级{' '}
          {String(plan.initialPurchase.beforeGrowth.level ?? '未知')} 级。期初{' '}
          {String(plan.initialPurchase.opening)}，支出{' '}
          {String(plan.initialPurchase.spent)}，余{' '}
          {String(plan.initialPurchase.balance)} 原始神力。
          {panelText(plan.initialPurchase.panel)}。
        </p>
      )}
      {plan.reason && (
        <p>
          {plan.status === 'unsupported' &&
          plan.rows.length > 0 &&
          plan.rows.at(-1)?.growth.level === undefined
            ? '请补记该轮龄的等级或填写神力日增量。'
            : plan.reason}
        </p>
      )}
      <Gate value={plan.threshold} />
      {plan.rows.map((r, i) => (
        <article className="round-projection" key={i}>
          <h4>
            第 {i + 1} 轮 · {r.residual ? '截止未转生' : '计划转生'}
          </h4>
          <p>
            {stamp(r.start, zone)} 至 {stamp(r.end, zone)}。起始{' '}
            {String(r.startLevel ?? '未知')} 级，经过{' '}
            {duration(r.end - r.start)}，其中成长 {duration(r.growthMs)}
            。末端轮龄 {r.age === undefined ? '起点未记' : duration(r.age)}。
          </p>
          <p>
            {r.growth.level === undefined
              ? '末端等级待补随访'
              : '末端 ' +
                r.growth.level +
                ' 级，理论神力 ' +
                r.growth.level ** 3n +
                ' 原始神力'}
            。
            {r.residual
              ? ''
              : r.settlement?.raw !== undefined
                ? '预计结算 ' + r.settlement.raw + ' 原始神力。'
                : '预计结算未知。'}
          </p>
          <p>
            期初余额 {String(r.opening)} 原始神力 · {panelText(r.before)}
          </p>
          {r.purchase && (
            <p>
              在 {stamp(r.end, zone)} 重置为 1 级。操作{' '}
              {duration(r.operationMs)}，于 {stamp(r.purchaseAt!, zone)}{' '}
              完成加点。可用 {String(r.opening + r.settlement!.raw!)}，花费{' '}
              {String(r.purchase.spent)}，余 {String(r.purchase.balance)}{' '}
              原始神力。
              {panelText(r.purchase.panel)}
            </p>
          )}
          {r.purchase?.trades?.map((t, index) => (
            <p key={t.id}>
              第 {index + 1} 笔购买 · 花费 {String(t.cost)}，余{' '}
              {String(t.balance)} 原始神力 · {panelText(t.after)}
            </p>
          ))}
        </article>
      ))}
      {plan.reachedAt !== undefined && (
        <p>
          三项在 {stamp(plan.reachedAt, zone)} 全部达标，距实测{' '}
          {duration(plan.reachedAt - anchor)}。
        </p>
      )}
    </>
  )
}

export function LedgerDisclosure({
  title,
  plan,
  anchor,
  zone,
}: {
  title: string
  plan: Simulation
  anchor: number
  zone: string
}) {
  const [open, setOpen] = useState(false)
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{title}</summary>
      {open && (
        <>
          <p>
            计划转生偏移{' '}
            {plan.offsets.length ? plan.offsets.map(duration).join('、') : '无'}
            。
          </p>
          <PlanLedger plan={plan} zone={zone} anchor={anchor} />
        </>
      )}
    </details>
  )
}
