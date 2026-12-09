import { memo } from 'react'
import type { segmentCycles } from '../../domain/cycles'
import type { EditorRequest, Snapshot } from './recordForm'

export const HistorySummary = memo(function HistorySummary({
  history,
  grouping,
  asOf,
  onOpen,
}: {
  history: Snapshot
  asOf: number
  grouping: ReturnType<typeof segmentCycles>
  onOpen: (r: EditorRequest) => void
}) {
  if (!grouping.observations.length)
    return <p>尚无等级记录。记下现在的等级，或导入以前的记录。</p>
  const { cycles, suggestions } = grouping
  const observed = grouping.observations.filter((o) => o.time.timestamp <= asOf)
  const last = observed.at(-1)
  const futureCount = grouping.observations.length - observed.length
  const clock = new Intl.DateTimeFormat('zh-CN', {
    timeZone: history.settings.timeZone,
    dateStyle: 'medium',
    timeStyle: 'short',
  })
  const byId = new Map(grouping.observations.map((obs) => [obs.id, obs]))
  return (
    <>
      {last ? (
        <>
          <p className="text-xl text-slate-100">
            上次记录{' '}
            <strong className="text-sky-200">
              {BigInt(last.level).toLocaleString('zh-CN')}
            </strong>{' '}
            级
          </p>
          <p className="mt-1 text-sm">
            {clock.format(last.time.timestamp)} · {history.settings.timeZone}
          </p>
        </>
      ) : (
        <p>目前只有未来日期的记录，请核对时间。</p>
      )}
      {futureCount > 0 && (
        <p className="text-amber-200">
          有 {futureCount} 条观测时间晚于现在，请在历史列表中核对。
        </p>
      )}
      <p className="mt-3">
        {grouping.observations.length} 条等级记录 · 共 {cycles.length} 轮
      </p>
      {suggestions.length > 0 && (
        <details id="boundaries" className="mt-2">
          <summary>有 {suggestions.length} 次等级下降需要核对</summary>
          <ul className="max-h-72 divide-y divide-slate-800 overflow-auto">
            {suggestions.toReversed().map((suggestion) => {
              const before = byId.get(suggestion.beforeId)!
              const after = byId.get(suggestion.afterId)!
              return (
                <li key={after.id} className="py-2 text-sm">
                  <span className="font-medium text-slate-100">等级下降</span>
                  <span className="ml-2">
                    {clock.format(after.time.timestamp)}
                  </span>
                  <p>
                    {BigInt(before.level).toLocaleString('zh-CN')} →{' '}
                    {BigInt(after.level).toLocaleString('zh-CN')} 级
                  </p>
                  <button
                    type="button"
                    className="secondary mt-2"
                    onClick={() =>
                      onOpen({
                        kind: 'rebirth',
                        reset: after,
                        revision: history.revision,
                      })
                    }
                  >
                    核对并标记转生
                  </button>
                </li>
              )
            })}
          </ul>
        </details>
      )}
    </>
  )
})
