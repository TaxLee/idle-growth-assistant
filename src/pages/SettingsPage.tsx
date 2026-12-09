import { SkinSettings } from '../components/SkinSettings'
import { saveSettings } from '../storage/history'
import { availableZones, zoneLabels } from '../format/timeZones'
import { useHistorySnapshot } from '../app/useHistorySnapshot'
import { useState } from 'react'
import { OfflinePanel } from '../pwa/OfflinePanel'
import { exportBackup, previewRestore, restoreBackup } from '../storage/backup'

import { useWorkspace } from '../app/useWorkspace'

type RestorePreview = Awaited<ReturnType<typeof previewRestore>>
type Mode = 'empty' | 'merge'

export function SettingsPage() {
  const { values, write, saving, error: saveError } = useWorkspace()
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

  function reset() {
    setPreview(undefined)
    setError('')
    setNotice('')
  }

  async function download() {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const json = await exportBackup()
      const url = URL.createObjectURL(
        new Blob([json], { type: 'application/json' }),
      )
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = '无限升级-历史备份.json'
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      setNotice('备份已生成。')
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
    reset()
    setBusy(true)
    try {
      const text =
        selected instanceof File ? await selected.text() : selected.text
      setFile({ name: selected.name, text })
      setPreview({ mode: nextMode, data: await previewRestore(text, nextMode) })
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
      await restoreBackup(file.text, mode)
      reset()
      setFile(undefined)
      setNotice('恢复完成，可前往记录页查看本地历史。')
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
      <SkinSettings />
      <section className="history-panel">
        <h2>时间设置</h2>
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
            <p>
              历史列表和新录入使用此时区。单条记录和导入文件可另选来源时区，原始时刻及仅知日期的记录保留。收益计算器固定使用北京时间。
            </p>
            <button
              disabled={busy || !zone || zone === snapshot.settings.timeZone}
              onClick={async () => {
                setBusy(true)
                reset()
                try {
                  await saveSettings({ timeZone: zone! }, snapshot.revision)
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
        <p className="mb-3">
          备份含等级记录、事件、导入原文、预测输入、录入草稿和页面设置。清理浏览器站点数据前，请保存一份
          JSON。
        </p>
        <button
          disabled={busy || saving || !!saveError}
          onClick={() => void download()}
        >
          导出 JSON 备份
        </button>
      </section>
      <fieldset disabled={busy} className="history-panel">
        <h2>恢复历史</h2>
        <label>
          恢复方式
          <select
            value={mode}
            onChange={(e) => {
              const next = e.target.value === 'merge' ? 'merge' : 'empty'
              write({ 'settings.mode': next })
              reset()
              if (file) void prepare(file, next)
            }}
          >
            <option value="empty">在空白设备上恢复</option>
            <option value="merge">合并到现有历史</option>
          </select>
        </label>
        <label>
          选择备份文件
          <input
            type="file"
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
                确认后，这份备份会保存在本机。
                {mode === 'merge' && '本机已有的计算器输入和草稿会优先保留。'}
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
                  reset()
                  setFile(undefined)
                }}
              >
                取消
              </button>
            </div>
          </section>
        )}
      </fieldset>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      <OfflinePanel />
    </section>
  )
}
