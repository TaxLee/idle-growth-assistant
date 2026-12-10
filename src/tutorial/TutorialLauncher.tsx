import { useEffect, useRef, useState } from 'react'

export function TutorialLauncher() {
  const [open, setOpen] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  useEffect(() => {
    if (!open) return
    const modal = dialog.current!
    modal.showModal()
    function fromCase(event: MessageEvent) {
      if (
        event.origin === location.origin &&
        event.source === frame.current?.contentWindow &&
        event.data === 'end-case-tutorial'
      )
        modal.close()
    }
    window.addEventListener('message', fromCase)
    return () => {
      window.removeEventListener('message', fromCase)
      modal.close()
    }
  }, [open])
  return (
    <>
      <button
        type="button"
        ref={trigger}
        className="case-launch"
        onClick={() => setOpen(true)}
      >
        打开教程
      </button>
      {open && (
        <dialog
          ref={dialog}
          className="case-dialog"
          aria-labelledby="case-dialog-heading"
          onClose={() => {
            setOpen(false)
            trigger.current?.focus({ preventScroll: true })
          }}
        >
          <header className="case-header">
            <h2 id="case-dialog-heading">使用教程</h2>
            <button type="button" onClick={() => dialog.current?.close()}>
              退出教程
            </button>
          </header>
          <iframe ref={frame} src="/tutorial.html" title="玩家等级记录示例" />
        </dialog>
      )}
    </>
  )
}
