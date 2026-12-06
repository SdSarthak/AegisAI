import {
  Bell,
  CalendarClock,
  CheckCheck,
  ClipboardCheck,
  FileCheck2,
  Loader2,
  ShieldX,
  Trash2,
  TrendingDown,
  type LucideIcon,
} from 'lucide-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import clsx from 'clsx'
import { notificationsApi } from '../services/api'
import { apiErrorMessage } from '../utils/apiError'
import { notify } from '../utils/toast'
import { formatRelativeTime, parseServerDate } from '../utils/date'
import { TONE_TEXT, type Tone } from '../utils/risk'
import { Empty, ErrorState, PageHeader, SkeletonRows } from '../components/ui'

interface Notification {
  id: number
  notification_type: string
  title: string
  message: string
  is_read: boolean
  created_at: string
}

interface TypeMeta {
  icon: LucideIcon
  tone: Tone
  label: string
}

/** Icon, colour and name for each notification type. Same mapping as NotificationBell. */
const TYPE_META: Partial<Record<string, TypeMeta>> = {
  guard_block: { icon: ShieldX, tone: 'danger', label: 'Prompt guard' },
  compliance_drift: { icon: TrendingDown, tone: 'danger', label: 'Compliance drift' },
  reassessment_due: { icon: CalendarClock, tone: 'warn', label: 'Review due' },
  document_generated: { icon: FileCheck2, tone: 'ok', label: 'Document' },
  system_classified: { icon: ClipboardCheck, tone: 'brand', label: 'Assessment' },
}

const OTHER_TYPE: TypeMeta = { icon: Bell, tone: 'neutral', label: 'Notification' }

export default function Notifications() {
  const queryClient = useQueryClient()
  const {
    data: notifications = [],
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: ['notifications'],
    queryFn: async () => notificationsApi.list(false) as Promise<Notification[]>,
  })

  const invalidateNotifications = () => {
    queryClient.invalidateQueries({ queryKey: ['notifications'] })
    queryClient.invalidateQueries({ queryKey: ['notifications', 'unread'] })
  }

  const markAllReadMutation = useMutation({
    mutationFn: notificationsApi.markAllRead,
    onSuccess: invalidateNotifications,
  })

  const deleteMutation = useMutation({
    mutationFn: notificationsApi.delete,
    onSuccess: invalidateNotifications,
  })

  const clearReadMutation = useMutation({
    mutationFn: notificationsApi.deleteRead,
    onSuccess: () => {
      notify.success('Read notifications cleared')
      invalidateNotifications()
    },
    onError: (err) => notify.error(apiErrorMessage(err, "Couldn't clear read notifications. Try again.")),
  })

  const unreadCount = notifications.filter((n) => !n.is_read).length
  const readCount = notifications.length - unreadCount

  return (
    <div className="max-w-3xl">
      <PageHeader
        title="Notifications"
        subtitle="Your recent compliance and system events"
        actions={
          <>
            <button
              type="button"
              onClick={() => clearReadMutation.mutate()}
              disabled={readCount === 0 || clearReadMutation.isPending}
              title="Delete every notification you've already read"
              className="btn-secondary"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              {clearReadMutation.isPending ? 'Clearing…' : 'Clear read'}
            </button>
            <button
              type="button"
              onClick={() => markAllReadMutation.mutate()}
              disabled={unreadCount === 0 || markAllReadMutation.isPending}
              className="btn-secondary"
            >
              <CheckCheck className="h-4 w-4" aria-hidden="true" />
              {markAllReadMutation.isPending ? 'Marking…' : 'Mark all read'}
            </button>
          </>
        }
      />

      {isLoading ? (
        <div role="status">
          <span className="sr-only">Loading notifications</span>
          <SkeletonRows rows={5} />
        </div>
      ) : isError ? (
        <ErrorState
          title="Unable to load notifications"
          message={error instanceof Error ? error.message : 'Please try again.'}
          onRetry={() => refetch()}
        />
      ) : notifications.length === 0 ? (
        <Empty icon={Bell} title="No notifications" message="You’re all caught up." />
      ) : (
        <ul>
          {notifications.map((n) => {
            const type = TYPE_META[n.notification_type] ?? OTHER_TYPE
            const Icon = type.icon
            const created = parseServerDate(n.created_at)
            const deleting = deleteMutation.isPending && deleteMutation.variables === n.id
            return (
              <li key={n.id} className="rule-row items-start py-3.5">
                <Icon
                  className={clsx('mt-[0.1875rem] h-[1.125rem] w-[1.125rem] flex-none', TONE_TEXT[type.tone])}
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <div className="min-w-0 flex-1">
                  <p className={clsx('text-wrap-safe text-ink', !n.is_read && 'font-medium')}>
                    {!n.is_read && <span className="sr-only">Unread: </span>}
                    {n.title}
                  </p>
                  <p className="meta text-wrap-safe mt-0.5">{n.message}</p>
                  <p className="meta mt-1">
                    {type.label} ·{' '}
                    <time dateTime={n.created_at} title={created.toLocaleString()}>
                      {formatRelativeTime(created)}
                    </time>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => deleteMutation.mutate(n.id)}
                  disabled={deleteMutation.isPending}
                  className="btn-ghost btn-sm -my-1 w-8 flex-none px-0"
                  aria-label={`Delete notification: ${n.title}`}
                  title="Delete"
                >
                  {deleting ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
