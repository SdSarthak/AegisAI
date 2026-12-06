import { useState, useEffect, useId, useRef } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Bell,
  CalendarClock,
  ClipboardCheck,
  FileCheck2,
  ShieldX,
  TrendingDown,
  X,
  type LucideIcon,
} from 'lucide-react'
import { Link } from 'react-router-dom'
import clsx from 'clsx'
import { notificationsApi } from '../services/api'
import { formatRelativeTime, parseServerDate } from '../utils/date'
import { TONE_TEXT, type Tone } from '../utils/risk'

interface NotificationPreview {
  id: number
  notification_type: string
  title: string
  message: string
  is_read: boolean
  created_at: string // ISO-8601 date string
}

interface TypeMeta {
  icon: LucideIcon
  tone: Tone
  label: string
}

/** Icon, colour and name for each notification type. Same mapping as pages/Notifications. */
const TYPE_META: Partial<Record<string, TypeMeta>> = {
  guard_block: { icon: ShieldX, tone: 'danger', label: 'Prompt guard' },
  compliance_drift: { icon: TrendingDown, tone: 'danger', label: 'Compliance drift' },
  reassessment_due: { icon: CalendarClock, tone: 'warn', label: 'Review due' },
  document_generated: { icon: FileCheck2, tone: 'ok', label: 'Document' },
  system_classified: { icon: ClipboardCheck, tone: 'brand', label: 'Assessment' },
}

const OTHER_TYPE: TypeMeta = { icon: Bell, tone: 'neutral', label: 'Notification' }

export default function NotificationBell() {
  const [isOpen, setIsOpen] = useState(false)

  const wrapperRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelId = useId()

  // Live data via useQuery
  const queryClient = useQueryClient()
  const { data: notificationsResponse } = useQuery({
    queryKey: ['notifications', 'unread'],
    queryFn: async () => {
      const result = await notificationsApi.list(true)
      return Array.isArray(result) ? result : (result?.items ?? [])
    },
    refetchInterval: 60_000,
  })

  // Normalize response — API may return a plain array or { items, total }
  const notifications: NotificationPreview[] = Array.isArray(notificationsResponse)
    ? notificationsResponse
    : notificationsResponse?.items ?? []

  // The list holds at most one page, so the badge uses the server's count
  const { data: serverUnreadCount } = useQuery({
    queryKey: ['notifications', 'unread-count'],
    queryFn: notificationsApi.unreadCount,
    refetchInterval: 60_000,
  })

  const unreadCount =
    serverUnreadCount ?? notifications.filter((n: NotificationPreview) => !n.is_read).length

  const handleNotificationClick = async (id: number) => {
    await notificationsApi.markRead([id])
    queryClient.invalidateQueries({ queryKey: ['notifications'] })
  }

  // Close dropdown on click outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) {
        setIsOpen(false)
      }
    }

    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside)
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [isOpen])

  // Close dropdown on Escape key, and hand focus back to the bell if it was inside
  useEffect(() => {
    function handleEscape(e: KeyboardEvent) {
      if (e.key !== 'Escape') return
      if (wrapperRef.current?.contains(document.activeElement)) {
        triggerRef.current?.focus()
      }
      setIsOpen(false)
    }
    if (isOpen) {
      document.addEventListener('keydown', handleEscape)
    }
    return () => {
      document.removeEventListener('keydown', handleEscape)
    }
  }, [isOpen])

  return (
    <div ref={wrapperRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        className="btn-icon relative"
        aria-label={`Notifications${unreadCount > 0 ? ` (${unreadCount} unread)` : ''}`}
        aria-expanded={isOpen}
        aria-haspopup="true"
        aria-controls={panelId}
      >
        <Bell className="h-[1.125rem] w-[1.125rem]" aria-hidden="true" />
        {unreadCount > 0 && (
          <span
            aria-hidden="true"
            className="absolute right-2 top-2 h-2 w-2 rounded-full bg-danger ring-2 ring-canvas"
          />
        )}
      </button>

      {/* Dropdown panel. Hidden with visibility so closed items leave the tab order. */}
      <div
        id={panelId}
        role="menu"
        aria-label="Notifications panel"
        className={clsx(
          'z-50 overflow-hidden rounded-lg border border-line bg-surface shadow-lg',
          'fixed inset-x-3 top-[3.75rem] sm:absolute sm:inset-x-auto sm:right-0 sm:top-11 sm:w-96',
          'transition-[opacity,transform,visibility] duration-150 ease-out motion-reduce:transition-none',
          isOpen ? 'visible translate-y-0 opacity-100' : 'pointer-events-none invisible -translate-y-1 opacity-0',
        )}
      >
        <div className="flex items-center justify-between gap-3 py-1.5 pl-4 pr-1.5">
          <p className="text-sm font-semibold text-ink">
            Notifications
            {unreadCount > 0 && <span className="meta ml-2 font-normal">{unreadCount} unread</span>}
          </p>
          <button
            type="button"
            onClick={() => setIsOpen(false)}
            className="btn-icon h-8 w-8"
            aria-label="Close notifications"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="max-h-80 overflow-y-auto">
          {notifications.length === 0 ? (
            <p className="meta border-t border-line px-4 py-6">No unread notifications</p>
          ) : (
            notifications.slice(0, 5).map((notification: NotificationPreview) => {
              const type = TYPE_META[notification.notification_type] ?? OTHER_TYPE
              const Icon = type.icon
              const created = parseServerDate(notification.created_at)
              return (
                <button
                  key={notification.id}
                  type="button"
                  onClick={() => handleNotificationClick(notification.id)}
                  className="flex w-full items-start gap-3 border-t border-line px-4 py-3 text-left transition-colors hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:outline-offset-[-2px]"
                  role="menuitem"
                >
                  <Icon
                    className={clsx('mt-0.5 h-4 w-4 flex-none', TONE_TEXT[type.tone])}
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1">
                    <span
                      className={clsx('block truncate text-sm text-ink', !notification.is_read && 'font-medium')}
                    >
                      {notification.title}
                    </span>
                    <span className="meta mt-0.5 line-clamp-2">{notification.message}</span>
                    <span className="meta mt-0.5 block">
                      {type.label} ·{' '}
                      <time dateTime={notification.created_at} title={created.toLocaleString()}>
                        {formatRelativeTime(created)}
                      </time>
                    </span>
                  </span>
                </button>
              )
            })
          )}
        </div>

        <Link
          to="/notifications"
          onClick={() => setIsOpen(false)}
          className="block border-t border-line px-4 py-2.5 text-center text-sm font-medium text-brand transition-colors hover:bg-surface-2 focus-visible:outline-offset-[-2px]"
        >
          View all<span className="sr-only"> notifications</span>
        </Link>
      </div>
    </div>
  )
}
