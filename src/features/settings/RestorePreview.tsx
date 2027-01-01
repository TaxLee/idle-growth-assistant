import { useEffect, useMemo, useRef, useState } from 'react'
import { problem } from '../../app/files'
import { inspectSelection, largeJournal } from './jobs'
import type { Journal, Snapshot } from '../../domain/model'
import { playerIds } from '../../domain/validate'
import { planFor, receiptCount, workspaceCount, type Selection, type Mode } from './restore'
import { sameSnapshot } from './transfer'

type Props = {
  selected: Selection
  mode: Mode
  snapshot: Snapshot
  disabled: boolean
  onCancel: () => void
  onConfirm: (data: Journal, added: number, changed: boolean) => void
}

function usePlan(selected: Selection, mode: Mode) {
  type Plan = ReturnType<typeof planFor>
  const [result, setResult] = useState<{ selected: Selection; mode: Mode; plan: Plan }>()
  const initial = useMemo(() => {
    if (selected.prepared?.mode === mode) return selected.prepared.plan
    if (largeJournal(selected.incoming) || largeJournal(selected.expected.data)) return
    return planFor(selected, mode)
  }, [selected, mode])
  const plan =
    initial ?? (result?.selected === selected && result.mode === mode ? result.plan : undefined)
  useEffect(() => {
    if (plan) return
    const controller = new AbortController()
    const finish = (next: Plan) => {
      if (!controller.signal.aborted) setResult({ selected, mode, plan: next })
    }
    void inspectSelection(selected, mode, controller.signal).then(finish, (error: unknown) =>
      finish({ error: problem(error) }),
    )
    return () => controller.abort()
  }, [plan, selected, mode])
  return plan
}

export function RestorePreview({
  selected,
  mode,
  snapshot,
  disabled,
  onConfirm,
  onCancel,
}: Props) {
  const title = useRef<HTMLHeadingElement>(null)
  const plan = usePlan(selected, mode)
  const { name, incoming, expected } = selected
  const fileIds = useMemo(() => playerIds(incoming), [incoming])
  useEffect(() => {
    title.current?.focus()
  }, [selected, plan])
  if (!plan)
    return (
      <div className="actions">
        <p role="status">正在核对记录、草稿和预测凭据…</p>
        <button type="button" disabled={disabled} onClick={onCancel}>
          取消
        </button>
      </div>
    )
  const stale = !sameSnapshot(snapshot, expected)
  const ready = !('error' in plan) && !stale
  const same = ready && !plan.changed
  const destinationZone = ready ? plan.data.settings.timeZone : undefined
  return (
    <section className="settings-preview stack subtle wrap" aria-labelledby="preview-heading">
      <div>
        <h3 id="preview-heading" ref={title} tabIndex={-1}>
          恢复预览
        </h3>
        <p className="small muted">
          {name} → 档位 {expected.slot}
        </p>
      </div>
      <div className="small">
        <p>{fileIds.length ? '玩家 ID ' + fileIds.join('、') : '备份中未记录玩家 ID'}</p>
        <p>
          {incoming.observations.length} 条等级记录，{incoming.events.length} 条事件，
          {incoming.sources.length} 份来源原文
        </p>
        <p>
          {workspaceCount(incoming)} 项输入、草稿和页面设置，{receiptCount(incoming)}{' '}
          项预测和规划
        </p>
        <p>
          {incoming.balances.length} 条余额记录，{incoming.deletions.length} 个删除标记
        </p>
        {destinationZone && destinationZone !== expected.data.settings.timeZone && (
          <p>
            时区从 {expected.data.settings.timeZone} 到 {destinationZone}
          </p>
        )}
      </div>
      {stale ? (
        <p className="error" role="alert">
          本档或草稿已更新，请重新选择文件核对。
        </p>
      ) : 'error' in plan ? (
        <p className="error" role="alert">
          {plan.error}
        </p>
      ) : (
        <>
          {plan.changed && (
            <strong>
              记录与事件新增 {plan.added} 条，跳过 {plan.skipped} 条
            </strong>
          )}
          {plan.warnings.map((text) => (
            <p key={text} className="hint">
              {text}
            </p>
          ))}
          {same && (
            <p className="muted">
              {plan.warnings.length ? '合并后本档没有变化。' : '内容与本档一致，无需改动。'}
            </p>
          )}
        </>
      )}
      {ready && plan.changed && (
        <p className="small muted">请先保存并关闭同档的其他页面，以免丢失未写入的草稿。</p>
      )}
      <div className="actions">
        {ready && plan.changed && (
          <button
            type="button"
            className="primary"
            disabled={disabled}
            onClick={() => onConfirm(plan.data, plan.added, plan.changed)}
          >
            确认恢复
          </button>
        )}
        <button type="button" disabled={disabled} onClick={onCancel}>
          {same ? '关闭' : '取消'}
        </button>
      </div>
    </section>
  )
}
