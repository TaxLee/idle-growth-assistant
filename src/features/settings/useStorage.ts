import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { useApp } from '../../app/context'
import { download, problem } from '../../app/files'
import { blank, type Journal, type Slot, type Snapshot } from '../../domain/model'
import { stageRestore } from '../../storage/prepare'
import { protect } from '../../offline/client'
import { readSelection, exportJson, verifyRestore } from './jobs'
import type { Selection, Mode } from './restore'
import { diagnostics, sameSnapshot } from './transfer'

type Task =
  | 'slot'
  | 'zone'
  | 'backup'
  | 'legacy'
  | 'prepareReset'
  | 'reset'
  | 'reading'
  | 'restore'
  | 'committing'
  | 'diagnose'
type Notice = { task: Task; text: string; bad?: boolean }

const activity: Record<Task, string> = {
  slot: '正在切换档位…',
  zone: '正在保存默认时区…',
  legacy: '正在生成旧版兼容文件…',
  backup: '正在生成并回读备份…',
  prepareReset: '正在核对当前档…',
  reset: '正在重置本档…',
  reading: '正在读取并校验文件…',
  restore: '正在校验恢复后的完整存档…',
  committing: '正在恢复本档…',
  diagnose: '正在导出原始数据…',
}

function fileName(slot: Slot, kind: string) {
  const date = new Date().toISOString().replaceAll(':', '-')
  return '成长助手-档位' + slot + '-' + kind + '-' + date + '.json'
}

export function useStorage() {
  const { snapshot, slot, busy, run, flush, save, flash, switchSlot, markBackup } = useApp()
  const navigate = useNavigate()
  const [selection, setSelection] = useState<Selection>()
  const [resetTarget, setResetTarget] = useState<Snapshot>()
  const [notice, setNotice] = useState<Notice>()
  const [pending, setPending] = useState<Task>()
  const lock = useRef<{ controller: AbortController; cancellable: boolean } | undefined>(
    undefined,
  )

  // Reads are disposable. A download or write accepted before leaving the
  // page must retain update protection until it is committed or rejected.
  useEffect(
    () => () => {
      const active = lock.current
      if (active?.cancellable) {
        lock.current = undefined
        active.controller.abort()
      }
    },
    [],
  )
  useEffect(() => {
    if (selection || resetTarget) return protect(selection ? '备份预览' : '重置确认')
  }, [selection, resetTarget])

  async function perform(task: Task, job: (signal: AbortSignal) => Promise<string | void>) {
    if (busy || lock.current) return
    const request = new AbortController()
    const token = { controller: request, cancellable: task === 'reading' || task === 'restore' }
    lock.current = token
    const release = protect(activity[task])
    if (token.cancellable)
      request.signal.addEventListener('abort', () => release(), { once: true })
    let success = false
    setPending(task)
    setNotice({ task, text: activity[task] })
    try {
      const text = await job(request.signal)
      success = true
      if (lock.current === token) setNotice(text ? { task, text } : undefined)
    } catch (error) {
      if (lock.current === token) {
        const prefix =
          task === 'reset' ? '重置已取消。' : task === 'restore' ? '恢复已取消。' : ''
        setNotice({ task, text: prefix + problem(error), bad: true })
      }
    } finally {
      if (!request.signal.aborted) release(success)
      if (lock.current === token) {
        lock.current = undefined
        setPending(undefined)
      }
    }
  }

  function cancelCheck() {
    const active = lock.current
    if (!active?.cancellable) return
    lock.current = undefined
    active.controller.abort()
    setPending(undefined)
    setNotice(undefined)
  }

  function selectFile(file: File, mode: Mode) {
    return perform('reading', async (signal) => {
      setSelection(undefined)
      const expected = await flush()
      signal.throwIfAborted()
      const selected = await readSelection(file, expected, mode, signal)
      if (!signal.aborted) setSelection(selected)
    })
  }

  async function recheck(expected: Snapshot) {
    if (!sameSnapshot(expected, await flush(expected)))
      throw Error('本档或草稿已更新，请重新核对。')
  }

  function confirmRestore(merged: Journal, added: number, changed: boolean) {
    if (!selection) return
    const { expected } = selection
    return perform('restore', async (signal) => {
      setSelection(undefined)
      await recheck(expected)
      signal.throwIfAborted()
      if (changed) {
        // The two inputs may be valid independently but lose a source or a
        // frozen reference when joined. Never commit an unreadable result.
        await stageRestore(merged, signal)
        await verifyRestore(merged, signal)
        signal.throwIfAborted()
        await recheck(expected)
        if (signal.aborted || lock.current?.controller.signal !== signal) return
        lock.current.cancellable = false
        setPending('committing')
        setNotice({ task: 'restore', text: activity.committing })
        await run(expected, (draft) => Object.assign(draft, merged), { restore: true })
      }
      flash('恢复完成。新增 ' + added + ' 条记录与事件。')
    })
  }

  function backup(legacy = false) {
    return perform(legacy ? 'legacy' : 'backup', async () => {
      setResetTarget(undefined)
      const expected = await flush()
      const content = await exportJson(expected.data, legacy)
      await recheck(expected)
      download(fileName(slot, legacy ? '旧版兼容' : '完整备份'), content, 'application/json')
      if (legacy) return '已生成旧版兼容文件。最新草稿与新版预测、规划请另存完整备份。'
      try {
        await markBackup(expected)
      } catch (error) {
        throw Error('已开始下载，未能登记备份时间。' + problem(error), { cause: error })
      }
      return '备份已生成。内容已通过恢复校验，请确认文件已下载并妥善保管。'
    })
  }

  function diagnose() {
    return perform('diagnose', async () => {
      // Keep the last readable snapshot available even when a draft flush previously failed.
      const raw = diagnostics(snapshot.data)
      download(fileName(slot, '原始数据-未校验'), raw, 'application/json')
      return '已导出本页能读取的原始数据，未经校验，仅供排查。'
    })
  }

  function prepareReset() {
    return perform('prepareReset', async () => {
      setSelection(undefined)
      const expected = await flush()
      try {
        await verifyRestore(expected.data)
      } catch (error) {
        throw Error(
          '无法生成可恢复的备份，已停止重置。请在「旧版兼容与诊断」另存原始数据。' +
            problem(error),
          { cause: error },
        )
      }
      await recheck(expected)
      setResetTarget(expected)
    })
  }

  function reset() {
    if (!resetTarget) return
    return perform('reset', async () => {
      try {
        await recheck(resetTarget)
        await run(resetTarget, (draft) => Object.assign(draft, blank()), { reset: true })
      } finally {
        setResetTarget(undefined)
      }
      flash('已重置档位 ' + slot + '。')
      void navigate('/overview')
    })
  }

  function changeSlot(target: Slot) {
    return perform('slot', async () => {
      await switchSlot(target)
    })
  }

  function saveZone(timeZone: string, expected: Snapshot) {
    return perform('zone', async () => {
      await save({ type: 'zone', timeZone }, expected)
      return '已保存默认时区。'
    })
  }

  return {
    disabled: busy || !!pending,
    pending,
    notice,
    selection,
    resetTarget,
    snapshot,
    cancelCheck,
    selectFile,
    confirmRestore,
    cancelPreview: () => setSelection(undefined),
    backup,
    diagnose,
    prepareReset,
    reset,
    cancelReset: () => setResetTarget(undefined),
    changeSlot,
    saveZone,
  }
}

export type StorageControls = ReturnType<typeof useStorage>
