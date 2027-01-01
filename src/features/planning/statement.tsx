import { useState } from 'react'
import type { ReactNode } from 'react'
import { attributes, type Panel } from '../../domain/model'
import type { Candidate, Step } from '../../domain/planner'
import { formatPower, grouped } from '../../domain/power'
import { fields } from '../../domain/workbook'
import { moment } from '../forecast/presentation'
import { duration } from './presentation'

export function Amount({ label, value }: { label: string; value?: string | bigint }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value === undefined ? '未记录' : formatPower(value)}</dd>
    </div>
  )
}

export function Flags({ messages }: { messages: string[] }) {
  if (!messages.length) return null
  return (
    <div className="plan-caption muted small">
      {[...new Set(messages)].map((message) => (
        <p key={message}>{message}</p>
      ))}
    </div>
  )
}

export function Condition({ children, label }: { children: ReactNode; label: string }) {
  const [open, setOpen] = useState(false)
  return (
    <details className="plan-disclosure" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{label}</summary>
      {open && children}
    </details>
  )
}

function PanelReadout({ panel }: { panel: Panel }) {
  const present = attributes.filter((k) => panel[k] !== undefined)
  return (
    <p className="small muted">{present.map((k) => fields[k] + ' ' + panel[k]).join(' · ')}</p>
  )
}

function Entry({
  step,
  index,
  zone,
  incomplete,
}: {
  step: Step
  index: number
  zone: string
  incomplete: boolean
}) {
  const { kind, at, end, level, power, payout, balance, spent, activeMs, panel } = step
  const tail = kind === 'tail'
  const booked = !tail && !incomplete
  return (
    <li>
      <h4>
        {kind === 'purchase'
          ? '直接购买'
          : tail
            ? '截止时的未结算轮'
            : '第 ' + index + ' 轮 · 计划转生'}
      </h4>
      <p className="small muted">
        {moment(at, zone)}
        {end > at ? ' 至 ' + moment(end, zone) : ''}
      </p>
      {kind !== 'purchase' && (
        <p>
          成长 {duration(activeMs)}，
          {level && power
            ? '末端 ' + grouped(level) + ' 级，理论神力 ' + formatPower(power)
            : '末端等级待实测'}
          。
        </p>
      )}
      {step.basis && <p className="small muted">{step.basis}</p>}
      {(booked || payout !== undefined) && (
        <dl className="plan-amounts">
          {kind === 'reset' && <Amount label="预计结算" value={payout} />}
          {booked && (
            <>
              <Amount label="预计支出" value={spent} />
              <Amount label="预计结余" value={balance} />
            </>
          )}
        </dl>
      )}
      {!incomplete && <PanelReadout panel={panel} />}
      {(booked || power !== undefined || payout !== undefined) && (
        <details className="plan-disclosure small">
          <summary>核对原始神力</summary>
          <div className="plan-caption">
            {power !== undefined && <p>理论神力 {power}</p>}
            {payout !== undefined && <p>预计结算 {payout}</p>}
            {booked && (
              <p>
                支出 {spent} · 结余 {balance}
              </p>
            )}
          </div>
        </details>
      )}
    </li>
  )
}

export function Steps({ candidate, zone }: { candidate: Candidate; zone: string }) {
  const { steps, offsets, issue, minimum, required } = candidate
  const start = steps[0]?.kind === 'purchase' ? 0 : 1
  return (
    <div className="plan-caption">
      {offsets.length > 0 && (
        <p className="muted small">计划转生偏移 {offsets.map(duration).join('、')}。</p>
      )}
      {steps.length > 0 && (
        <ol className="plan-timeline">
          {steps.map((step, i) => (
            <Entry
              key={i}
              step={step}
              index={i + start}
              zone={zone}
              incomplete={!!issue && step.kind === 'reset' && i === steps.length - 1}
            />
          ))}
        </ol>
      )}
      {issue && <p className="hint">{issue}</p>}
      {required !== undefined && BigInt(required) > 0n && (
        <p>
          还需结算 {formatPower(required)}
          {minimum ? '，至少 ' + grouped(minimum) + ' 级' : ''}。
        </p>
      )}
    </div>
  )
}
