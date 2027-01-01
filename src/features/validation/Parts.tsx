import { useId, useState, type ReactNode } from 'react'
import { Icon } from '../../ui/shared'

export function Fold({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  return (
    <div className="validation-part">
      <button
        type="button"
        className="quiet validation-toggle"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((v) => !v)}
      >
        {title}
        <Icon name={open ? 'chevron-up' : 'chevron-down'} />
      </button>
      <div id={id} hidden={!open}>
        {open && <div className="stack">{children}</div>}
      </div>
    </div>
  )
}

export function Table({
  caption,
  head,
  children,
}: {
  caption: string
  head: string[]
  children: ReactNode
}) {
  return (
    <div className="scroll validation-table" tabIndex={0} role="group" aria-label={caption}>
      <table>
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            {head.map((column) => (
              <th key={column} scope="col">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  )
}

export function Step({
  index,
  count,
  unit,
  move,
}: {
  index: number
  count: number
  unit: '页码' | '区间' | '起点'
  move: (index: number) => void
}) {
  const [draft, setDraft] = useState<string>()
  const [invalid, setInvalid] = useState(false)
  const hint = useId()
  const edit = (value?: string) => {
    setDraft(value)
    setInvalid(false)
  }
  function go(to: number) {
    edit()
    move(to)
  }
  const apply = () => {
    if (draft === undefined) return
    const to = Number(draft)
    if (Number.isInteger(to) && to >= 1 && to <= count) go(to - 1)
    else setInvalid(true)
  }
  return (
    <div className="validation-step">
      <button
        type="button"
        className="small"
        disabled={index === 0}
        aria-label={unit === '页码' ? '上一页' : '上一个' + unit}
        onClick={() => go(index - 1)}
      >
        <Icon name="chevron-left" />
      </button>
      <label className="small">
        {unit}
        <input
          aria-label={'跳至' + unit}
          aria-describedby={invalid ? hint : undefined}
          aria-invalid={invalid}
          inputMode="numeric"
          type="number"
          min="1"
          max={count}
          value={draft ?? String(index + 1)}
          onChange={(e) => edit(e.target.value)}
          onBlur={apply}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              apply()
            } else if (e.key === 'Escape') edit()
          }}
        />
        / {count}
      </label>
      <button
        type="button"
        className="small"
        disabled={index === count - 1}
        aria-label={unit === '页码' ? '下一页' : '下一个' + unit}
        onClick={() => go(index + 1)}
      >
        <Icon name="chevron-right" />
      </button>
      {invalid && (
        <p role="alert" id={hint} className="danger small">
          请输入 1 到 {count} 的整数。
        </p>
      )}
    </div>
  )
}
