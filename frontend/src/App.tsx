import React, { Suspense, lazy, useEffect } from 'react'
import { Routes, Route, Navigate, useLocation } from 'react-router-dom'
import { Toaster } from 'react-hot-toast'
import { useAuthStore } from './stores/authStore'
import Layout from './components/Layout'
import { Spinner } from './components/ui'
import Landing from './pages/Landing'
import Login from './pages/Login'
import Register from './pages/Register'
import ForgotPassword from './pages/ForgotPassword'
import ResetPassword from './pages/ResetPassword'
import OAuthCallback from './pages/OAuthCallback'
import { useServerStatus, WAKING_MESSAGE } from './stores/serverStatus'
import NotFound from './pages/NotFound'

// Signed-in pages load on demand, so the website and sign-in pages don't
// download the editor and chart libraries. Layout shows a spinner meanwhile.
const Dashboard = lazy(() => import('./pages/Dashboard'))
const AISystems = lazy(() => import('./pages/AISystems'))
const Classification = lazy(() => import('./pages/Classification'))
const Documents = lazy(() => import('./pages/Documents'))
const DocumentDiffPage = lazy(() => import('./pages/DocumentDiffPage'))
const Notifications = lazy(() => import('./pages/Notifications'))
const Analytics = lazy(() => import('./pages/Analytics'))
const GuardConsole = lazy(() => import('./pages/GuardConsole'))
const RagChat = lazy(() => import('./pages/RagChat'))
const Library = lazy(() => import('./pages/Library'))
const AISystemDetail = lazy(() => import('./pages/AISystemDetail'))
const Settings = lazy(() => import('./pages/Settings'))
// Public: anyone with a share link can read the document, signed in or not
const SharedDocument = lazy(() => import('./pages/SharedDocument'))

function SessionCheck() {
  const waking = useServerStatus((s) => s.waking)
  return (
    <div className="grid min-h-screen place-items-center bg-canvas">
      <Spinner label={waking ? WAKING_MESSAGE : 'Checking your session'} />
    </div>
  )
}

/**
 * The app lives under "/". Signed-out visitors to "/" see the product
 * website; any other app path sends them to sign in.
 */
function AppGate({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isRevalidating } = useAuthStore()
  const { pathname } = useLocation()

  if (isRevalidating) return <SessionCheck />
  if (isAuthenticated) return <>{children}</>
  if (pathname === '/') return <Landing />
  return <Navigate to="/login" replace state={{ from: pathname }} />
}

function App() {
  const { revalidateSession } = useAuthStore()

  useEffect(() => {
    revalidateSession()
  }, [revalidateSession])

  // Follow the system theme unless the user picked one.
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const handler = (e: MediaQueryListEvent) => {
      if (!localStorage.getItem('theme')) {
        document.documentElement.classList.toggle('dark', e.matches)
      }
    }
    media.addEventListener('change', handler)
    return () => media.removeEventListener('change', handler)
  }, [])

  return (
    <>
      <Toaster
        position="top-right"
        toastOptions={{
          duration: 4000,
          className: '!bg-surface !text-ink !border !border-line !shadow-lg !text-sm',
          success: { iconTheme: { primary: 'rgb(var(--ok))', secondary: 'rgb(var(--surface))' } },
          error: { iconTheme: { primary: 'rgb(var(--danger))', secondary: 'rgb(var(--surface))' } },
        }}
      />

      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/oauth/callback" element={<OAuthCallback />} />
        <Route
          path="/shared/:token"
          element={
            <Suspense fallback={<SessionCheck />}>
              <SharedDocument />
            </Suspense>
          }
        />
        <Route
          path="/"
          element={
            <AppGate>
              <Layout />
            </AppGate>
          }
        >
          <Route index element={<Dashboard />} />
          <Route path="analytics" element={<Analytics />} />
          <Route path="ai-systems" element={<AISystems />} />
          <Route path="ai-systems/:id" element={<AISystemDetail />} />
          <Route path="classification/:systemId?" element={<Classification />} />
          <Route path="documents" element={<Documents />} />
          <Route path="documents/:id" element={<Documents />} />
          <Route path="documents/:id/diff" element={<DocumentDiffPage />} />
          <Route path="guard" element={<GuardConsole />} />
          <Route path="rag-chat" element={<RagChat />} />
          <Route path="library" element={<Library />} />
          <Route path="notifications" element={<Notifications />} />
          <Route path="settings" element={<Settings />} />
        </Route>

        <Route path="*" element={<NotFound />} />
      </Routes>
    </>
  )
}

export default App
