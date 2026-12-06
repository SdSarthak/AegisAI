import React, { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import clsx from 'clsx'
import { AlertCircle, CheckCircle2, Info } from 'lucide-react'
import api, { getApiErrorMessage } from '../services/api'
import AuthShell from '../components/AuthShell'
import { Spinner } from '../components/ui'

export default function ForgotPassword() {
  const [email, setEmail] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState(false)
  const [loading, setLoading] = useState(false)

  const availability = useQuery({
    queryKey: ['password-reset-available'],
    queryFn: async () => (await api.get<{ email_enabled: boolean }>('/auth/password-reset/available')).data,
    staleTime: Infinity,
  })

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!email.trim()) {
      setError('Enter your email address.')
      return
    }
    setError(null)
    setLoading(true)
    try {
      await api.post('/auth/forgot-password', { email: email.trim() })
      setSent(true)
    } catch (err) {
      setError(getApiErrorMessage(err))
    } finally {
      setLoading(false)
    }
  }

  let body: React.ReactNode
  if (availability.isPending) {
    body = <Spinner label="Checking this server" className="mt-8" />
  } else if (!availability.data?.email_enabled) {
    body = (
      <div role="status" className="mt-8 flex items-start gap-2.5 rounded-md border border-line bg-surface-2 px-3 py-2.5 text-sm text-ink">
        <Info className="mt-0.5 h-4 w-4 flex-none text-muted" aria-hidden="true" />
        {availability.isError
          ? 'Can’t reach the server right now. Try again in a minute.'
          : 'Password reset by email isn’t set up on this server yet. Ask the administrator to reset it for you.'}
      </div>
    )
  } else if (sent) {
    body = (
      <div role="status" className="mt-8 flex items-start gap-2.5 rounded-md border border-ok/30 bg-ok/5 px-3 py-2.5 text-sm text-ink">
        <CheckCircle2 className="mt-0.5 h-4 w-4 flex-none text-ok" aria-hidden="true" />
        If an account exists for {email.trim()}, we’ve sent it a link to reset the password. The link works for 30 minutes.
      </div>
    )
  } else {
    body = (
      <form className="mt-8 flex flex-col gap-5" onSubmit={handleSubmit} noValidate>
        {error && (
          <div role="alert" className="flex items-start gap-2.5 rounded-md border border-danger/30 bg-danger/5 px-3 py-2.5 text-sm text-ink">
            <AlertCircle className="mt-0.5 h-4 w-4 flex-none text-danger" aria-hidden="true" />
            {error}
          </div>
        )}
        <div>
          <label htmlFor="email" className="label">
            Work email
          </label>
          <input
            id="email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={clsx('field h-10', error && !email.trim() && 'field-invalid')}
          />
        </div>
        <button type="submit" disabled={loading} className="btn-primary mt-1 h-10 w-full">
          {loading ? 'Sending…' : 'Send reset link'}
        </button>
      </form>
    )
  }

  return (
    <AuthShell>
      <h1 className="display text-[1.625rem] leading-tight">Reset your password</h1>
      <p className="mt-1.5 text-muted">
        Remembered it?{' '}
        <Link to="/login" className="link">
          Sign in
        </Link>
      </p>
      {body}
    </AuthShell>
  )
}
