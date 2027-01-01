import { useEffect, useState } from 'react'
import type { Slot } from '../../domain/model'
import { protect } from '../../offline/client'
import { Icon } from '../../ui/shared'

const qq = '361875293'
const address = 'shuijinli@outlook.com'
type Draft = { kind: 'Bug 反馈' | '改进建议'; message: string }

function load(key: string): Draft {
  try {
    const raw: unknown = JSON.parse(sessionStorage.getItem(key) ?? 'null')
    if (
      raw &&
      typeof raw === 'object' &&
      'message' in raw &&
      typeof raw.message === 'string' &&
      'kind' in raw &&
      (raw.kind === 'Bug 反馈' || raw.kind === '改进建议')
    ) {
      return { message: raw.message, kind: raw.kind }
    }
  } catch {
    /* A blocked session store still allows writing a message here. */
  }
  return { kind: 'Bug 反馈', message: '' }
}

export function PlayerFeedback({
  slot,
  generation,
  version,
}: {
  slot: Slot
  generation: number
  version: string
}) {
  // This draft stays in this tab. It must never be exported with game data.
  const key = 'growth-journal.feedback.' + slot + '.' + generation
  const [draft, setDraft] = useState(() => load(key))
  const [opened, setOpened] = useState(() => !!draft.message || draft.kind !== 'Bug 反馈')
  const [failed, setFailed] = useState(false)
  const [copied, setCopied] = useState('')
  useEffect(() => {
    if (failed) return protect()
  }, [failed])
  function update(next: Draft) {
    setDraft(next)
    try {
      sessionStorage.setItem(key, JSON.stringify(next))
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(qq)
      setCopied('已复制 QQ 号。')
    } catch {
      setCopied('无法使用剪贴板，请选中号码手动复制。')
    }
  }
  const parameters = new URLSearchParams({
    subject: '成长助手 ' + version + ' · ' + draft.kind,
    body: draft.message.replace(/\r?\n/g, '\r\n'),
  })
    .toString()
    .replaceAll('+', '%20')
  return (
    <details
      className="settings-fold"
      open={opened || failed}
      onToggle={(e) => setOpened(e.currentTarget.open)}
    >
      <summary>问题反馈与改进建议</summary>
      <div className="stack">
        <label>
          反馈类型
          <select
            value={draft.kind}
            onChange={(e) =>
              update({
                ...draft,
                kind: e.currentTarget.value === '改进建议' ? '改进建议' : 'Bug 反馈',
              })
            }
          >
            <option>Bug 反馈</option>
            <option>改进建议</option>
          </select>
        </label>
        <label>
          反馈内容
          <textarea
            rows={4}
            value={draft.message}
            placeholder="在哪个页面操作？看到了什么？"
            onChange={(e) => update({ ...draft, message: e.currentTarget.value })}
          />
        </label>
        {failed && (
          <div role="alert" className="error">
            <p>反馈草稿未能保存在本标签。请在离开前复制原文，或重试保存。</p>
            <button type="button" onClick={() => update(draft)}>
              重试保存反馈草稿
            </button>
          </div>
        )}
        <p className="small muted">
          草稿仅保留在此标签页。打开邮件后由你核对并发送，不会附上存档。
        </p>
        <div className="row">
          <a className="button" href={'mailto:' + address + '?' + parameters}>
            <Icon name="envelope" /> 打开邮件草稿
          </a>
          <span className="small wrap">{address}</span>
        </div>
        <div className="row">
          <button type="button" onClick={copy}>
            <Icon name="copy" /> 复制 QQ 号
          </button>
          <span className="settings-contact">{qq}</span>
        </div>
        {copied && (
          <p className="small" role="status">
            {copied}
          </p>
        )}
      </div>
    </details>
  )
}
