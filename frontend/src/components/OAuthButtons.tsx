import { useQuery } from '@tanstack/react-query'
import api from '../services/api'

type Provider = 'google' | 'github'

const PROVIDERS: { id: Provider; label: string }[] = [
  { id: 'google', label: 'Continue with Google' },
  { id: 'github', label: 'Continue with GitHub' },
]

/**
 * Sign-in buttons for the providers this server has keys for, then an "or"
 * divider. Renders nothing when none are set up.
 */
export default function OAuthButtons() {
  const { data } = useQuery({
    queryKey: ['oauth-providers'],
    queryFn: async () => (await api.get<Record<Provider, boolean>>('/auth/oauth/providers')).data,
    staleTime: Infinity,
    retry: false,
  })

  const enabled = PROVIDERS.filter((provider) => data?.[provider.id])
  if (enabled.length === 0) return null

  return (
    <div className="mt-8">
      <div className="flex flex-col gap-2.5">
        {enabled.map((provider) => (
          <a key={provider.id} href={`${api.defaults.baseURL}/auth/${provider.id}`} className="btn-secondary h-10 w-full">
            {provider.label}
          </a>
        ))}
      </div>
      <div className="mt-6 flex items-center gap-3 text-[0.8125rem] text-muted">
        <span aria-hidden="true" className="flex-1 border-t border-line" />
        or use your email
        <span aria-hidden="true" className="flex-1 border-t border-line" />
      </div>
    </div>
  )
}
