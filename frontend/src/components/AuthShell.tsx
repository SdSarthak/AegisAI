import { type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Logo } from './ui'
import ThemeToggle from './ThemeToggle'
import { RISK, RISK_ORDER } from '../utils/risk'

// Fixed colours: this panel is navy in both themes, so the theme's risk
// tokens (dark red on white in light mode) would not be readable here.
const ON_NAVY: Record<string, string> = {
  unacceptable: 'bg-[#FF7B6C] text-[#0F1733]',
  high: 'bg-[#FF7B6C]/15 text-[#FF9C90]',
  limited: 'bg-[#F0B95A]/15 text-[#F0B95A]',
  minimal: 'bg-[#6CD3A3]/15 text-[#6CD3A3]',
}

const TIER_LINES: Record<string, { meaning: string; ref: string }> = {
  unacceptable: { meaning: 'Banned practices. Cannot be used in the EU.', ref: 'Art. 5' },
  high: { meaning: 'Risk management, documentation, human oversight.', ref: 'Art. 6, Annex III' },
  limited: { meaning: 'Tell people they are dealing with an AI.', ref: 'Art. 50' },
  minimal: { meaning: 'No specific duties.', ref: '' },
}

/** Split layout shared by sign in and register: the form on the left, what AegisAI does on the right. */
export default function AuthShell({ children, footer }: { children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-surface text-ink lg:flex-row">
      <div className="flex flex-1 flex-col px-6 py-6 sm:px-10">
        <div className="flex items-center justify-between">
          <Link to="/" className="text-ink">
            <Logo markClassName="h-7 w-7 text-[0.9375rem] text-brand" />
          </Link>
          <ThemeToggle />
        </div>
        <main className="mx-auto flex w-full max-w-[23.75rem] flex-1 flex-col justify-center py-12">{children}</main>
        <p className="meta">{footer ?? 'Open source under AGPL-3.0. Run it yourself or use the hosted version.'}</p>
      </div>

      <aside className="flex flex-col justify-center gap-9 bg-sidebar px-6 py-12 text-sidebar-ink sm:px-12 lg:w-[46%] lg:px-14">
        <p className="display max-w-[30ch] text-[1.625rem] leading-snug !text-sidebar-ink sm:text-[1.75rem]">
          Know which of your AI systems are high-risk under the EU AI Act, and what each one still needs.
        </p>
        <ul className="max-w-[34rem] border-t border-sidebar-ink/20">
          {RISK_ORDER.map((level) => (
            <li key={level} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-sidebar-ink/15 py-3">
              <span className="w-28 flex-none">
                <span className={`badge ${ON_NAVY[level]}`}>{RISK[level].label}</span>
              </span>
              <span className="min-w-0 flex-1 text-[0.875rem] text-sidebar-ink/90">{TIER_LINES[level].meaning}</span>
              {TIER_LINES[level].ref && (
                <span className="font-mono text-xs text-sidebar-muted">{TIER_LINES[level].ref}</span>
              )}
            </li>
          ))}
        </ul>
        <p className="max-w-[34rem] text-[0.875rem] text-sidebar-muted">
          Assess each system in plain questions, keep the evidence in one place, and check prompts for injection
          before they reach your models. High-risk duties apply from December 2027.
        </p>
      </aside>
    </div>
  )
}
