import { useId, useState, type FormEvent, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Trash2, Webhook as WebhookIcon } from 'lucide-react'

import { authApi, webhooksApi, type Webhook } from '../services/api'
import { useAuthStore, type User } from '../stores/authStore'
import Dialog from '../components/Dialog'
import { Empty, ErrorState, Metric, PageHeader, SkeletonRows } from '../components/ui'
import { apiErrorMessage } from '../utils/apiError'
import { formatDate } from '../utils/documents'
import { notify } from '../utils/toast'

const PLAN_LABELS: Record<string, string> = { free: 'Free', starter: 'Starter', growth: 'Growth', scale: 'Scale' }

/** Events the API sends webhooks for (backend: deliver_webhook callers). */
const WEBHOOK_EVENTS = [{ value: 'guard_block', label: 'The prompt guard blocks a prompt' }]

function Section({ id, title, description, children }: { id: string; title: string; description?: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="grid gap-4 border-t border-line py-8 lg:grid-cols-[16rem_minmax(0,1fr)] lg:gap-10">
      <div>
        <h2 id={id} className="section-title">
          {title}
        </h2>
        {description && <p className="meta mt-1 max-w-[40ch]">{description}</p>}
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  )
}

function ProfileForm() {
  const id = useId()
  const { user, setUser } = useAuthStore()
  const [fullName, setFullName] = useState(user?.full_name ?? '')
  const [company, setCompany] = useState(user?.company_name ?? '')
  const save = useMutation({
    mutationFn: () => authApi.updateMe({ full_name: fullName.trim(), company_name: company.trim() }),
    onSuccess: (updated: User) => {
      setUser(updated)
      notify.success('Profile saved')
    },
  })
  const changed = fullName.trim() !== (user?.full_name ?? '') || company.trim() !== (user?.company_name ?? '')

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        save.mutate()
      }}
      className="max-w-md space-y-4"
    >
      <div>
        <p className="label">Email</p>
        <p className="text-sm text-ink">{user?.email}</p>
      </div>
      <div>
        <label htmlFor={`${id}-name`} className="label">
          Full name
        </label>
        <input
          id={`${id}-name`}
          value={fullName}
          maxLength={100}
          autoComplete="name"
          onChange={(e) => setFullName(e.target.value)}
          className="field"
        />
      </div>
      <div>
        <label htmlFor={`${id}-company`} className="label">
          Company
        </label>
        <input
          id={`${id}-company`}
          value={company}
          maxLength={100}
          autoComplete="organization"
          onChange={(e) => setCompany(e.target.value)}
          className="field"
        />
        <p className="hint">Shown as your workspace in the sidebar and on generated documents.</p>
      </div>
      {save.isError && (
        <p role="alert" className="field-error">
          {apiErrorMessage(save.error, 'Your profile couldn’t be saved. Try again.')}
        </p>
      )}
      <button type="submit" disabled={!changed || save.isPending} className="btn-primary">
        {save.isPending ? 'Saving…' : 'Save profile'}
      </button>
    </form>
  )
}

function AccountFigures() {
  const { user } = useAuthStore()
  const stats = useQuery({ queryKey: ['user-stats'], queryFn: authApi.stats })

  if (stats.isLoading) return <SkeletonRows rows={1} />
  if (stats.isError) {
    return (
      <ErrorState
        title="Couldn’t load your figures"
        message={apiErrorMessage(stats.error, 'Try again in a moment.')}
        onRetry={() => stats.refetch()}
      />
    )
  }
  const data = stats.data!
  const plan = PLAN_LABELS[user?.subscription_tier ?? ''] ?? user?.subscription_tier ?? 'Free'
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-3">
        <Metric label="AI systems" value={data.total_systems} to="/ai-systems" />
        <Metric label="Ready" value={data.compliant_systems} note={`of ${data.total_systems}`} />
        <Metric label="Documents" value={data.total_documents} to="/documents" />
      </div>
      <p className="meta mt-3">
        {plan} plan{user?.created_at ? ` · Member since ${formatDate(user.created_at)}` : ''}
      </p>
    </>
  )
}

/** Password rules (backend: validate_password_strength). */
const PASSWORD_RULES = 'At least 8 characters, with a capital letter, a number and one of ! @ # $ % ^ & *.'

function PasswordForm() {
  const id = useId()
  const navigate = useNavigate()
  const { user, setAuth, logout } = useAuthStore()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [mismatch, setMismatch] = useState(false)

  const change = useMutation({
    mutationFn: async () => {
      const result = await authApi.changePassword(current, next)
      // The change signs out every session, this one too. The answer carries a
      // new token for this one: store it before anything else is sent.
      if (result.access_token) setAuth(result.access_token, user)
      return Boolean(result.access_token)
    },
    onSuccess: (signedIn) => {
      setCurrent('')
      setNext('')
      setConfirm('')
      if (signedIn) {
        notify.success('Password changed. Other devices are signed out.')
        return
      }
      // The password is changed, but this session can't go on without a new token
      logout()
      notify.success('Password changed. Sign in with your new password.')
      navigate('/login', { replace: true })
    },
  })

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (next !== confirm) {
      setMismatch(true)
      return
    }
    setMismatch(false)
    change.mutate()
  }

  return (
    <form onSubmit={onSubmit} className="max-w-md space-y-4">
      <div>
        <label htmlFor={`${id}-current`} className="label">
          Current password
        </label>
        <input
          id={`${id}-current`}
          type="password"
          required
          autoComplete="current-password"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
          className="field"
        />
      </div>
      <div>
        <label htmlFor={`${id}-new`} className="label">
          New password
        </label>
        <input
          id={`${id}-new`}
          type="password"
          required
          minLength={8}
          autoComplete="new-password"
          value={next}
          onChange={(e) => setNext(e.target.value)}
          aria-describedby={`${id}-rules`}
          className="field"
        />
        <p id={`${id}-rules`} className="hint">
          {PASSWORD_RULES}
        </p>
      </div>
      <div>
        <label htmlFor={`${id}-confirm`} className="label">
          New password again
        </label>
        <input
          id={`${id}-confirm`}
          type="password"
          required
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => {
            setConfirm(e.target.value)
            setMismatch(false)
          }}
          aria-invalid={mismatch || undefined}
          className={mismatch ? 'field field-invalid' : 'field'}
        />
        {mismatch && (
          <p role="alert" className="field-error">
            The two new passwords don’t match.
          </p>
        )}
      </div>
      {change.isError && (
        <p role="alert" className="field-error">
          {apiErrorMessage(change.error, 'Your password couldn’t be changed. Try again.')}
        </p>
      )}
      <button type="submit" disabled={change.isPending} className="btn-primary">
        {change.isPending ? 'Changing…' : 'Change password'}
      </button>
    </form>
  )
}

function AddWebhookForm({ onAdded }: { onAdded: () => void }) {
  const id = useId()
  const [url, setUrl] = useState('')
  const [secret, setSecret] = useState('')
  const [events, setEvents] = useState<string[]>(['guard_block'])
  const create = useMutation({
    mutationFn: () => webhooksApi.create({ url: url.trim(), secret: secret.trim() || undefined, events }),
    onSuccess: () => {
      setUrl('')
      setSecret('')
      notify.success('Webhook added')
      onAdded()
    },
  })

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        create.mutate()
      }}
      className="sheet max-w-xl space-y-4 p-4 sm:p-5"
    >
      <div>
        <label htmlFor={`${id}-url`} className="label">
          URL
        </label>
        <input
          id={`${id}-url`}
          type="url"
          required
          inputMode="url"
          placeholder="https://example.com/hooks/aegisai"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          className="field"
        />
        <p className="hint">A public https address. Private and local addresses are refused.</p>
      </div>
      <div>
        <label htmlFor={`${id}-secret`} className="label">
          Signing secret <span className="font-normal text-muted">(optional)</span>
        </label>
        <input
          id={`${id}-secret`}
          type="password"
          autoComplete="off"
          value={secret}
          onChange={(e) => setSecret(e.target.value)}
          className="field"
        />
        <p className="hint">
          With a secret, each message carries an <code className="font-mono">X-AegisAI-Signature</code> header: the
          HMAC-SHA256 of the body, so you can check it came from AegisAI.
        </p>
      </div>
      <fieldset>
        <legend className="label">Send a message when</legend>
        {WEBHOOK_EVENTS.map((event) => (
          <label key={event.value} className="flex items-center gap-2.5 text-sm text-ink">
            <input
              type="checkbox"
              checked={events.includes(event.value)}
              onChange={(e) =>
                setEvents((current) =>
                  e.target.checked ? [...current, event.value] : current.filter((v) => v !== event.value),
                )
              }
              className="h-4 w-4 accent-brand"
            />
            {event.label}
          </label>
        ))}
      </fieldset>
      {create.isError && (
        <p role="alert" className="field-error">
          {apiErrorMessage(create.error, 'The webhook couldn’t be added. Check the URL, then try again.')}
        </p>
      )}
      <button type="submit" disabled={!url.trim() || events.length === 0 || create.isPending} className="btn-primary">
        {create.isPending ? 'Adding…' : 'Add webhook'}
      </button>
    </form>
  )
}

function Webhooks() {
  const queryClient = useQueryClient()
  const hooks = useQuery({ queryKey: ['webhooks'], queryFn: webhooksApi.list })
  const [toDelete, setToDelete] = useState<Webhook | null>(null)
  const remove = useMutation({
    mutationFn: (hook: Webhook) => webhooksApi.delete(hook.id),
    onSuccess: () => {
      setToDelete(null)
      notify.success('Webhook removed')
      queryClient.invalidateQueries({ queryKey: ['webhooks'] })
    },
  })
  const eventLabel = (value: string) => WEBHOOK_EVENTS.find((e) => e.value === value)?.label ?? value

  return (
    <>
      {hooks.isLoading ? (
        <SkeletonRows rows={1} />
      ) : hooks.isError ? (
        <ErrorState
          title="Couldn’t load your webhooks"
          message={apiErrorMessage(hooks.error, 'Try again in a moment.')}
          onRetry={() => hooks.refetch()}
        />
      ) : (hooks.data ?? []).length === 0 ? (
        <Empty icon={WebhookIcon} title="No webhooks yet" message="Add one below to hear about blocked prompts in your own tools." />
      ) : (
        <ul className="border-b border-line">
          {hooks.data!.map((hook) => (
            <li key={hook.id} className="rule-row py-3">
              <div className="min-w-0 flex-1">
                <p className="font-mono text-sm text-ink [overflow-wrap:anywhere]">{hook.url}</p>
                <p className="meta">
                  {hook.events.map(eventLabel).join(', ') || 'No events'} · Added {formatDate(hook.created_at)}
                  {!hook.is_active && ' · Paused'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setToDelete(hook)}
                aria-label={`Remove the webhook for ${hook.url}`}
                title="Remove"
                className="btn-icon hover:text-danger"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-5">
        <AddWebhookForm onAdded={() => queryClient.invalidateQueries({ queryKey: ['webhooks'] })} />
      </div>

      {toDelete && (
        <Dialog
          title="Remove this webhook?"
          description={`AegisAI stops sending messages to ${toDelete.url}.`}
          onClose={() => setToDelete(null)}
        >
          {remove.isError && (
            <p role="alert" className="field-error">
              {apiErrorMessage(remove.error, 'The webhook couldn’t be removed. Try again.')}
            </p>
          )}
          <div className="mt-6 flex justify-end gap-2">
            <button type="button" onClick={() => setToDelete(null)} className="btn-secondary">
              Cancel
            </button>
            <button
              type="button"
              onClick={() => remove.mutate(toDelete)}
              disabled={remove.isPending}
              className="btn-danger"
            >
              {remove.isPending ? 'Removing…' : 'Remove'}
            </button>
          </div>
        </Dialog>
      )}
    </>
  )
}

export default function Settings() {
  return (
    <div className="max-w-5xl">
      <PageHeader title="Settings" subtitle="Your profile, your password and the tools AegisAI tells about events." />
      <Section id="settings-profile" title="Profile">
        <ProfileForm />
      </Section>
      <Section id="settings-account" title="Your account" description="What you track in AegisAI so far.">
        <AccountFigures />
      </Section>
      <Section
        id="settings-password"
        title="Password"
        description="Changing it signs you out on every other device."
      >
        <PasswordForm />
      </Section>
      <Section
        id="settings-webhooks"
        title="Webhooks"
        description="AegisAI posts a JSON message to these URLs when something happens, such as a blocked prompt."
      >
        <Webhooks />
      </Section>
    </div>
  )
}
