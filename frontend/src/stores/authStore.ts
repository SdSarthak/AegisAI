import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { useServerStatus } from './serverStatus'
import { redirectToExpiredLogin } from '../utils/session'

export interface User {
  id: number
  email: string
  full_name: string | null
  company_name: string | null
  subscription_tier: string
  created_at?: string
}

interface AuthState {
  token: string | null
  user: User | null
  isAuthenticated: boolean
  isRevalidating: boolean
  setAuth: (token: string, user: User | null) => void
  /** Replace the signed-in user's details, after a profile change */
  setUser: (user: User) => void
  logout: () => void
  revalidateSession: () => Promise<void>
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set, get) => ({
      token: null,
      user: null,
      isAuthenticated: false,
      isRevalidating: false,
      setAuth: (token: string, user: User | null) =>
        set({ token, user, isAuthenticated: true }),
      setUser: (user: User) => set({ user }),
      logout: () =>
        set({ token: null, user: null, isAuthenticated: false }),
      revalidateSession: async () => {
        const { token } = get()
        if (!token) {
          set({ isAuthenticated: false, user: null })
          return
        }
        set({ isRevalidating: true })
        // The hosted backend sleeps when idle and takes about a minute to
        // wake. Only a 401 ends the session; anything else is retried, and
        // after two minutes the saved session is kept and pages report
        // their own errors.
        const { setWaking } = useServerStatus.getState()
        const slowTimer = setTimeout(() => setWaking(true), 4000)
        const deadline = Date.now() + 120_000
        try {
          for (let attempt = 0; ; attempt++) {
            const controller = new AbortController()
            const timeout = setTimeout(() => controller.abort(), 30_000)
            try {
              const response = await fetch('/api/v1/auth/me', {
                headers: {
                  Authorization: `Bearer ${token}`,
                },
                signal: controller.signal,
              })
              // Ignore the answer if someone signed in again meanwhile.
              if (get().token !== token) return
              if (response.ok) {
                const user = await response.json()
                set({ user, isAuthenticated: true })
                return
              }
              if (response.status === 401) {
                // Token expired or revoked
                set({ token: null, user: null, isAuthenticated: false })
                redirectToExpiredLogin()
                return
              }
            } catch {
              // Network error or timeout: the server is probably starting.
            } finally {
              clearTimeout(timeout)
            }
            setWaking(true)
            if (Date.now() >= deadline) return
            await new Promise((resolve) => setTimeout(resolve, Math.min(2000 * 2 ** attempt, 8000)))
          }
        } finally {
          clearTimeout(slowTimer)
          setWaking(false)
          set({ isRevalidating: false })
        }
      },
    }),
    {
      name: 'auth-storage',
    }
  )
)