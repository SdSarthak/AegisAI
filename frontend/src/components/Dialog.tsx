import { useEffect, useId, useRef, type ReactNode } from 'react'
import clsx from 'clsx'

/**
 * Modal on the native <dialog> element: the page behind it is inert, focus
 * moves to the first control and Escape closes it. Mount it to open it,
 * unmount it to close it; focus then goes back to whatever opened it.
 */
export default function Dialog({
  title,
  description,
  onClose,
  className,
  children,
}: {
  title: string
  /** A muted line under the title */
  description?: ReactNode
  onClose: () => void
  /** Width and other overrides; the default is max-w-md */
  className?: string
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()

  useEffect(() => {
    const dialog = ref.current
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    dialog?.showModal()
    return () => {
      dialog?.close()
      opener?.focus()
    }
  }, [])

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(e) => {
        // Escape: let React state do the closing so the two never disagree
        e.preventDefault()
        onClose()
      }}
      onClose={() => {
        // Closed without a cancel event. Skip the late close event that
        // StrictMode's remount leaves behind, when the dialog is open again.
        if (!ref.current?.open) onClose()
      }}
      className={clsx(
        'sheet m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto p-6 text-ink backdrop:bg-black/40',
        className ?? 'max-w-md',
      )}
    >
      <h2 id={titleId} className="display text-lg leading-tight">
        {title}
      </h2>
      {description && <p className="mt-1.5 text-sm text-muted">{description}</p>}
      {children}
    </dialog>
  )
}
