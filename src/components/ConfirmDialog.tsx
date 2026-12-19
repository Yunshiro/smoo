import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { usePresence } from '../hooks/usePresence'
import './ConfirmDialog.css'

type Props = {
  open: boolean
  title: string
  message: string
  confirmLabel: string
  onConfirm: () => void
  onCancel: () => void
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  onConfirm,
  onCancel,
}: Props) {
  const cancelRef = useRef<HTMLButtonElement>(null)
  const presence = usePresence(open, 110)
  const contentRef = useRef({ title, message, confirmLabel, onConfirm, onCancel })
  if (open) contentRef.current = { title, message, confirmLabel, onConfirm, onCancel }
  const shown = open ? { title, message, confirmLabel, onConfirm, onCancel } : contentRef.current

  useEffect(() => {
    if (!open) return
    cancelRef.current?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onCancel])

  if (!presence.visible) return null

  return createPortal(
    <div
      className="confirm-layer"
      data-state={presence.state}
      onMouseDown={() => {
        if (open) onCancel()
      }}
    >
      <div
        className="confirm-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        aria-describedby="confirm-message"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <h2 id="confirm-title">{shown.title}</h2>
        <p id="confirm-message">{shown.message}</p>
        <div className="confirm-actions">
          <button ref={cancelRef} type="button" className="confirm-cancel" onClick={shown.onCancel}>
            取消
          </button>
          <button type="button" className="confirm-danger" onClick={shown.onConfirm}>
            {shown.confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
