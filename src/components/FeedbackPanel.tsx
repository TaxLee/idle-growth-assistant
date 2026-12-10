import { useState } from 'react'

const email = 'shuijinli@outlook.com'
const qq = '361875293'

export function FeedbackPanel() {
  const [kind, setKind] = useState('Bug 反馈')
  const [message, setMessage] = useState('')
  const [copyNotice, setCopyNotice] = useState('')
  const fields = new URLSearchParams({
    subject: `【无限升级·成长助手 ${import.meta.env.VITE_RELEASE_VERSION}】${kind}`,
    body: message.replaceAll('\n', '\r\n'),
  })
  // Mail clients expect percent-encoded spaces in mailto links.
  const draft = `mailto:${email}?${fields.toString().replaceAll('+', '%20')}`

  async function copyQQ() {
    try {
      await navigator.clipboard.writeText(qq)
      setCopyNotice('已复制 QQ 号。')
    } catch {
      setCopyNotice('请选中上方 QQ 号，手动复制。')
    }
  }

  return (
    <section className="history-panel" aria-labelledby="feedback-heading">
      <h2 id="feedback-heading">问题反馈与改进建议</h2>
      <label>
        反馈类型
        <select value={kind} onChange={(event) => setKind(event.target.value)}>
          <option>Bug 反馈</option>
          <option>改进建议</option>
        </select>
      </label>
      <label>
        反馈内容
        <textarea
          rows={3}
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          placeholder={
            kind === 'Bug 反馈'
              ? '在哪个页面、做了什么操作、看到了什么结果？'
              : '你希望怎样改进？'
          }
        />
      </label>
      <p>收件人 {email}</p>
      <a
        className="inline-flex min-h-11 items-center font-medium underline"
        href={draft}
      >
        打开邮件草稿
      </a>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <p>
          QQ <span className="select-all">{qq}</span>
        </p>
        <button type="button" className="secondary" onClick={copyQQ}>
          复制 QQ 号
        </button>
      </div>
      {copyNotice && <p role="status">{copyNotice}</p>}
    </section>
  )
}
