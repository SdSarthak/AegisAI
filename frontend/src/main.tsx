import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import '@fontsource-variable/archivo/wdth.css'
import '@fontsource-variable/public-sans'
import App from './App'
import { useAuthStore } from './stores/authStore'
import { clearRecentlyViewed } from './utils/recentlyViewed'
import './index.css'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5, // 5 minutes
      retry: 1,
    },
  },
})

// On a shared browser the next person may sign in to another account: when
// someone signs out, or another account signs in, drop what the last one saw.
useAuthStore.subscribe((state, previous) => {
  const signedOut = previous.token !== null && state.token === null
  const otherAccount = state.user !== null && previous.user !== null && state.user.id !== previous.user.id
  if (signedOut || otherAccount) {
    queryClient.clear()
    clearRecentlyViewed()
  }
})

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  </React.StrictMode>,
)
