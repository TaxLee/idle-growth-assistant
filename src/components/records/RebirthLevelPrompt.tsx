import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { useHistorySnapshot } from '../../app/useHistorySnapshot'
import { playerDatabase, useSlot } from '../../app/useSlot'
import { segmentCycles } from '../../domain/cycles'
import { parseLevel } from '../../domain/power'
import { rebirthLevelDetails } from '../../domain/rebirthLevel'
import { saveRecord } from '../../storage/history'

export function RebirthLevelPrompt({
  boundaryId,
  onDone,
}: {
  boundaryId: string
  onDone: () => void
}) {
  const slot = useSlot()
  const { snapshot, error: readError, retry } = useHistorySnapshot()
  const details = useMemo(
    () =>
      snapshot &&
      rebirthLevelDetails(
        segmentCycles(snapshot.observations, snapshot.events),
        snapshot.events,
        boundaryId,
      ),
    [snapshot, boundaryId],
  )
  const done = useEffectEvent(onDone)
  const dialog = useRef<HTMLDialogElement>(null)
  const [value, setValue] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (readError || (snapshot && details?.needsPrompt)) {
      if (!dialog.current?.open) dialog.current?.showModal()
    } else if (snapshot) done()
  }, [readError, snapshot, details])
  async function submit(skip: boolean) {
    if (!snapshot || !details || busy) return
    setBusy(true)
    try {
      const confirmedFinalLevel = skip ? null : String(parseLevel(value))
      await saveRecord(
        { ...details.owner, confirmedFinalLevel },
        {
          mode: 'edit',
          position: 'keep',
          expectedRevision: snapshot.revision,
          asOf: Date.now(),
        },
        playerDatabase(slot),
      )
      onDone()
    } catch (problem) {
      setError(
        problem instanceof Error ? problem.message : '保存失败，请重试。',
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <dialog
      ref={dialog}
      className="history-panel screenshot-dialog"
      aria-labelledby="rebirth-level-title"
      onCancel={(event) => {
        event.preventDefault()
        if (!readError) void submit(true)
      }}
    >
      <h2 id="rebirth-level-title">转生前是多少级？</h2>
      {readError ? (
        <p role="alert">
          本地记录读取失败。
          <button type="button" onClick={retry}>
            重新读取
          </button>
        </p>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault()
            void submit(false)
          }}
        >
          <label>
            转生前等级
            <input
              autoFocus
              inputMode="numeric"
              required
              value={value}
              onChange={(event) => setValue(event.target.value)}
            />
          </label>
          <p>
            {details?.level
              ? '跳过后，按上轮最后记录估计为 ' +
                BigInt(details.level).toLocaleString('zh-CN') +
                ' 级。'
              : '上轮暂无等级可供估计。'}
          </p>
          {error && <p role="alert">{error}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            <button disabled={busy} type="submit">
              保存转生前等级
            </button>
            <button
              disabled={busy}
              type="button"
              className="secondary"
              onClick={() => void submit(true)}
            >
              跳过
            </button>
          </div>
        </form>
      )}
    </dialog>
  )
}
