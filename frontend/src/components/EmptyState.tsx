import { type LucideIcon } from 'lucide-react'
import { type ReactNode } from 'react'
import { Empty } from './ui'

interface EmptyStateProps {
  icon: LucideIcon
  title: string
  message: string
  action?: ReactNode
}

/** Kept for existing callers. New code can use `Empty` from ./ui directly. */
export default function EmptyState({ icon, title, message, action }: EmptyStateProps) {
  return <Empty icon={icon} title={title} message={message} action={action} />
}
