import { TutorialLauncher } from '../tutorial/TutorialLauncher'
import { SkinSettings } from '../components/SkinSettings'
import { FeedbackPanel } from '../components/FeedbackPanel'
import { saveSettings } from '../storage/history'
import { availableZones, zoneLabels } from '../format/timeZones'
import { useHistorySnapshot } from '../app/useHistorySnapshot'
import { useRef, useState } from 'react'
import { OfflinePanel } from '../pwa/OfflinePanel'
import {
  exportBackup,
  previewRestore,
  restoreBackup,
  recordBackupGeneration,
} from '../storage/backup'
import { wallTime } from '../domain/historyTime'

import { useWorkspace } from '../app/useWorkspace'
import { slots } from '../storage/slots'
import { playerDatabase, useSlot } from '../app/useSlot'
import { resetSlot } from '../storage/resetSlot'

type RestorePreview = Awaited<ReturnType<typeof previewRestore>>
type Mode = 'empty' | 'merge'

export function SettingsPage() {
  const slot = useSlot()
  const { id: currentSlot, switchSlot } = slot
  const {
    values,
    write,
    saving,
    hasUnsavedEdits,
    error: saveError,
  } = useWorkspace()
  const mode: Mode = values['settings.mode'] === 'merge' ? 'merge' : 'empty'
  const { snapshot, error: historyError, retry } = useHistorySnapshot()
  const [chosenZone, setChosenZone] = useState<string>()
  const zone = chosenZone ?? snapshot?.settings.timeZone
  const [file, setFile] = useState<{ name: string; text: string }>()
  const [prepared, setPreview] = useState<{
    mode: Mode
    data: RestorePreview
  }>()
  const preview = prepared?.mode === mode ? prepared.data : undefined
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const backupPicker = useRef<HTMLInputElement>(null)
  const resetDialog = useRef<HTMLDialogElement>(null)

  async function confirmReset() {
    setBusy(true)
    clearPreview()
    try {
      await resetSlot(playerDatabase(slot))
    } catch {
      resetDialog.current?.close()
      setError('重置失败，请检查本机存储后重试。')
      setBusy(false)
    }
  }

  function clearPreview() {
    setPreview(undefined)
    setError('')
    setNotice('')
  }

  async function download() {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const database = playerDatabase(slot)
      const json = await exportBackup(database)
      const url = URL.createObjectURL(
        new Blob([json], { type: 'application/json' }),
      )
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = `无限升级-档位${currentSlot}-历史备份.json`
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      try {
        await recordBackupGeneration(database, Date.now())
        setNotice('备份已生成。')
      } catch {
        setNotice('备份已生成，但本机未能记录生成时间。')
      }
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : '备份导出失败。')
    } finally {
      setBusy(false)
    }
  }

  async function prepare(
    selected: File | { name: string; text: string },
    nextMode: Mode,
  ) {
    clearPreview()
    setBusy(true)
    try {
      const text =
        selected instanceof File ? await selected.text() : selected.text
      setFile({ name: selected.name, text })
      setPreview({
        mode: nextMode,
        data: await previewRestore(text, nextMode, playerDatabase(slot)),
      })
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : '无法读取备份。')
    } finally {
      setBusy(false)
    }
  }

  async function restore() {
    if (!file || !preview || preview.conflicts.length) return
    setBusy(true)
    setError('')
    try {
      await restoreBackup(
        file.text,
        mode,
        playerDatabase(slot),
        preview.revision,
      )
      clearPreview()
      setFile(undefined)
      setNotice('恢复完成。')
    } catch (problem) {
      setPreview(undefined)
      setError(
        problem instanceof Error
          ? problem.message
          : '恢复失败，请重新选择文件。',
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="history-page settings-page">
      <h1>设置</h1>
      <section className="history-panel" aria-labelledby="slot-heading">
        <h2 id="slot-heading">存档管理</h2>
        <label>
          当前档位
          <select
            ref={slot.restorePickerFocus}
            value={currentSlot}
            disabled={busy || hasUnsavedEdits}
            onChange={(event) => {
              const selected = slots.find((id) => id === event.target.value)
              if (!selected) return
              try {
                switchSlot(selected)
              } catch {
                setError('无法切换档位，请检查浏览器的站点存储权限。')
              }
            }}
          >
            {slots.map((id) => (
              <option key={id} value={id}>
                档位 {id}
              </option>
            ))}
          </select>
        </label>
      </section>
      <section className="history-panel" aria-labelledby="case-replay-heading">
        <h2 id="case-replay-heading">使用教程</h2>
        <TutorialLauncher />
      </section>
      <SkinSettings />
      <section className="history-panel">
        <h2 id="time-settings-heading">时间设置</h2>
        {snapshot && (
          <>
            <label>
              默认历史与显示时区
              <select
                value={zone}
                onChange={(e) => setChosenZone(e.target.value)}
              >
                {[
                  ...new Set([
                    snapshot.settings.timeZone,
                    ...Object.keys(zoneLabels),
                    ...availableZones,
                  ]),
                ].map((z) => (
                  <option key={z} value={z}>
                    {zoneLabels[z] ?? z} · {z}
                  </option>
                ))}
              </select>
            </label>
            <button
              disabled={busy || !zone || zone === snapshot.settings.timeZone}
              onClick={async () => {
                setBusy(true)
                clearPreview()
                try {
                  await saveSettings(
                    { timeZone: zone! },
                    snapshot.revision,
                    playerDatabase(slot),
                  )
                  setChosenZone(undefined)
                  setNotice('已保存默认时区。')
                } catch (err) {
                  setError(
                    err instanceof Error ? err.message : '保存时区失败。',
                  )
                } finally {
                  setBusy(false)
                }
              }}
            >
              保存默认时区
            </button>
          </>
        )}
        {historyError && (
          <p role="alert">
            无法读取默认时区。<button onClick={retry}>重试</button>
          </p>
        )}
      </section>
      <section
        className="mist-cool-panel history-panel"
        aria-labelledby="backup-title"
      >
        <h2 id="backup-title">本地备份</h2>
        <p className="mb-2">
          档位 {currentSlot} 上次生成备份 ·{' '}
          {historyError ? (
            '读取失败'
          ) : !snapshot ? (
            '读取中…'
          ) : snapshot.lastBackupGeneratedAt === undefined ? (
            <span>暂无生成记录</span>
          ) : (
            <time
              dateTime={new Date(snapshot.lastBackupGeneratedAt).toISOString()}
            >
              {wallTime(
                snapshot.lastBackupGeneratedAt,
                snapshot.settings.timeZone,
              ).replace('T', ' ')}{' '}
              · {snapshot.settings.timeZone}
            </time>
          )}
        </p>
        <p>数据保存在此浏览器，换设备或清理数据前请备份。</p>
        <button
          disabled={busy || saving || !!saveError}
          onClick={() => void download()}
        >
          导出 JSON 备份
        </button>{' '}
        <button
          className="secondary"
          disabled={busy}
          onClick={() => backupPicker.current?.click()}
        >
          载入存档
        </button>
        <fieldset disabled={busy} className="mt-3">
          <legend className="sr-only">恢复历史</legend>
          <label>
            恢复方式
            <select
              value={mode}
              onChange={(e) => {
                const next = e.target.value === 'merge' ? 'merge' : 'empty'
                write({ 'settings.mode': next })
                clearPreview()
                if (file) void prepare(file, next)
              }}
            >
              <option value="empty">在空白档位中恢复</option>
              <option value="merge">合并到当前档</option>
            </select>
          </label>
          <label hidden>
            选择备份文件
            <input
              type="file"
              ref={backupPicker}
              accept=".json,application/json"
              onChange={(e) => {
                const selected = e.target.files?.[0]
                e.target.value = ''
                if (selected) {
                  setFile(undefined)
                  void prepare(selected, mode)
                }
              }}
            />
          </label>
          {preview && file && (
            <section aria-labelledby="restore-preview">
              <h3 id="restore-preview">恢复预览</h3>
              <p className="break-all">{file.name}</p>
              <p>
                将添加 {preview.observations} 条等级记录、{preview.events}{' '}
                条事件和 {preview.sources} 份导入原文。
                {preview.forecastChecks > 0 &&
                  `另有 ${preview.forecastChecks} 份预测对账。`}
                {preview.planTrials > 0 &&
                  `另有 ${preview.planTrials} 份冻结规划。`}
                {preview.balances > 0 &&
                  `另有 ${preview.balances} 条余额快照（含修订）。`}
                {preview.deletions > 0 &&
                  `之前删掉的 ${preview.deletions} 条记录会继续保留删除状态。`}
                {preview.workspace > 0 &&
                  '备份中的输入、草稿和页面设置也会恢复。'}
              </p>
              {preview.conflicts.length ? (
                <ul className="max-h-56 overflow-y-auto wrap-anywhere text-amber-200">
                  {preview.conflicts.map((message, i) => (
                    <li key={i}>{message}</li>
                  ))}
                </ul>
              ) : (
                <p>
                  确认后，这份备份将载入档位 {currentSlot}。
                  {mode === 'merge' &&
                    '当前档已有的计算器输入和草稿会优先保留。'}
                </p>
              )}
              <div className="mt-3 flex gap-2">
                <button
                  disabled={preview.conflicts.length > 0}
                  onClick={() => void restore()}
                >
                  确认恢复
                </button>
                <button
                  className="secondary"
                  onClick={() => {
                    clearPreview()
                    setFile(undefined)
                  }}
                >
                  取消
                </button>
              </div>
            </section>
          )}
        </fieldset>
      </section>
      <section className="history-panel" aria-labelledby="reset-heading">
        <h2 id="reset-heading">重置数据</h2>
        <button
          className="secondary"
          disabled={busy || saving}
          onClick={() => resetDialog.current?.showModal()}
        >
          重置当前档
        </button>
        <dialog
          ref={resetDialog}
          className="history-panel screenshot-dialog"
          aria-labelledby="confirm-reset-heading"
          aria-describedby="confirm-reset-description"
          onCancel={(event) => {
            if (busy) event.preventDefault()
          }}
        >
          <h2 id="confirm-reset-heading">重置档位 {currentSlot}？</h2>
          <p id="confirm-reset-description">
            此操作会清空该档的记录、导入原文、计算器输入和草稿，并恢复默认设置。重置后只能从备份找回。
          </p>
          <div className="mt-3 flex gap-2">
            <button
              className="secondary"
              disabled={busy}
              onClick={() => resetDialog.current?.close()}
            >
              取消
            </button>
            <button disabled={busy} onClick={() => void confirmReset()}>
              确认重置档位 {currentSlot}
            </button>
          </div>
        </dialog>
      </section>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      <OfflinePanel example={!!slot.example} />
      <section className="history-panel" aria-labelledby="about-title">
        <h2 id="about-title">关于</h2>
        <p>无限升级·成长助手 · 碎金独立开发</p>
      </section>
      <FeedbackPanel />
    </section>
  )
}
