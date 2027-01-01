import { useEffect, useRef, useState } from 'react'
import { problem } from '../../app/files'
import type { Fact, Snapshot } from '../../domain/model'
import { grouped, parseLevel } from '../../domain/power'
import { Modal } from '../../ui/shared'
import { caption, shownTime, sources } from './list'
import type { Put } from './form'

export type ReviewState = { cmd: Put; expected: Snapshot } & (
  | { kind: 'match'; peers: Fact[] }
  | { kind: 'risk'; warnings: string[] }
  | { kind: 'final'; estimate?: string }
)

interface Props {
  step: ReviewState
  close: () => void
  pending: boolean
  proceed: (cmd: Put, expected: Snapshot) => void
}

export function Review({ step, close, proceed, pending }: Props) {
  const { cmd, expected } = step
  const [value, setValue] = useState('')
  const [failure, setFailure] = useState('')
  const holder = useRef<HTMLDivElement>(null)
  useEffect(() => {
    holder.current?.scrollIntoView?.({ block: 'nearest' })
  }, [step])
  function confirm(level: string | null) {
    if (!('level' in cmd.fact)) return
    try {
      const confirmedFinalLevel = level === null ? null : parseLevel(level).toString()
      proceed({ ...cmd, fact: { ...cmd.fact, confirmedFinalLevel } }, expected)
    } catch (error) {
      setFailure(problem(error))
    }
  }
  if (step.kind === 'final')
    return (
      <Modal title="转生前是多少级？" onClose={close}>
        <p>
          {step.estimate
            ? '上轮最后记录 ' + grouped(step.estimate) + ' 级。跳过后会用上轮记录估计。'
            : '上轮暂无等级可供估计。'}
        </p>
        <form
          className="stack"
          onSubmit={(event) => {
            event.preventDefault()
            confirm(value)
          }}
        >
          <label>
            转生前等级
            <input
              inputMode="numeric"
              value={value}
              onChange={(event) => {
                setValue(event.target.value)
                setFailure('')
              }}
            />
          </label>
          {failure && (
            <p className="error" role="alert">
              {failure}
            </p>
          )}
          <div className="actions">
            <button type="submit" disabled={pending} className="primary">
              确认等级
            </button>
            <button type="button" disabled={pending} onClick={() => confirm(null)}>
              跳过
            </button>
            <button type="button" disabled={pending} onClick={close}>
              返回修改
            </button>
          </div>
        </form>
      </Modal>
    )
  return (
    <div ref={holder} className="hint stack" role="group" aria-label="保存前核对">
      <strong>
        {caption(cmd.fact)} · {shownTime(cmd.fact, expected.data.settings.timeZone)}
      </strong>
      {step.kind === 'match' ? (
        <>
          <p>同一时刻已有相同等级。对应已有记录会保留原值，只补充缺失信息。</p>
          {'level' in cmd.fact && cmd.fact.level === '1' && (
            <p className="small">同刻相邻的转生与 1 级会自动配对，只开启一轮。</p>
          )}
          {step.peers.map((peer, i) => (
            <div key={peer.id} className="between small">
              <span>
                {caption(peer)} · {sources[peer.source]}
                {peer.note ? ' · ' + peer.note : ''}
              </span>
              <button
                type="button"
                disabled={pending}
                onClick={() => proceed({ ...cmd, matchId: peer.id }, expected)}
              >
                对应第 {i + 1} 条
              </button>
            </div>
          ))}
          <div className="actions">
            <button
              type="button"
              disabled={pending}
              onClick={() => proceed({ ...cmd, matchId: null }, expected)}
            >
              独立记录，保留两条
            </button>
            <button type="button" disabled={pending} onClick={close}>
              返回修改
            </button>
          </div>
        </>
      ) : (
        <>
          {step.warnings.map((w) => (
            <p key={w}>{w}</p>
          ))}
          <div className="actions">
            <button type="button" disabled={pending} onClick={close}>
              返回修改
            </button>
            <button
              type="button"
              disabled={pending}
              className="primary"
              onClick={() => proceed({ ...cmd, allowRisk: true }, expected)}
            >
              仍然保存
            </button>
          </div>
        </>
      )}
    </div>
  )
}
