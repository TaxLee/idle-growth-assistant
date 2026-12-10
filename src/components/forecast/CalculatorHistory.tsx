import { RebirthLevelPrompt } from '../records/RebirthLevelPrompt'
import { useWorkspace } from '../../app/useWorkspace'
import { parseObservationOcrDraft } from '../../storage/observationOcrDraft'
import { Link, useSearchParams } from 'react-router'
import { useMemo, useState } from 'react'
import { useHistorySnapshot } from '../../app/useHistorySnapshot'
import { playerDatabase, useSlot } from '../../app/useSlot'
import { readAttributeOcrEvidence } from '../../storage/attributeOcrDraft'
import type { WorkspaceData } from '../../storage/workspace'
import type { WorkbookScenario } from '../../domain/workbookScenario'
import { segmentCycles } from '../../domain/cycles'
import {
  measurementMismatch,
  workbookInstant,
} from '../../domain/calculatorMeasurement'
import {
  CalculatorDeclineError,
  measurementKey,
  commitCalculatorObservation,
} from '../../storage/calculator'

export function CalculatorHistory({
  input,
  values,
  readingScreenshot,
}: {
  input: WorkbookScenario
  values: WorkspaceData
  readingScreenshot: boolean
}) {
  const { snapshot, error, retry } = useHistorySnapshot()
  const slot = useSlot()
  const [query, setQuery] = useSearchParams()
  const requestedId = query.get('review')
  const [busy, setBusy] = useState(false)
  const [boundaryId, setBoundaryId] = useState<string>()
  const { write } = useWorkspace()
  const [feedback, setFeedback] = useState<{
    key: string
    text: string
    error?: boolean
  }>()
  const [decline, setDecline] = useState<CalculatorDeclineError>()
  const attributeOcr = readAttributeOcrEvidence(values)
  const measurement = /^0*1$/.test(input.level.trim())
    ? { ...input, rebirthAt: input.observedAt }
    : input
  const key = measurementKey(measurement, attributeOcr)
  const confirming =
    decline?.measurement === key && decline.revision === snapshot?.revision

  const correction = useMemo(() => {
    if (!requestedId || !snapshot) return
    const row = snapshot.observations.find((o) => o.id === requestedId)
    if (!row?.calculator || row.level !== input.level) return
    try {
      if (row.time.timestamp !== workbookInstant(input.observedAt).timestamp)
        return
    } catch {
      return
    }
    const round = segmentCycles(
      snapshot.observations,
      snapshot.events,
    ).cycles.find((c) => c.observations.some((o) => o.id === requestedId))
    const reason = measurementMismatch(row, round?.startTime)
    if (reason) return { row, reason }
  }, [snapshot, requestedId, input.level, input.observedAt])
  const changedTarget =
    !!requestedId &&
    !!snapshot &&
    (!correction || query.get('revision') !== String(snapshot.revision))
  const disabled =
    busy ||
    readingScreenshot ||
    !slot.database ||
    !snapshot ||
    error ||
    changedTarget ||
    !input.level.trim() ||
    !input.observedAt

  async function save(confirmed = false) {
    if (disabled || !snapshot || (confirmed && !confirming)) return
    setBusy(true)
    setFeedback(undefined)
    try {
      const receipt = await commitCalculatorObservation(
        measurement,
        Date.now(),
        playerDatabase(slot),
        {
          revision: snapshot.revision,
          recordId: requestedId ?? undefined,
          attributeOcr,
          screenshot: parseObservationOcrDraft(values['ocr.observation']),
          declineMeasurement: confirmed ? decline!.measurement : undefined,
        },
      )
      if (input.rebirthAt !== measurement.rebirthAt)
        write({ rebirthAt: measurement.rebirthAt })
      setBoundaryId(receipt.boundaryId)
      setFeedback({
        key,
        text: receipt.changed ? '本次实测已保存。' : '这次实测已经保存。',
      })
      setDecline(undefined)
      if (requestedId) setQuery({}, { replace: true })
    } catch (err) {
      if (err instanceof CalculatorDeclineError) setDecline(err)
      else
        setFeedback({
          key,
          text: err instanceof Error ? err.message : '保存失败，请重试。',
          error: true,
        })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-3">
      {boundaryId && (
        <RebirthLevelPrompt
          boundaryId={boundaryId}
          onDone={() => setBoundaryId(undefined)}
        />
      )}
      {changedTarget && (
        <p role="alert">
          原实测或核对输入已改变，请从记录页重新选择。{' '}
          <Link to="/records#history-list">查看历史列表</Link>
        </p>
      )}
      {correction && !changedTarget && (
        <p>
          将修订原实测 · {correction.reason}。原快照为{' '}
          {correction.row.calculator!.level} 级，
          {correction.row.calculator!.observedAt}。
        </p>
      )}
      {error && (
        <p role="alert">
          历史读取失败。
          <button type="button" onClick={retry}>
            重新读取
          </button>
        </p>
      )}
      {confirming && <p role="alert">{decline.message}</p>}
      <button
        type="button"
        className="min-h-11 rounded-lg bg-sky-300 px-4 py-2 font-semibold text-slate-950 disabled:opacity-50"
        disabled={disabled}
        onClick={() => void save(confirming)}
      >
        {confirming ? '确认等级下降并保存' : '保存本次记录'}
      </button>
      {confirming && (
        <button
          className="calc-secondary ml-2"
          type="button"
          disabled={busy}
          onClick={() => setDecline(undefined)}
        >
          返回修改
        </button>
      )}
      {feedback?.key === key && (
        <p role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>
      )}
    </div>
  )
}
