import { useState, useEffect } from 'react'
import { Sun, Moon } from 'lucide-react'
import clsx from 'clsx'

export default function ThemeToggle({ className }: { className?: string }) {
  const [isDark, setIsDark] = useState(() =>
    typeof document !== 'undefined' ? document.documentElement.classList.contains('dark') : false,
  )

  // Keep in sync with the DOM, which App.tsx also updates when the system theme changes.
  useEffect(() => {
    const observer = new MutationObserver(() => {
      setIsDark(document.documentElement.classList.contains('dark'))
    })
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    return () => observer.disconnect()
  }, [])

  const toggleTheme = () => {
    const next = !isDark
    setIsDark(next)
    document.documentElement.classList.toggle('dark', next)
    localStorage.setItem('theme', next ? 'dark' : 'light')
  }

  const label = isDark ? 'Switch to light theme' : 'Switch to dark theme'

  return (
    <button type="button" onClick={toggleTheme} className={clsx('btn-icon', className)} aria-label={label} title={label}>
      {isDark ? <Sun className="h-[1.125rem] w-[1.125rem]" aria-hidden="true" /> : <Moon className="h-[1.125rem] w-[1.125rem]" aria-hidden="true" />}
    </button>
  )
}
