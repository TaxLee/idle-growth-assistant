import { useId, useEffect, useRef, type InputHTMLAttributes, type ReactNode } from 'react'

export function Icon({ name }: { name: string }) {
  return <i className={'bi bi-' + name} aria-hidden="true" />
}
export function PageTitle({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="title-row">
      <h1 tabIndex={-1}>{title}</h1>
      {children}
    </div>
  )
}
type CardProps = {
  title?: ReactNode
  icon?: string
  actions?: ReactNode
  children: ReactNode
  className?: string
  id?: string
}
export function Card({ title, icon, actions, children, className = '', id }: CardProps) {
  const labelled = useId()
  return (
    <section
      id={id}
      className={'card ' + className}
      aria-labelledby={title ? labelled : undefined}
    >
      {(title || actions) && (
        <header className="card-cap">
          {title && (
            <h2 id={labelled}>
              {icon && <Icon name={icon} />}
              {title}
            </h2>
          )}
          {actions && <div className="card-actions">{actions}</div>}
        </header>
      )}
      <div className="card-body">{children}</div>
    </section>
  )
}

export function Modal({
  title,
  onClose,
  children,
}: {
  title: string
  onClose: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const heading = useId()
  useEffect(() => {
    const dialog = ref.current
    const trigger = document.activeElement
    dialog?.showModal()
    const prior = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      dialog?.close()
      document.body.style.overflow = prior
      if (trigger instanceof HTMLElement && trigger.isConnected)
        trigger.focus({ preventScroll: true })
    }
  }, [])
  return (
    <dialog
      className="modal"
      aria-labelledby={heading}
      ref={ref}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
    >
      <header className="between">
        <h2 id={heading}>{title}</h2>
        <button type="button" aria-label="关闭" className="quiet" onClick={onClose}>
          <Icon name="x-lg" />
        </button>
      </header>
      <div className="stack">{children}</div>
    </dialog>
  )
}

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & {
  label: string
  value: string
  onChange: (value: string) => void
}
export function TextField({ label, value, onChange, ...props }: Props) {
  return (
    <label>
      {label}
      <input value={value ?? ''} onChange={(e) => onChange(e.currentTarget.value)} {...props} />
    </label>
  )
}
