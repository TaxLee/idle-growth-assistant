import { useEffect, useId, useState } from 'react'
import type { Journal, Snapshot } from '../../domain/model'
import type { Mode, ValidationReport } from '../../domain/validation/types'
import { Card, Icon } from '../../ui/shared'
import { Report } from './Report'
import { request, start } from './session'

type Props = { snapshot: Snapshot; asOf: number }

export function ValidationPanel({ snapshot, asOf }: Props) {
  const [open, setOpen] = useState(false)
  const id = useId()
  return (
    <Card id="validation" className="validation">
      <button
        type="button"
        className="quiet validation-toggle"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((v) => !v)}
      >
        <Icon name="clipboard-data" />
        预测验证
        <Icon name={open ? 'chevron-up' : 'chevron-down'} />
      </button>
      <div id={id} hidden={!open}>
        {open && (
          <Session
            key={[snapshot.slot, snapshot.generation].join('/')}
            snapshot={snapshot}
            asOf={asOf}
          />
        )}
      </div>
    </Card>
  )
}

function Session({ snapshot, asOf }: Props) {
  const [mode, setMode] = useState<Mode>('saved')
  const [attempt, setAttempt] = useState(0)
  const [failure, setFailure] = useState('')
  const retry = () => {
    setFailure('')
    setAttempt((n) => n + 1)
  }
  return (
    <section aria-label="本档预测验证" className="stack">
      <div className="validation-controls">
        <label>
          验证方式
          <select
            value={mode === 'saved' ? 0 : 1}
            onChange={(e) => {
              setMode(e.target.value === '1' ? 'replay' : 'saved')
              setFailure('')
            }}
          >
            <option value="0">提前保存</option>
            <option value="1">历史回放</option>
          </select>
        </label>
        <p className="muted small">
          {mode === 'saved'
            ? '新增最新实测时，自动保存当时的玩家目标和接下来三个整百万级。后续实测用来核对到达时间。'
            : '用每个起点当时已知的记录，重新预测接下来三个整百万级。回放不补写个人目标和历史预测。'}
        </p>
      </div>
      {failure ? (
        <>
          <p role="alert" className="error">
            无法读取或核对本档预测。{failure}
          </p>
          <div>
            <button type="button" onClick={retry}>
              重试验证
            </button>
          </div>
        </>
      ) : (
        <Task
          key={[snapshot.revision, mode, attempt].join('/')}
          data={snapshot.data}
          asOf={asOf}
          mode={mode}
          failed={setFailure}
          refresh={retry}
        />
      )}
    </section>
  )
}

function Task({
  data,
  asOf,
  mode,
  failed,
  refresh,
}: {
  data: Journal
  asOf: number
  mode: Mode
  failed: (message: string) => void
  refresh: () => void
}) {
  // One issue time per run. Clock ticks and draft-only or backup-only writes
  // must not restart a replay, or invalidate a visible report midway through a download.
  const [input] = useState(() => request(data, asOf, mode))
  const [result, setResult] = useState<ValidationReport>()
  useEffect(
    () =>
      start(input, (reply) => {
        if ('error' in reply) failed(reply.error || '请重试。')
        else setResult(reply.report)
      }),
    [input, failed],
  )
  return result ? (
    <Report data={result} zone={input.history.settings.timeZone} refresh={refresh} />
  ) : (
    <p role="status" className="hint">
      正在本机{mode === 'saved' ? '核对已保存的预测' : '按起点回放历史'}…
    </p>
  )
}
