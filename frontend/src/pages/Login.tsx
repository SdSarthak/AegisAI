import React, { useState } from 'react'
import { useNavigate, useLocation, Link } from 'react-router-dom'
import axios from 'axios'
import clsx from 'clsx'
import { AlertCircle, CheckCircle2 } from 'lucide-react'
import { useAuthStore } from '../stores/authStore'
import { authApi } from '../services/api'
import AuthShell from '../components/AuthShell'

type Field = 'email' | 'password' | 'general'

export default function Login() {
  const navigate = useNavigate()
  const location = useLocation()
  const { setAuth } = useAuthStore()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({})
  const [loading, setLoading] = useState(false)

  const navState = location.state as { from?: string; registered?: boolean } | null
  const from = navState?.from
  const justRegistered = !!navState?.registered
  const redirectTo = from && from.startsWith('/') && !from.startsWith('//') ? from : '/'

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const next: Partial<Record<Field, string>> = {}
    if (!email.trim()) next.email = 'Enter your email address.'
    if (!password) next.password = 'Enter your password.'
    setErrors(next)
    if (Object.keys(next).length > 0) return

    setLoading(true)
    try {
      const tokenData = await authApi.login(email.trim(), password)
      setAuth(tokenData.access_token, null)
      const user = await authApi.getMe()
      setAuth(tokenData.access_token, user)
      navigate(redirectTo, { replace: true })
    } catch (err) {
      let message = 'Something went wrong. Please try again.'
      if (axios.isAxiosError(err)) {
        const status = err.response?.status
        if (status === 401 || status === 403) message = 'That email and password don’t match an account.'
        else if (status === 429) message = 'Too many attempts. Wait a minute, then try again.'
        else if (status && status >= 500) message = 'The server had a problem. Please try again in a moment.'
        else if (!err.response) message = 'Can’t reach the server. Check that the API is running.'
        else if (typeof err.response.data?.detail === 'string') message = err.response.data.detail
      }
      setErrors({ general: message })
    } finally {
      setLoading(false)
    }
  }

  return (
    <AuthShell>
      <h1 className="display text-[1.625rem] leading-tight">Sign in</h1>
      <p className="mt-1.5 text-muted">
        New to AegisAI?{' '}
        <Link to="/register" className="link">
          Create an account
        </Link>
      </p>

      <form className="mt-8 flex flex-col gap-5" onSubmit={handleSubmit} noValidate>
        {justRegistered && !errors.general && (
          <div role="status" className="flex items-start gap-2.5 rounded-md border border-ok/30 bg-ok/5 px-3 py-2.5 text-sm text-ink">
            <CheckCircle2 className="mt-0.5 h-4 w-4 flex-none text-ok" aria-hidden="true" />
            Your account is ready. Sign in to continue.
          </div>
        )}
        {errors.general && (
          <div role="alert" className="flex items-start gap-2.5 rounded-md border border-danger/30 bg-danger/5 px-3 py-2.5 text-sm text-ink">
            <AlertCircle className="mt-0.5 h-4 w-4 flex-none text-danger" aria-hidden="true" />
            {errors.general}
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
            aria-invalid={!!errors.email}
            aria-describedby={errors.email ? 'email-error' : undefined}
            className={clsx('field h-10', errors.email && 'field-invalid')}
          />
          {errors.email && (
            <p id="email-error" className="field-error">
              {errors.email}
            </p>
          )}
        </div>

        <div>
          <label htmlFor="password" className="label">
            Password
          </label>
          <div className="relative">
            <input
              id="password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-invalid={!!errors.password}
              aria-describedby={errors.password ? 'password-error' : undefined}
              className={clsx('field h-10 pr-16', errors.password && 'field-invalid')}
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
          {errors.password && (
            <p id="password-error" className="field-error">
              {errors.password}
            </p>
          )}
        </div>

        <button type="submit" disabled={loading} className="btn-primary mt-1 h-10 w-full">
          {loading ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </AuthShell>
  )
}
