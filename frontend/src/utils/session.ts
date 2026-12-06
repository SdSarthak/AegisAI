// Where to take someone after they sign in again. Kept per tab.
const RETURN_KEY = 'aegis-return-to'

// Pages that work signed out; an expired session never redirects away from them.
const PUBLIC_PATHS = ['/login', '/register', '/forgot-password', '/reset-password', '/oauth/callback']

function isSafePath(path: string | null | undefined): path is string {
  return !!path && path.startsWith('/') && !path.startsWith('//')
}

/** Open the sign-in page with the "session expired" note, remembering the current page. */
export function redirectToExpiredLogin() {
  const { pathname, search } = window.location
  if (PUBLIC_PATHS.includes(pathname)) return
  try {
    sessionStorage.setItem(RETURN_KEY, pathname + search)
  } catch {
    // Storage can be blocked; signing in then just opens the dashboard.
  }
  const target = '/login?expired=1'
  try {
    window.history.pushState({}, '', target)
    // Tell react-router the location changed.
    window.dispatchEvent(new PopStateEvent('popstate'))
  } catch {
    window.location.replace(target)
  }
}

/** The page remembered by redirectToExpiredLogin, once. */
export function takeReturnPath(): string | null {
  try {
    const path = sessionStorage.getItem(RETURN_KEY)
    sessionStorage.removeItem(RETURN_KEY)
    return isSafePath(path) ? path : null
  } catch {
    return null
  }
}

export { isSafePath }
