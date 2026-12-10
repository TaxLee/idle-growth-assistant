import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useWorkspace } from '../../app/useWorkspace'
import { workbookZone } from '../../domain/calculatorMeasurement'
import { wallTime } from '../../domain/historyTime'
import { screenshotText, screenshotWorkbookRate } from '../../import/screenshot'
import type { WorkspacePatch } from '../../storage/workspace'

const fields = [
  'level',
  'experiencePerMinute',
  'experienceUnit',
  'observedAt',
] as const

export function ObservationScreenshot({
  onBusy,
}: {
  onBusy: (busy: boolean) => void
}) {
  const { values, ready, write } = useWorkspace()
  const fileInput = useRef<HTMLInputElement>(null)
  const pending = useRef<AbortController | null>(null)
  const previous = useRef(values)
  const edited = useRef(new Set<(typeof fields)[number]>())
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  useLayoutEffect(() => {
    if (pending.current) {
      for (const key of fields) {
        if (previous.current[key] !== values[key]) edited.current.add(key)
      }
    }
    previous.current = values
  }, [values])
  useEffect(
    () => () => {
      pending.current?.abort()
      onBusy(false)
    },
    [onBusy],
  )

  async function read(file: File) {
    const uploaded = Date.now()
    pending.current?.abort()
    const job = new AbortController()
    pending.current = job
    edited.current.clear()
    setBusy(true)
    onBusy(true)
    setNotice('')
    setError('')
    try {
      const { recognizeScreenshot } =
        await import('../../import/recognizeScreenshot')
      const result = await recognizeScreenshot(
        file,
        uploaded,
        workbookZone,
        job.signal,
      )
      if (job.signal.aborted) return
      if (!result.level && !result.expRate) {
        setError('未读到等级或经验，请选择竖屏战斗截图。')
        return
      }

      const patch: WorkspacePatch = {}
      const missing: string[] = []
      if (!edited.current.has('level')) {
        patch.level = result.level || null
        if (!result.level) missing.push('观测等级')
      }
      // The amount and its unit are one measurement. A manual edit preserves both.
      if (
        !edited.current.has('experiencePerMinute') &&
        !edited.current.has('experienceUnit')
      ) {
        const rate = screenshotWorkbookRate(result.expRate)
        patch.experiencePerMinute = rate?.amount ?? null
        if (rate) patch.experienceUnit = rate.unit
        else missing.push('每分钟经验收益')
      }
      if (!edited.current.has('observedAt')) {
        const at = wallTime(result.time.timestamp, workbookZone)
        patch.observedAt = at
        patch['ocr.observation'] = JSON.stringify([
          at,
          screenshotText(file.name, result.time.source, at, result.raw),
        ])
      } else {
        patch['ocr.observation'] = null
      }
      write(patch)
      setNotice(
        missing.length ? '请补填' + missing.join('、') + '。' : '识别完成。',
      )
    } catch (problem) {
      if (!job.signal.aborted) {
        setError(
          problem instanceof Error && /识别资源|32 MB/.test(problem.message)
            ? problem.message
            : '无法识别，请选择清晰的战斗截图或手动填写。',
        )
      }
    } finally {
      if (!job.signal.aborted) {
        pending.current = null
        setBusy(false)
        onBusy(false)
      }
    }
  }

  return (
    <>
      <button
        type="button"
        className="calc-secondary"
        disabled={!ready || busy}
        onClick={() => fileInput.current?.click()}
      >
        识别战斗截图
      </button>
      <input
        ref={fileInput}
        type="file"
        hidden
        accept="image/png,image/jpeg"
        aria-label="选择战斗截图"
        disabled={!ready || busy}
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) void read(file)
        }}
      />
      {(busy || notice) && (
        <p role="status" className="w-full text-sm">
          {busy ? '正在识别截图…' : notice}
        </p>
      )}
      {error && (
        <p role="alert" className="w-full text-sm">
          {error}
        </p>
      )}
    </>
  )
}
