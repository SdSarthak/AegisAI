import React, { useState } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import axios from 'axios'
import { authApi, getApiErrorMessage } from '../services/api'
import clsx from 'clsx'
import { AlertCircle, Check, Circle } from 'lucide-react'
import AuthShell from '../components/AuthShell'
import OAuthButtons from '../components/OAuthButtons'

interface ValidationError {
  field: string
  message: string
}

interface PydanticValidationError {
  loc?: Array<string | number>
  msg?: string
}

interface ErrorResponseData {
  detail?: string | PydanticValidationError[] | { field: string; message: string }
}

function isErrorResponseData(value: unknown): value is ErrorResponseData {
  return typeof value === 'object' && value !== null && 'detail' in value
}

const USER_FRIENDLY_ERROR_MAP: Record<string, string> = {
  'value is not a valid email address': 'Please enter a valid email address',
  'field required': 'This field is required',
}

function toUserFriendlyMessage(msg: string): string {
  return USER_FRIENDLY_ERROR_MAP[msg] || msg
}

function parsePydanticErrors(errorData: unknown): ValidationError[] {
  if (!isErrorResponseData(errorData)) return []

  if (Array.isArray(errorData.detail)) {
    return errorData.detail.map((error) => ({
      field: String(error.loc?.[error.loc.length - 1] ?? 'unknown'),
      message: toUserFriendlyMessage(error.msg || 'Invalid input'),
    }))
  }

  return []
}

function checkPasswordStrength(password: string) {
  return {
    hasMinLength: password.length >= 8,
    hasUppercase: /[A-Z]/.test(password),
    hasDigit: /\d/.test(password),
    hasSpecialChar: /[!@#$%^&*]/.test(password),
  }
}

function isPasswordStrong(strength: ReturnType<typeof checkPasswordStrength>) {
  return Object.values(strength).every(Boolean)
}

export default function Register() {
  const navigate = useNavigate()
  const [formData, setFormData] = useState({
    email: '',
    password: '',
    full_name: '',
    company_name: '',
  })
  const [errors, setErrors] = useState<ValidationError[]>([])
  const [loading, setLoading] = useState(false)
  const [showPassword, setShowPassword] = useState(false)

  const passwordStrength = checkPasswordStrength(formData.password)
  const passwordIsStrong = isPasswordStrong(passwordStrength)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setErrors([])

    const trimmedEmail = formData.email.trim()
    const trimmedFullName = formData.full_name.trim()
    const trimmedCompanyName = formData.company_name.trim()

    const validationErrors: ValidationError[] = []
    if (!trimmedEmail) validationErrors.push({ field: 'email', message: 'Email is required.' })
    if (!formData.password) validationErrors.push({ field: 'password', message: 'Password is required.' })
    if (formData.password && !passwordIsStrong) validationErrors.push({ field: 'password', message: 'Password does not meet strength requirements.' })
    if (!trimmedFullName) validationErrors.push({ field: 'full_name', message: 'Full name is required.' })
    if (!trimmedCompanyName) validationErrors.push({ field: 'company_name', message: 'Company name is required.' })

    if (validationErrors.length > 0) {
      setErrors(validationErrors)
      return
    }

    setLoading(true)

    try {
      await authApi.register({
        email: trimmedEmail,
        password: formData.password,
        full_name: trimmedFullName,
        company_name: trimmedCompanyName,
      })
      navigate('/login', { state: { registered: true } })
    } catch (err) {
      if (axios.isAxiosError(err)) {
        const parsedErrors = parsePydanticErrors(err.response?.data)
        const detail = err.response?.data?.detail

        if (parsedErrors.length > 0) {
          setErrors(parsedErrors)
        } else if (detail) {
          if (typeof detail === 'object' && detail.field && detail.message) {
            setErrors([{ field: detail.field, message: detail.message }])
          } else {
            setErrors([{ field: 'general', message: getApiErrorMessage(err) }])
          }
        } else if (err.code === 'ERR_NETWORK') {
          setErrors([
            {
              field: 'general',
              message:
                'Network error. Please check your connection and try again.',
            },
          ])
        } else if (err.code === 'ECONNABORTED') {
          setErrors([
            {
              field: 'general',
              message: 'Request timed out. Please try again.',
            },
          ])
        } else {
          setErrors([{ field: 'general', message: 'Registration failed. Please try again.' }])
        }
      } else {
        setErrors([{ field: 'general', message: 'An unexpected error occurred. Please try again.' }])
      }
    } finally {
      setLoading(false)
    }
  }
  const fieldError = (field: string) => errors.find((e) => e.field === field)?.message
  const generalError = fieldError('general')

  const textField = (
    id: 'email' | 'full_name' | 'company_name',
    label: string,
    type: string,
    autoComplete: string,
  ) => {
    const error = fieldError(id)
    return (
      <div>
        <label htmlFor={id} className="label">
          {label}
        </label>
        <input
          id={id}
          type={type}
          autoComplete={autoComplete}
          value={formData[id]}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setFormData({ ...formData, [id]: e.target.value })}
          aria-invalid={!!error}
          aria-describedby={error ? `${id}-error` : undefined}
          className={clsx('field h-10', error && 'field-invalid')}
        />
        {error && (
          <p id={`${id}-error`} className="field-error">
            {error}
          </p>
        )}
      </div>
    )
  }

  const passwordError = fieldError('password')

  return (
    <AuthShell>
      <h1 className="display text-[1.625rem] leading-tight">Create your account</h1>
      <p className="mt-1.5 text-muted">
        Already have one?{' '}
        <Link to="/login" className="link">
          Sign in
        </Link>
      </p>

      <OAuthButtons />

      <form className="mt-8 flex flex-col gap-5" onSubmit={handleSubmit} noValidate>
        {generalError && (
          <div role="alert" className="flex items-start gap-2.5 rounded-md border border-danger/30 bg-danger/5 px-3 py-2.5 text-sm text-ink">
            <AlertCircle className="mt-0.5 h-4 w-4 flex-none text-danger" aria-hidden="true" />
            {generalError}
          </div>
        )}

        {textField('full_name', 'Your name', 'text', 'name')}
        {textField('company_name', 'Company', 'text', 'organization')}
        {textField('email', 'Work email', 'email', 'email')}

        <div>
          <label htmlFor="password" className="label">
            Password
          </label>
          <div className="relative">
            <input
              id="password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="new-password"
              value={formData.password}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setFormData({ ...formData, password: e.target.value })}
              aria-invalid={!!passwordError}
              aria-describedby="password-rules"
              className={clsx('field h-10 pr-16', passwordError && 'field-invalid')}
            />
            <button
              type="button"
              onMouseDown={(e: React.MouseEvent) => e.preventDefault()}
              onClick={() => setShowPassword(!showPassword)}
              aria-pressed={showPassword}
              aria-controls="password"
              className="absolute right-1.5 top-1.5 h-7 rounded px-2 text-[0.8125rem] font-medium text-muted hover:bg-surface-2 hover:text-ink"
            >
              {showPassword ? 'Hide' : 'Show'}
            </button>
          </div>
          <ul id="password-rules" className="mt-2.5 grid gap-1 sm:grid-cols-2" aria-label="Password rules">
            <PasswordRequirement met={passwordStrength.hasMinLength} text="8 or more characters" />
            <PasswordRequirement met={passwordStrength.hasUppercase} text="An uppercase letter" />
            <PasswordRequirement met={passwordStrength.hasDigit} text="A number" />
            <PasswordRequirement met={passwordStrength.hasSpecialChar} text="One of !@#$%^&*" />
          </ul>
          {passwordError && <p className="field-error">{passwordError}</p>}
        </div>

        <button
          type="submit"
          disabled={loading || (formData.password.length > 0 && !passwordIsStrong)}
          className="btn-primary mt-1 h-10 w-full"
        >
          {loading ? 'Creating your account…' : 'Create account'}
        </button>
      </form>
    </AuthShell>
  )
}

function PasswordRequirement({ met, text }: { met: boolean; text: string }) {
  return (
    <li className={clsx('flex items-center gap-2 text-[0.8125rem]', met ? 'text-ok' : 'text-muted')}>
      {met ? (
        <Check className="h-3.5 w-3.5 flex-none" aria-hidden="true" />
      ) : (
        <Circle className="h-3.5 w-3.5 flex-none" aria-hidden="true" />
      )}
      <span>
        {text}
        <span className="sr-only">{met ? ', done' : ', not yet'}</span>
      </span>
    </li>
  )
}
