import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useWorkspace } from '../../app/useWorkspace'
import type { WorkspacePatch } from '../../storage/workspace'

const fields = [
  ['attack', 'current.attack', '攻击力'],
  ['bonus', 'current.bonus', '物理／法术加成'],
  ['crit', 'current.crit', '暴击伤害'],
] as const

export function AttributeScreenshot() {
  const { values, write } = useWorkspace()
  const picker = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const pending = useRef<AbortController | null>(null)
  const edited = useRef(new Set<string>())
  const previous = useRef(values)
  useLayoutEffect(() => {
    if (pending.current) {
      for (const [, key] of fields)
        if (previous.current[key] !== values[key]) edited.current.add(key)
    }
    previous.current = values
  }, [values])
  useEffect(() => () => pending.current?.abort(), [])

  async function read(files: File[]) {
    pending.current?.abort()
    const job = new AbortController()
    pending.current = job
    edited.current.clear()
    setNotice('')
    setError('')
    setBusy(true)
    try {
      const { recognizeAttributeScreenshots } =
        await import('../../import/recognizeAttributeScreenshot')
      const result = await recognizeAttributeScreenshots(files, job.signal)
      if (job.signal.aborted) return
      const patch: WorkspacePatch = {}
      let filled = 0
      const missing: string[] = []
      const changed: string[] = []
      for (const [field, key, name] of fields) {
        const value = result.values[field]
        if (edited.current.has(key)) changed.push(name)
        else if (value === undefined) missing.push(name)
        else {
          patch[key] = value
          patch[`ocr.${field}`] = JSON.stringify(result.sources[field])
          filled++
        }
      }
      if (filled) write(patch)
      setNotice(
        [
          filled ? '已填入 ' + filled + ' 项属性。' : '',
          missing.length ? '请补填' + missing.join('、') + '。' : '',
          changed.length ? '已保留手填的' + changed.join('、') + '。' : '',
        ].join(''),
      )
    } catch (problem) {
      if (!job.signal.aborted) {
        setError(
          problem instanceof Error && /识别资源|32 MB/.test(problem.message)
            ? problem.message
            : '无法识别，请选择清晰的转生面板截图或手动填写。',
        )
      }
    } finally {
      if (!job.signal.aborted) {
        pending.current = null
        setBusy(false)
      }
    }
  }
  return (
    <>
      <button
        type="button"
        className="calc-secondary"
        disabled={busy}
        onClick={() => picker.current?.click()}
      >
        识别属性截图
      </button>
      <input
        ref={picker}
        hidden
        aria-label="选择转生属性截图"
        type="file"
        accept="image/png,image/jpeg"
        multiple
        disabled={busy}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? [])
          event.target.value = ''
          if (files.length) void read(files)
        }}
      />
      {(busy || notice) && (
        <p role="status" className="w-full text-sm">
          {busy ? '正在本机识别转生属性…' : notice}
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
