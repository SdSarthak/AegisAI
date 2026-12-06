import { useQuery } from '@tanstack/react-query'
import clsx from 'clsx'
import { checkHealth } from '../services/api'

/**
 * Backend health. `sidebar` renders light text for the navy sidebar;
 * `inline` renders on the canvas.
 */
export default function BackendStatus({ variant = 'inline' }: { variant?: 'inline' | 'sidebar' }) {
  const { data, isError, isLoading } = useQuery({
    queryKey: ['backend-health'],
    queryFn: checkHealth,
    staleTime: 30_000,
    refetchInterval: 60_000,
    retry: 1,
  })

  let dot = 'bg-line-strong'
  let text = 'Checking the API'
  if (!isLoading) {
    if (isError) {
      dot = 'bg-danger'
      text = 'API unreachable'
    } else if (data?.status === 'healthy' && data?.database !== 'disconnected') {
      dot = 'bg-ok'
      text = 'API healthy'
    } else if (data?.database === 'disconnected') {
      dot = 'bg-danger'
      text = 'Database disconnected'
    } else {
      dot = 'bg-warn'
      text = 'API degraded'
    }
  }

  return (
    <span
      role="status"
      className={clsx(
        'inline-flex items-center gap-2 text-[0.8125rem]',
        variant === 'sidebar' ? 'text-sidebar-muted' : 'text-muted',
      )}
    >
      <span aria-hidden="true" className={clsx('h-[0.4375rem] w-[0.4375rem] flex-none rounded-full', dot, isLoading && 'animate-pulse')} />
      {text}
    </span>
  )
}
