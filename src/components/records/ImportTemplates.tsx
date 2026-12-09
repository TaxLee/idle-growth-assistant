import { useRef, useState } from 'react'

const templates = {
  txt: '2026.01.15\n09:00 1\n12:30 1200\n\n2026.01.16\n08:00 1800\n',
  csv: 'date,time,level,note\r\n2026-01-15,09:00,1,转生\r\n2026-01-15,12:30,1200,\r\n2026-01-16,08:00,1800,\r\n',
}

export function ImportTemplates({
  format,
}: {
  format: keyof typeof templates
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [choice, setChoice] = useState(format)
  const [notice, setNotice] = useState('')
  const template = templates[choice]
  function download() {
    const url = URL.createObjectURL(
      new Blob([template], {
        type:
          choice === 'txt'
            ? 'text/plain;charset=utf-8'
            : 'text/csv;charset=utf-8',
      }),
    )
    const link = document.createElement('a')
    link.href = url
    link.download = '等级历史模板.' + choice
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(template)
      setNotice('已复制' + choice.toUpperCase() + ' 模板。')
    } catch {
      setNotice('浏览器未允许复制，可以选中模板文本复制。')
    }
  }
  return (
    <>
      <button
        type="button"
        className="secondary"
        onClick={() => {
          setChoice(format)
          setNotice('')
          dialog.current?.showModal()
        }}
      >
        文件格式模板
      </button>
      <dialog
        ref={dialog}
        className="template-dialog"
        aria-labelledby="template-title"
      >
        <h2 id="template-title">文件格式模板</h2>
        <p>
          <strong>TXT</strong> 每个日期单独一行，格式为
          YYYY.MM.DD。下方每行写时间和整数等级，用空格隔开。
        </p>
        <p>
          <strong>CSV</strong> 首行填写 date,time,level，也可用
          observedAt,level。备注列 note 可选，含逗号的备注用英文双引号包住。
        </p>
        <p>
          两种文件都使用 UTF-8
          编码。当地时间按导入时选择的历史时区读取，同一时刻的记录按文件顺序排列。
        </p>
        <label>
          模板格式
          <select
            value={choice}
            onChange={(e) => {
              setChoice(e.target.value as keyof typeof templates)
              setNotice('')
            }}
          >
            <option value="txt">TXT</option>
            <option value="csv">CSV</option>
          </select>
        </label>
        <pre>{template}</pre>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={download}>
            下载模板
          </button>
          <button
            type="button"
            className="secondary"
            onClick={() => void copy()}
          >
            复制模板
          </button>
          <button
            type="button"
            className="secondary"
            onClick={() => dialog.current?.close()}
          >
            关闭
          </button>
        </div>
        {notice && <p role="status">{notice}</p>}
      </dialog>
    </>
  )
}
