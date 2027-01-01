import { useRef, useState, useEffect } from 'react'
import { readFields, useApp } from '../../app/context'
import { problem } from '../../app/files'
import { preview } from '../../domain/actions'
import type { Fact, Interval, Snapshot } from '../../domain/model'
import { protect } from '../../offline/client'
import {
  buildFact,
  finalPrompt,
  placement,
  type FormFields,
  type FormKind,
  type Put,
} from './form'
import type { ReviewState } from './Review'

export function sameRevision(before: Snapshot, after: Snapshot) {
  return (
    before.slot === after.slot &&
    before.generation === after.generation &&
    before.revision === after.revision
  )
}

interface SaveInput {
  fields: FormFields
  kind: FormKind
  edit?: Fact
  gap?: Interval
  expected: Snapshot
  key: string
  draft: FormFields
  disabled: boolean
  onSaved: (id: string, observation: boolean) => void
}

function reviewFor(cmd: Put, expected: Snapshot, now: number): ReviewState | undefined {
  const result = preview(expected.data, cmd, now)
  const matches = result.candidates?.[0]
  if (matches) return { cmd, expected, kind: 'match', peers: matches.peers }
  if (result.added || result.updated) {
    const prompt = finalPrompt(expected.data, cmd)
    if (prompt) return { cmd, expected, kind: 'final', ...prompt }
  }
  if (result.warnings.length && !cmd.allowRisk)
    return { cmd, expected, kind: 'risk', warnings: result.warnings }
}

function receipt(fact: Fact, skipped: number, editing: boolean) {
  if (skipped) return editing ? '记录没有变化。' : '已有相同记录，未重复保存。'
  if (editing) return '已保存修改。'
  if ('type' in fact) return '事件已保存。'
  return fact.level === '1' ? '转生已记录，新一轮从 1 级开始。' : '等级已保存。'
}

// A confirmation always refers to the prepared command, including the original
// submit time, the insertion anchors and the persistent draft version.
export function useRecordSave({
  fields,
  kind,
  edit,
  gap,
  expected,
  key,
  draft,
  disabled,
  onSaved,
}: SaveInput) {
  const { save, flush, flash, snapshot } = useApp()
  const [review, setReview] = useState<ReviewState>()
  const [failure, setFailure] = useState('')
  const [pending, setPending] = useState(false)
  const guard = useRef(false)
  const mounted = useRef(false)
  const release = useRef<ReturnType<typeof protect>>(undefined)
  function finish(success: boolean) {
    release.current?.(success)
    release.current = undefined
  }
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      if (!guard.current) finish(true)
    }
  }, [])
  useEffect(() => {
    if (!guard.current && review && !sameRevision(review.expected, snapshot)) finish(false)
  }, [review, snapshot])

  function clear() {
    if (!guard.current) finish(true)
    setReview(undefined)
    setFailure('')
  }
  async function submit(candidate?: Put, prior?: Snapshot) {
    if (disabled || guard.current) return
    guard.current = true
    // Hold one guard across preflight and every confirmation. A refresh can
    // be requested before flush() resolves or between two review prompts.
    release.current ??= protect('记录保存')
    let waiting = false
    let saved = false
    setFailure('')
    setPending(true)
    try {
      const now = Date.now()
      const { data } = expected
      const fact =
        candidate?.fact ??
        buildFact({
          fields,
          kind,
          zone: data.settings.timeZone,
          now,
          id: edit?.id ?? crypto.randomUUID(),
          edit,
        })
      const cmd = candidate ?? placement(data, fact, fields.order, gap)
      const base = prior ?? (await flush())
      if (!mounted.current) return
      if (!sameRevision(expected, base))
        throw Error('本档记录已更新。已保留输入，请核对后再保存。')
      const current = readFields(base.data, key)
      if (
        Object.keys(current).length !== Object.keys(draft).length ||
        Object.entries(draft).some(([k, v]) => current[k] !== v)
      )
        throw Error('草稿已更改，请核对最新内容。')
      const step = reviewFor(cmd, base, now)
      if (step) {
        waiting = true
        setReview(step)
        return
      }
      const result = await save(cmd, base, key)
      saved = true
      if (!mounted.current) return
      clear()
      const primary = result.ids[0] ?? fact.id
      const matchedEvent = data.events.some((event) => event.id === primary)
      flash(receipt(fact, result.skipped, !!edit))
      onSaved(primary, kind === 'observation' && !matchedEvent)
    } catch (cause) {
      if (mounted.current) {
        setReview(undefined)
        setFailure(problem(cause))
      }
    } finally {
      guard.current = false
      if (!waiting) finish(saved)
      if (mounted.current) setPending(false)
    }
  }
  return { submit, pending, review, clear, failure }
}
