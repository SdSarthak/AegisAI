import { Link } from 'react-router-dom'
import { Logo } from '../components/ui'

export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col bg-canvas px-6 py-6 text-ink sm:px-10">
      <Link to="/" className="self-start text-ink">
        <Logo markClassName="h-7 w-7 text-[0.9375rem] text-brand" />
      </Link>
      <main className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center py-16">
        <p className="font-mono text-sm text-muted">404</p>
        <h1 className="display mt-2 text-[1.75rem] leading-tight">This page doesn’t exist</h1>
        <p className="mt-2 text-muted">
          The link may be old, or the page may have moved. Your AI systems and documents are where you left them.
        </p>
        <div className="mt-7 flex flex-wrap gap-2">
          <Link to="/" className="btn-primary">
            Go to the overview
          </Link>
          <Link to="/ai-systems" className="btn-secondary">
            Open AI systems
          </Link>
        </div>
      </main>
    </div>
  )
}
