import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuthStore } from '../stores/authStore'
import { authApi } from '../services/api'
import { takeReturnPath } from '../utils/session'
import { Spinner } from '../components/ui'

/**
 * Where Google or GitHub sign-in lands. The backend puts the access token
 * in the URL fragment (#token=...), which never reaches any server.
 */
export default function OAuthCallback() {
  const navigate = useNavigate()
  const { setAuth, logout } = useAuthStore()
  const started = useRef(false)

  useEffect(() => {
    // Runs once, even under StrictMode's double effects.
    if (started.current) return
    started.current = true

    const token = new URLSearchParams(window.location.hash.slice(1)).get('token')
    // Drop the token from the address bar and history.
    window.history.replaceState({}, '', window.location.pathname)
    if (!token) {
      navigate('/login?oauth_error=1', { replace: true })
      return
    }

    setAuth(token, null)
    authApi
      .getMe(token)
      .then((user) => {
        setAuth(token, user)
        navigate(takeReturnPath() ?? '/', { replace: true })
      })
      .catch(() => {
        logout()
        navigate('/login?oauth_error=1', { replace: true })
      })
  }, [navigate, setAuth, logout])

  return (
    <div className="grid min-h-screen place-items-center bg-canvas">
      <Spinner label="Signing you in" />
    </div>
  )
}
