import { useEffect, useRef, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import clsx from 'clsx'
import { notify } from '../utils/toast'
import { copyTextToClipboard } from '../utils/clipboard'

interface CopyButtonProps {
  text: string
  label?: string
  copiedLabel?: string
  successMessage?: string
  className?: string
  iconOnly?: boolean
  disabled?: boolean
}

/**
 * Copies text and shows a check for a moment. Icon-only buttons use .btn-icon,
 * labelled ones use .btn-secondary .btn-sm.
 */
export default function CopyButton({
  text,
  label = 'Copy',
  copiedLabel = 'Copied',
  successMessage = 'Copied',
  className,
  iconOnly = false,
  disabled = false,
}: CopyButtonProps) {
  const [copied, setCopied] = useState(false)
  const timeoutRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (timeoutRef.current !== null) {
        window.clearTimeout(timeoutRef.current)
      }
    }
  }, [])

  const handleCopy = async () => {
    if (disabled) {
      return
    }

    const value = text.trim()
    if (!value) {
      notify.error('Nothing to copy yet')
      return
    }

    try {
      await copyTextToClipboard(value)
      setCopied(true)
      notify.success(successMessage)

      if (timeoutRef.current !== null) {
        window.clearTimeout(timeoutRef.current)
      }

      timeoutRef.current = window.setTimeout(() => {
        setCopied(false)
      }, 1600)
    } catch {
      notify.error('Unable to copy right now')
    }
  }

  const buttonLabel = copied ? copiedLabel : label
  const Icon = copied ? Check : Copy

  return (
    <button
      type="button"
      onClick={handleCopy}
      className={clsx(iconOnly ? 'btn-icon' : 'btn-secondary btn-sm', className)}
      title={iconOnly ? buttonLabel : undefined}
      aria-label={iconOnly ? buttonLabel : undefined}
      disabled={disabled}
    >
      <Icon className={clsx('h-4 w-4 flex-none', copied && 'text-ok')} aria-hidden="true" />
      {!iconOnly && <span>{buttonLabel}</span>}
    </button>
  )
}
