import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { download, problem } from '../../app/files'
import { filterReport } from '../../domain/validation/summary'
import type { ValidationFilter, ValidationReport } from '../../domain/validation/types'
import { clock } from './format'
import { Comparison } from './Comparison'
import { Origins } from './Origins'
import { Fold } from './Parts'
import { reportBlob } from './reportBlob'

type Target = Required<ValidationFilter>['target']
const choices: { value: Target; label: string }[] = [
  { value: 'player', label: '玩家目标' },
  { value: 'all', label: '全部目标' },
  { value: 'milestone', label: '全部里程碑' },
  { value: 1, label: '下一个整百万级' },
  { value: 2, label: '第二个整百万级' },
  { value: 3, label: '第三个整百万级' },
]

export function Report({
  data,
  zone,
  refresh,
}: {
  data: ValidationReport
  zone: string
  refresh: () => void
}) {
  const saved = data.mode === '提前保存'
  const [target, setTarget] = useState<Target>(() =>
    saved && data.origins.some((o) => o.targets.some((t) => t.player)) ? 'player' : 'all',
  )
  const [round, setRound] = useState<number>()
  const current = useMemo(
    () => (target === 'all' && !round ? data : filterReport(data, { target, round })),
    [data, target, round],
  )
  const total = current.origins.reduce((count, o) => count + o.targets.length, 0)
  const key = String(target) + '/' + String(round)
  return (
    <>
      <div className="between small muted">
        <span>
          截至 {clock(data.asOf, zone)} · {zone}
        </span>
        <button type="button" className="quiet small" onClick={refresh}>
          重新核对
        </button>
      </div>
      {!data.origins.length ? (
        <p className="hint">
          {saved
            ? '本档还没有提前保存的预测。请先记录当前等级，也可以切换到历史回放。'
            : '本档还没有可回放的实测。请先添加或导入记录。'}
        </p>
      ) : (
        <>
          <div className="validation-filters">
            <label>
              验证目标
              <select
                value={target}
                onChange={(e) =>
                  setTarget(
                    choices.find((c) => String(c.value) === e.target.value)?.value ?? 'all',
                  )
                }
              >
                {choices
                  .filter((c) => saved || c.value !== 'player')
                  .map((c) => (
                    <option value={c.value} key={c.value}>
                      {c.label}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              实测轮次
              <select
                value={round ?? ''}
                onChange={(e) => setRound(Number(e.target.value) || undefined)}
              >
                <option value="">全部轮次</option>
                {data.summary.byRound.map((r) => (
                  <option key={r.round} value={r.round}>
                    第 {r.round} 轮
                  </option>
                ))}
              </select>
            </label>
          </div>
          {total ? (
            <>
              <strong aria-live="polite">
                {current.origins.length} 个起点 · {total} 个目标
              </strong>
              <Comparison summary={current.summary} />
              <Fold title="逐起点权重变化">
                <Origins
                  key={key}
                  origins={current.origins}
                  zone={zone}
                  saved={saved}
                  all={target === 'all'}
                />
              </Fold>
              <Downloads key={key} current={current} zone={zone} />
            </>
          ) : (
            <p className="hint" role="status">
              {target === 'player'
                ? '所选轮次没有保存过尚未达标的玩家目标。'
                : '当前范围没有匹配的目标。'}
              请切换目标或轮次。
            </p>
          )}
        </>
      )}
    </>
  )
}

function Downloads({ current, zone }: { current: ValidationReport; zone: string }) {
  const pending = useRef<AbortController | null>(null)
  const [notice, setNotice] = useState<{ state: 'working' | 'failed' | 'idle'; text: string }>()
  const busy = notice?.state === 'working'

  useLayoutEffect(() => {
    setNotice(undefined)
    return () => {
      pending.current?.abort()
      pending.current = null
    }
  }, [current, zone])

  function cancel() {
    pending.current?.abort()
    pending.current = null
    setNotice({ state: 'idle', text: '已取消导出。' })
  }

  async function save(type: 'csv' | 'json') {
    if (pending.current) return
    const task = new AbortController()
    pending.current = task
    setNotice({ state: 'working', text: '正在本机生成 ' + type.toUpperCase() + ' 报告…' })
    try {
      const blob = await reportBlob(current, type, task.signal)
      if (task.signal.aborted) return
      const date = clock(current.asOf, zone).slice(0, 10)
      download('预测验证-' + current.mode + '-' + date + '.' + type, blob)
      setNotice({ state: 'idle', text: '已请求下载，请查看浏览器下载记录。' })
    } catch (e) {
      if (!task.signal.aborted)
        setNotice({ state: 'failed', text: '报告未能下载。' + problem(e) })
    } finally {
      if (pending.current === task) pending.current = null
    }
  }
  return (
    <div className="stack">
      <div className="actions">
        <button type="button" disabled={busy} onClick={() => save('csv')}>
          导出 CSV 报告
        </button>
        <button type="button" disabled={busy} onClick={() => save('json')}>
          导出 JSON 报告
        </button>
        {busy && (
          <button type="button" onClick={cancel}>
            取消导出
          </button>
        )}
      </div>
      <p className="muted small">
        仅导出当前筛选范围，省略玩家身份和原文。换机续验请导出本档完整备份。
      </p>
      {notice?.state === 'failed' ? (
        <p className="error" role="alert">
          {notice.text}
        </p>
      ) : (
        notice && (
          <p className="hint" role="status">
            {notice.text}
          </p>
        )
      )}
    </div>
  )
}
