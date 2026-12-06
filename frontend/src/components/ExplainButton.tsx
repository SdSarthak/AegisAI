import { useQuery } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import api from '../services/api'

interface ExplainAvailability {
  available: boolean
  detail: string | null
}

/**
 * The Guard console's Explain button. Disabled, with the reason, when the
 * server has no trained classifier to explain.
 */
export default function ExplainButton({ busy, onClick }: { busy: boolean; onClick: () => void }) {
  const { data } = useQuery({
    queryKey: ['guard-explain-available'],
    queryFn: async () => (await api.get<ExplainAvailability>('/guard/explain/available')).data,
    staleTime: Infinity,
  })
  const reason = data?.available === false ? data.detail ?? 'Explanations aren’t available on this server.' : null

  return (
    <>
      <button
        type="button"
        onClick={onClick}
        disabled={busy || !!reason}
        className="btn-secondary btn-sm"
        title={reason ?? 'Generate token-level attribution for this scan'}
        aria-label="Explain this verdict"
        aria-describedby={reason ? 'explain-unavailable' : undefined}
      >
        {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
        {busy ? 'Explaining…' : 'Explain'}
      </button>
      {reason && (
        <span id="explain-unavailable" className="sr-only">
          {reason}
        </span>
      )}
    </>
  )
}
