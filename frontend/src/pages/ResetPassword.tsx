import React, { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import clsx from 'clsx'
import { AlertCircle, Check, Circle } from 'lucide-react'
import api, { getApiErrorMessage } from '../services/api'
import AuthShell from '../components/AuthShell'

// Same rules as the server (app/core/security.py validate_password_strength).
const RULES = [
  { text: '8 or more characters', test: (p: string) => p.length >= 8 },
  { text: 'An uppercase letter', test: (p: string) => /[A-Z]/.test(p) },
  { text: 'A number', test: (p: string) => /\d/.test(p) },
  { text: 'One of !@#$%^&*', test: (p: string) => /[!@#$%^&*]/.test(p) },
]

export default function ResetPassword() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const token = params.get('token') ?? ''
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  const strong = RULES.every((rule) => rule.test(password))

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!strong) {
      setError('Choose a password that meets every rule below.')
      return
    }
    if (password !== confirm) {
      setError('The two passwords don’t match.')
      return
    }
    setError(null)
    setLoading(true)
    try {
      await api.post('/auth/reset-password', { token, new_password: password })
      navigate('/login', { replace: true, state: { passwordReset: true } })
    } catch (err) {
      setError(getApiErrorMessage(err))
    } finally {
      setLoading(false)
    }
  }

  return (
    <AuthShell>
      <h1 className="display text-[1.625rem] leading-tight">Choose a new password</h1>
      <p className="mt-1.5 text-muted">
        Signing in will need the new password on every device.
      </p>

      {!token ? (
        <div role="alert" className="mt-8 flex items-start gap-2.5 rounded-md border border-danger/30 bg-danger/5 px-3 py-2.5 text-sm text-ink">
          <AlertCircle className="mt-0.5 h-4 w-4 flex-none text-danger" aria-hidden="true" />
          <span>
            This reset link is incomplete. Open the link from the email again, or{' '}
            <Link to="/forgot-password" className="link">
              ask for a new one
            </Link>
            .
          </span>
        </div>
      ) : (
        <form className="mt-8 flex flex-col gap-5" onSubmit={handleSubmit} noValidate>
          {error && (
            <div role="alert" className="flex items-start gap-2.5 rounded-md border border-danger/30 bg-danger/5 px-3 py-2.5 text-sm text-ink">
              <AlertCircle className="mt-0.5 h-4 w-4 flex-none text-danger" aria-hidden="true" />
              {error}
            </div>
          )}

          <div>
            <label htmlFor="password" className="label">
              New password
            </label>
            <div className="relative">
              <input
                id="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                aria-describedby="password-rules"
                className={clsx('field h-10 pr-16', error && !strong && 'field-invalid')}
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-pressed={showPassword}
                aria-controls="password"
                className="absolute right-1.5 top-1.5 h-7 rounded px-2 text-[0.8125rem] font-medium text-muted hover:bg-surface-2 hover:text-ink"
              >
                {showPassword ? 'Hide' : 'Show'}
              </button>
            </div>
            <ul id="password-rules" className="mt-2.5 grid gap-1 sm:grid-cols-2" aria-label="Password rules">
              {RULES.map((rule) => {
                const met = rule.test(password)
                return (
                  <li key={rule.text} className={clsx('flex items-center gap-2 text-[0.8125rem]', met ? 'text-ok' : 'text-muted')}>
                    {met ? (
                      <Check className="h-3.5 w-3.5 flex-none" aria-hidden="true" />
                    ) : (
                      <Circle className="h-3.5 w-3.5 flex-none" aria-hidden="true" />
                    )}
                    <span>
                      {rule.text}
                      <span className="sr-only">{met ? ', done' : ', not yet'}</span>
                    </span>
                  </li>
                )
              })}
            </ul>
          </div>

          <div>
            <label htmlFor="confirm" className="label">
              Type it again
            </label>
            <input
              id="confirm"
              type={showPassword ? 'text' : 'password'}
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              className={clsx('field h-10', error && password !== confirm && 'field-invalid')}
            />
          </div>

          <button type="submit" disabled={loading} className="btn-primary mt-1 h-10 w-full">
            {loading ? 'Saving…' : 'Set new password'}
          </button>
        </form>
      )}
    </AuthShell>
  )
}
