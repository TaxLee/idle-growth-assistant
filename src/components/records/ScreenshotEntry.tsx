import { RebirthLevelPrompt } from './RebirthLevelPrompt'
import { screenshotText } from '../../import/screenshot'
import { useEffect, useRef, useState } from 'react'
import { parseLevel } from '../../domain/power'
import { parseInstant, wallTime } from '../../domain/historyTime'
import { saveScreenshotObservation } from '../../storage/history'
import { playerDatabase, useSlot } from '../../app/useSlot'
import type { recognizeScreenshot } from '../../import/recognizeScreenshot'

type Result = Awaited<ReturnType<typeof recognizeScreenshot>> & {
  fileHash: string
  timeZone: string
}

export function ScreenshotEntry({
  zone,
  revision,
}: {
  zone: string
  revision: number
}) {
  const [result, setResult] = useState<Result>()
  const slot = useSlot()
  const [level, setLevel] = useState('')
  const [instant, setInstant] = useState('')
  const [fileName, setFileName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [boundaryId, setBoundaryId] = useState<string>()
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (result) dialog.current?.showModal()
  }, [result])

  async function read(file: File) {
    const uploaded = Date.now()
    setError('')
    setNotice('')
    setBusy(true)
    try {
      const { recognizeScreenshot } =
        await import('../../import/recognizeScreenshot')
      const next = await recognizeScreenshot(file, uploaded, zone)
      const digest = await crypto.subtle.digest(
        'SHA-256',
        await file.arrayBuffer(),
      )
      const fileHash = Array.from(new Uint8Array(digest), (n) =>
        n.toString(16).padStart(2, '0'),
      ).join('')
      setLevel(next.level)
      setInstant(wallTime(next.time.timestamp, zone))
      setFileName(file.name)
      setResult({ ...next, timeZone: zone, fileHash })
    } catch (problem) {
      setError(
        problem instanceof Error && /识别资源|32 MB/.test(problem.message)
          ? problem.message
          : '无法识别这张截图。请选用清晰的 PNG 或 JPEG 原图，或在快捷录入中填写等级。',
      )
    } finally {
      setBusy(false)
    }
  }

  async function confirm() {
    if (!result || busy) return
    setBusy(true)
    setError('')
    try {
      const value = parseLevel(level).toString()
      const original = wallTime(result.time.timestamp, result.timeZone)
      const time =
        instant === original
          ? {
              timestamp: result.time.timestamp,
              timeZone: result.timeZone,
              precision: 'second' as const,
            }
          : parseInstant(instant, result.timeZone)
      const identityTime =
        result.time.source === '上传时间' && instant === original
          ? 'upload'
          : time.timestamp
      const saved = await saveScreenshotObservation(
        {
          id: `screenshot:${result.fileHash}:${identityTime}:${value}`,
          source: 'screenshot',
          level: value,
          sequence: 0,
          time,
          screenshotText: screenshotText(
            fileName,
            result.time.source,
            original,
            result.raw,
          ),
        },
        {
          expectedRevision: revision,
          asOf: Date.now(),
        },
        playerDatabase(slot),
      )
      setResult(undefined)
      if (saved.created && value === '1') setBoundaryId(saved.row.id)
      setNotice(
        saved.created
          ? '截图等级已保存：' + value + ' 级。'
          : '这张截图的等级已经保存。',
      )
    } catch (problem) {
      setError(
        problem instanceof Error ? problem.message : '保存失败，请重试。',
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="history-panel" aria-labelledby="screenshot-title">
      {boundaryId && (
        <RebirthLevelPrompt
          boundaryId={boundaryId}
          onDone={() => setBoundaryId(undefined)}
        />
      )}
      <h2 id="screenshot-title">截图录入</h2>
      <label>
        选择游戏截图（竖屏战斗界面）
        <input
          type="file"
          accept="image/png,image/jpeg"
          disabled={busy || !!result}
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file) void read(file)
          }}
        />
      </label>
      {((busy && !result) || notice) && (
        <p role="status">{busy && !result ? '正在识别截图…' : notice}</p>
      )}
      {error && !result && <p role="alert">{error}</p>}
      {result && (
        <dialog
          ref={dialog}
          aria-labelledby="screenshot-confirm"
          className="history-panel screenshot-dialog"
          onCancel={(e) => {
            if (busy) e.preventDefault()
          }}
          onClose={() => {
            setResult(undefined)
            setError('')
          }}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void confirm()
            }}
          >
            <h2 id="screenshot-confirm">确认截图记录</h2>
            <img src={result.preview} alt="原图右上角角色信息" />
            {!result.level && <p>未读出唯一的角色等级，请对照截图填写。</p>}
            <label>
              角色等级
              <input
                required
                inputMode="numeric"
                value={level}
                onChange={(e) => setLevel(e.target.value)}
              />
            </label>
            {level.trim() === '1' && <p>等级 1 会开始新的转生周期。</p>}
            <label>
              记录时间（{result.timeZone}）
              <input
                required
                type="datetime-local"
                step="1"
                value={instant}
                onChange={(e) => setInstant(e.target.value)}
              />
            </label>
            {error && <p role="alert">{error}</p>}
            <div className="flex gap-3">
              <button
                type="button"
                disabled={busy}
                onClick={() => dialog.current?.close()}
              >
                取消
              </button>
              <button disabled={busy} type="submit">
                确认录入
              </button>
            </div>
          </form>
        </dialog>
      )}
    </section>
  )
}
