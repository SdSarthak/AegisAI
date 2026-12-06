import { Suspense, useEffect, useRef, useState } from 'react'
import { Outlet, NavLink, Link, useLocation } from 'react-router-dom'
import {
  LayoutDashboard,
  Layers,
  ClipboardCheck,
  FileText,
  ShieldCheck,
  MessageCircleQuestion,
  Library,
  BarChart3,
  LogOut,
  Menu,
  Settings,
  X,
  type LucideIcon,
} from 'lucide-react'
import clsx from 'clsx'
import { useAuthStore } from '../stores/authStore'
import ThemeToggle from './ThemeToggle'
import NotificationBell from './NotificationBell'
import BackendStatus from './BackendStatus'
import { Logo, Spinner } from './ui'

interface NavItem {
  name: string
  href: string
  icon: LucideIcon
  /** Extra path prefixes that should highlight this item */
  match?: string[]
}

const NAV_GROUPS: { label?: string; items: NavItem[] }[] = [
  { items: [{ name: 'Overview', href: '/', icon: LayoutDashboard }] },
  {
    label: 'Comply',
    items: [
      { name: 'AI systems', href: '/ai-systems', icon: Layers },
      { name: 'Assess a system', href: '/classification', icon: ClipboardCheck },
      { name: 'Documents', href: '/documents', icon: FileText },
    ],
  },
  {
    label: 'Protect',
    items: [
      { name: 'Prompt guard', href: '/guard', icon: ShieldCheck },
      { name: 'Ask the regulation', href: '/rag-chat', icon: MessageCircleQuestion },
      { name: 'Library', href: '/library', icon: Library },
    ],
  },
  { label: 'Report', items: [{ name: 'Analytics', href: '/analytics', icon: BarChart3 }] },
]

function initials(name: string): string {
  const parts = name.replace(/@.*/, '').split(/[\s._-]+/).filter(Boolean)
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || 'U'
}

function isActive(pathname: string, item: NavItem): boolean {
  if (item.href === '/') return pathname === '/'
  return [item.href, ...(item.match ?? [])].some((p) => pathname === p || pathname.startsWith(`${p}/`))
}

function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { pathname } = useLocation()
  const { user } = useAuthStore()
  const workspace = user?.company_name || 'Your workspace'

  return (
    <div className="flex h-full flex-col gap-1 bg-sidebar px-3 py-4 text-sidebar-ink [&_:focus-visible]:outline-sidebar-accent">
      <Link to="/" onClick={onNavigate} className="mb-3 px-2.5 py-1 text-sidebar-ink">
        <Logo markClassName="h-7 w-7 text-[0.9375rem] text-sidebar-accent" />
      </Link>

      <div className="mb-3 rounded-md border border-sidebar-ink/20 px-2.5 py-2 text-[0.8125rem]">
        <p className="text-xs text-sidebar-muted">Workspace</p>
        <p className="truncate font-medium">{workspace}</p>
      </div>

      <nav aria-label="Main" className="flex flex-col gap-4">
        {NAV_GROUPS.map((group, gi) => (
          <div key={group.label ?? gi} className="flex flex-col gap-0.5">
            {group.label && <p className="px-2.5 pb-1 text-xs text-sidebar-muted">{group.label}</p>}
            {group.items.map((item) => {
              const active = isActive(pathname, item)
              return (
                <NavLink
                  key={item.href}
                  to={item.href}
                  end={item.href === '/'}
                  onClick={onNavigate}
                  aria-current={active ? 'page' : undefined}
                  className={clsx(
                    'flex items-center gap-2.5 rounded-md px-2.5 py-2 text-[0.875rem] transition-colors',
                    active
                      ? 'bg-sidebar-ink/15 font-medium text-sidebar-ink'
                      : 'text-sidebar-ink/85 hover:bg-sidebar-ink/10 hover:text-sidebar-ink',
                  )}
                >
                  <item.icon className="h-[1.125rem] w-[1.125rem] flex-none" strokeWidth={1.75} aria-hidden="true" />
                  {item.name}
                </NavLink>
              )
            })}
          </div>
        ))}
      </nav>

      <div className="mt-auto flex flex-col gap-3 px-2.5 pt-4 text-[0.8125rem]">
        <BackendStatus variant="sidebar" />
        <p className="text-xs text-sidebar-muted">Open source · AGPL-3.0</p>
      </div>
    </div>
  )
}

function UserMenu() {
  const { user, logout } = useAuthStore()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const name = user?.full_name || user?.email || 'Account'

  useEffect(() => {
    if (!open) return
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onClick)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onClick)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={`Account: ${name}`}
        className="grid h-8 w-8 place-items-center rounded-full bg-wash text-xs font-semibold text-brand"
      >
        {initials(name)}
      </button>
      {open && (
        <div
          role="menu"
          className="absolute right-0 top-10 z-50 w-60 rounded-lg border border-line bg-surface p-1.5 shadow-lg"
        >
          <div className="px-2.5 py-2">
            <p className="truncate text-sm font-medium text-ink">{name}</p>
            {user?.email && user.full_name && <p className="meta truncate">{user.email}</p>}
          </div>
          <div className="my-1 border-t border-line" />
          <Link
            to="/settings"
            role="menuitem"
            onClick={() => setOpen(false)}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm text-ink hover:bg-surface-2"
          >
            <Settings className="h-4 w-4 text-muted" aria-hidden="true" />
            Settings
          </Link>
          <button
            type="button"
            role="menuitem"
            onClick={logout}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm text-ink hover:bg-surface-2"
          >
            <LogOut className="h-4 w-4 text-muted" aria-hidden="true" />
            Sign out
          </button>
        </div>
      )}
    </div>
  )
}

export default function Layout() {
  const [drawerOpen, setDrawerOpen] = useState(false)
  const { pathname } = useLocation()

  useEffect(() => setDrawerOpen(false), [pathname])

  return (
    <div className="min-h-screen bg-canvas text-ink">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[60] focus:rounded-md focus:bg-surface focus:px-3 focus:py-2"
      >
        Skip to content
      </a>

      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-60 border-r border-sidebar-ink/10 lg:block">
        <Sidebar />
      </aside>

      {/* Mobile drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <button
            type="button"
            aria-label="Close menu"
            className="absolute inset-0 bg-black/40"
            onClick={() => setDrawerOpen(false)}
          />
          <div className="absolute inset-y-0 left-0 w-64">
            <Sidebar onNavigate={() => setDrawerOpen(false)} />
          </div>
          <button
            type="button"
            onClick={() => setDrawerOpen(false)}
            aria-label="Close menu"
            className="absolute left-[16.5rem] top-3 grid h-9 w-9 place-items-center rounded-md bg-surface text-ink"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
      )}

      <div className="lg:pl-60">
        <header className="sticky top-0 z-30 border-b border-line bg-canvas/90 backdrop-blur supports-[backdrop-filter]:bg-canvas/75">
          <div className="mx-auto flex h-14 max-w-page items-center gap-2 px-4 sm:px-6 lg:px-8">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open menu"
              className="btn-icon -ml-2 lg:hidden"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>
            <Link to="/" className="text-ink lg:hidden">
              <Logo markClassName="h-6 w-6 text-[0.8125rem] text-brand" />
            </Link>
            <div className="ml-auto flex items-center gap-1">
              <NotificationBell />
              <ThemeToggle />
              <div className="ml-1.5">
                <UserMenu />
              </div>
            </div>
          </div>
        </header>

        <main id="main" className="mx-auto max-w-page px-4 pb-16 pt-7 sm:px-6 lg:px-8">
          <Suspense
            fallback={
              <div className="grid min-h-[40vh] place-items-center">
                <Spinner label="Loading the page" />
              </div>
            }
          >
            <Outlet />
          </Suspense>
        </main>
      </div>
    </div>
  )
}
