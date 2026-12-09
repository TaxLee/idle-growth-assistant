import { useEffect, useRef, useState } from 'react'
import { parseLevel } from '../../domain/power'
import { parseInstant, wallTime } from '../../domain/historyTime'
import { saveRecord } from '../../storage/history'
import type { recognizeScreenshot } from '../../import/recognizeScreenshot'

type Result = Awaited<ReturnType<typeof recognizeScreenshot>> & {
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
  const [level, setLevel] = useState('')
  const [expRate, setExpRate] = useState('')
  const [instant, setInstant] = useState('')
  const [fileName, setFileName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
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
      setExpRate(next.expRate)
      setLevel(next.level)
      setInstant(wallTime(next.time.timestamp, zone))
      setFileName(file.name)
      setResult({ ...next, timeZone: zone })
    } catch {
      setError(
        '无法识别这张截图。请选用清晰的 PNG 或 JPEG 原图，或在快捷录入中填写等级。',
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
      await saveRecord(
        {
          id: crypto.randomUUID(),
          source: 'screenshot',
          level: value,
          sequence: 0,
          time,
          ...(expRate.trim() && { note: '每分钟经验收益 · ' + expRate.trim() }),
          screenshotText: [
            fileName,
            result.time.source + ' · ' + original,
            '识别原文',
            result.raw.trim() || '（空）',
          ].join('\n'),
        },
        {
          mode: 'create',
          position: 'last',
          expectedRevision: revision,
          asOf: Date.now(),
        },
      )
      setResult(undefined)
      setNotice('截图等级已保存：' + value + ' 级。')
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
      <h2 id="screenshot-title">截图录入</h2>
      <label>
        选择游戏截图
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
      <p>从竖屏战斗界面读取右上角角色等级。截图只在本机处理。</p>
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
            <img src={result.ratePreview} alt="原图经验收益区域" />
            <label>
              每分钟经验收益（选填）
              <input
                value={expRate}
                placeholder="如 62.54CC"
                onChange={(e) => setExpRate(e.target.value)}
              />
            </label>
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
            <p>时间来源 · {result.time.source}</p>
            <details>
              <summary>查看识别原文</summary>
              <pre className="whitespace-pre-wrap">
                {result.raw || '未识别到文字'}
              </pre>
            </details>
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
