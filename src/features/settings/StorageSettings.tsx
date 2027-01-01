import { type ReactNode, useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router'
import { Card, Icon, Modal } from '../../ui/shared'
import { formatLocal, ZONE } from '../../domain/time'
import type { Slot, Snapshot } from '../../domain/model'
import { RestorePreview } from './RestorePreview'
import { receiptCount, workspaceCount, type Mode } from './restore'
import { useStorage, type StorageControls } from './useStorage'

const zones = [
  ...new Set([
    ZONE,
    'UTC',
    'Asia/Hong_Kong',
    'Asia/Taipei',
    'Asia/Tokyo',
    'America/New_York',
    'America/Los_Angeles',
    'Europe/London',
    'Australia/Sydney',
    ...(Intl.supportedValuesOf?.('timeZone') ?? []),
  ]),
]
const slots = ['1', '2', '3'] as const
// The app remounts the slot subtree on switch. Hand the keyboard focus to
// the new picker once, without persisting a UI request in the journal.
let focusSlot: Slot | undefined

function ZoneForm({ controls }: { controls: StorageControls }) {
  const { snapshot, disabled, saveZone } = controls
  const [draft, setDraft] = useState<{ zone: string; expected: Snapshot }>()
  const saved = snapshot.data.settings.timeZone
  const zone = draft?.zone ?? saved
  return (
    <form
      className="settings-zone"
      onSubmit={(e) => {
        e.preventDefault()
        if (draft && !disabled) void saveZone(zone, draft.expected)
      }}
    >
      <label>
        默认历史与显示时区
        <select
          value={zone}
          disabled={disabled}
          onChange={(e) => setDraft({ zone: e.currentTarget.value, expected: snapshot })}
        >
          {!zones.includes(saved) && <option>{saved}</option>}
          {zones.map((value) => (
            <option key={value} value={value}>
              {value === ZONE ? '北京时间 · ' + value : value}
            </option>
          ))}
        </select>
      </label>
      <button type="submit" disabled={disabled || zone === saved}>
        保存默认时区
      </button>
    </form>
  )
}

function Feedback({ message }: { message: StorageControls['notice'] }) {
  if (!message) return null
  return (
    <p
      className={message.bad ? 'error wrap' : 'hint wrap'}
      role={message.bad ? 'alert' : 'status'}
    >
      {message.text}
    </p>
  )
}

function Management({
  controls,
  picker,
}: {
  controls: StorageControls
  picker: React.RefObject<HTMLSelectElement | null>
}) {
  const { disabled, snapshot, notice, changeSlot } = controls
  const { slot, data } = snapshot
  return (
    <Card title="存档管理" id="storage" icon="collection">
      <label className="settings-slot">
        当前档位
        <select
          ref={picker}
          value={slot}
          disabled={disabled}
          onChange={(event) => {
            const target = slots.find((item) => item === event.currentTarget.value)
            if (target && !disabled && target !== slot) {
              focusSlot = target
              void changeSlot(target)
            }
          }}
        >
          {slots.map((item) => (
            <option key={item} value={item}>
              档位 {item}
            </option>
          ))}
        </select>
      </label>
      <p className="small muted">
        {data.observations.length} 条等级记录 · {data.events.length} 条事件
      </p>
      {notice?.task === 'slot' && <Feedback message={notice} />}
      <details className="settings-zone-panel">
        <summary>
          <span>默认时区</span> <span className="muted small">{data.settings.timeZone}</span>
        </summary>
        <ZoneForm key={data.settings.timeZone} controls={controls} />
      </details>
      {notice?.task === 'zone' && <Feedback message={notice} />}
    </Card>
  )
}

function ResetPanel({ controls }: { controls: StorageControls }) {
  const {
    snapshot: { slot },
    notice,
    disabled,
    prepareReset,
  } = controls
  return (
    <details className="settings-fold settings-risk">
      <summary>危险操作</summary>
      <div className="between settings-reset">
        <span className="muted small">仅清空档位 {slot} 的数据</span>
        <button type="button" className="danger" disabled={disabled} onClick={prepareReset}>
          重置当前档
        </button>
      </div>
      {(notice?.task === 'reset' || notice?.task === 'prepareReset') && (
        <Feedback message={notice} />
      )}
    </details>
  )
}

function ClearDialog({ controls }: { controls: StorageControls }) {
  const { resetTarget, disabled, cancelReset, backup, reset } = controls
  if (!resetTarget) return null
  const { slot, data } = resetTarget
  return (
    <Modal
      title={'重置档位 ' + slot + '？'}
      onClose={() => {
        if (!disabled) cancelReset()
      }}
    >
      <p>
        将删除本档的 {data.observations.length} 条等级记录、{data.events.length} 条事件、
        {workspaceCount(data)} 项输入与草稿、{receiptCount(data)}{' '}
        项预测和规划，以及来源、修订、余额与设置。
      </p>
      <p className="error">重置无法撤销。请确认完整备份已经下载。其他档位不受影响。</p>
      <div className="actions">
        <button type="button" disabled={disabled} onClick={cancelReset}>
          取消
        </button>
        <button
          type="button"
          className="primary"
          disabled={disabled}
          onClick={() => void backup()}
        >
          先备份并退出
        </button>
        <button type="button" className="danger" disabled={disabled} onClick={reset}>
          确认重置档位 {slot}
        </button>
      </div>
    </Modal>
  )
}

function BackupCard({ controls }: { controls: StorageControls }) {
  const {
    snapshot,
    selection,
    notice,
    pending,
    disabled,
    backup,
    selectFile,
    cancelCheck,
    cancelPreview,
    confirmRestore,
  } = controls
  const { slot, backedUpAt, data } = snapshot
  const zone = data.settings.timeZone
  const [mode, setMode] = useState<Mode>('empty')
  return (
    <Card title="本地备份" icon="database-down" id="backup">
      <div className="between">
        <div>
          <p className="small muted">档位 {slot} · 上次完整备份</p>
          {backedUpAt == null ? (
            <strong>暂无生成记录</strong>
          ) : (
            <time dateTime={new Date(backedUpAt).toISOString()} title={zone}>
              {formatLocal(backedUpAt, zone).replace('T', ' ')}
            </time>
          )}
        </div>
        <button
          type="button"
          className="primary"
          disabled={disabled}
          onClick={() => void backup()}
        >
          <Icon name="download" /> 导出 JSON 备份
        </button>
      </div>
      <p className="small muted">
        清除浏览器数据会丢档。换设备或网址前请逐档备份，文件含玩家信息。
      </p>
      {notice?.task === 'backup' && <Feedback message={notice} />}
      <div className="settings-restore">
        <h3>载入存档</h3>
        <div className="settings-restore-fields">
          <label>
            恢复方式
            <select
              value={mode}
              disabled={disabled}
              onChange={(e) => setMode(e.currentTarget.value === 'merge' ? 'merge' : 'empty')}
            >
              <option value="empty">在空白档位中恢复</option>
              <option value="merge">合并到当前档</option>
            </select>
          </label>
          <label>
            选择备份文件
            <input
              type="file"
              accept=".json,application/json"
              disabled={disabled}
              onChange={(e) => {
                const input = e.currentTarget
                const file = input.files?.[0]
                input.value = ''
                if (file) void selectFile(file, mode)
              }}
            />
          </label>
        </div>
        <p className="small muted">
          {mode === 'merge'
            ? '同名草稿和时区优先保留本档内容。遇到记录冲突会停止合并。'
            : '选择 JSON 后先预览，确认后写入空档。'}
        </p>
        {notice && (notice.task === 'reading' || notice.task === 'restore') && (
          <Feedback message={notice} />
        )}
        {(pending === 'reading' || pending === 'restore') && (
          <button type="button" onClick={cancelCheck}>
            {pending === 'reading' ? '取消读取' : '取消校验'}
          </button>
        )}
        {selection && (
          <RestorePreview
            selected={selection}
            mode={mode}
            snapshot={snapshot}
            disabled={disabled}
            onCancel={cancelPreview}
            onConfirm={confirmRestore}
          />
        )}
      </div>
    </Card>
  )
}

function Compatibility({ controls }: { controls: StorageControls }) {
  const {
    snapshot: { data },
    disabled,
    backup,
    diagnose,
    notice,
  } = controls
  return (
    <details className="settings-extra">
      <summary>旧版兼容与诊断</summary>
      <div className="stack">
        <p className="small">
          旧版兼容文件保留历史记录及原有旧版信息，不含新版草稿和新版的预测、规划。请同时保留完整备份。
        </p>
        {data.validationRuns.length > 0 && (
          <p className="small">
            本档含旧版预测。换浏览器时，原版可能因计算精度差异拒绝恢复。请先在原版空档核对，保留原文件。
          </p>
        )}
        <div>
          <button type="button" disabled={disabled} onClick={() => void backup(true)}>
            导出旧版兼容 JSON（v14）
          </button>
        </div>
        <p className="small">
          备份校验失败时可另存原始数据，供排查使用。文件未经校验，可能包含个人信息，无法直接恢复。
        </p>
        <div>
          <button type="button" disabled={disabled} onClick={diagnose}>
            导出原始数据（未校验）
          </button>
        </div>
        {(notice?.task === 'diagnose' || notice?.task === 'legacy') && (
          <Feedback message={notice} />
        )}
      </div>
    </details>
  )
}

type Sections = { offline?: ReactNode; validation?: ReactNode; children?: ReactNode }

export function StorageSettings({ offline, validation, children }: Sections) {
  const controls = useStorage()
  const picker = useRef<HTMLSelectElement>(null)
  const { hash, key } = useLocation()
  const switchedAt = useRef<string | undefined>(undefined)
  const slot = controls.snapshot.slot
  useEffect(() => {
    if (focusSlot === slot) {
      focusSlot = undefined
      switchedAt.current = key
    }
    if (switchedAt.current === key || hash === '#storage') {
      const current = picker.current
      current?.focus()
      // The shell may have scrolled to the previous fragment while replacing
      // the slot subtree. Keep keyboard focus in view after that scroll.
      if (current && typeof requestAnimationFrame === 'function') {
        const frame = requestAnimationFrame(() => {
          if (document.activeElement === current) current.scrollIntoView?.({ block: 'nearest' })
        })
        return () => cancelAnimationFrame(frame)
      }
      return
    }
    if (hash === '#validation') {
      document.querySelector<HTMLButtonElement>('#validation button')?.focus()
    }
    if (hash === '#backup' || hash === '#offline' || hash === '#advanced') {
      const heading = document.querySelector<HTMLElement>(hash + ' h2')
      if (heading) {
        heading.tabIndex = -1
        heading.focus()
      }
    }
  }, [hash, key, slot])
  return (
    <>
      <div className="settings-storage grid">
        <Management controls={controls} picker={picker} />
        <BackupCard controls={controls} />
        {offline}
      </div>
      {children}
      <section className="settings-tools" id="advanced" aria-labelledby="tools-heading">
        <h2 id="tools-heading">高级工具</h2>
        {validation}
        <Compatibility controls={controls} />
        <ResetPanel controls={controls} />
      </section>
      <ClearDialog controls={controls} />
    </>
  )
}
