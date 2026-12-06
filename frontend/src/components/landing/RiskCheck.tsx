import { useId, useState } from 'react'
import { Link } from 'react-router-dom'
import { CalendarClock } from 'lucide-react'
import { Stamp } from '../ui'
import { RISK, type RiskLevel } from '../../utils/risk'

interface Sample {
  id: string
  label: string
  level: RiskLevel
  /** Why this use lands in its tier: plain words, then the reference */
  basis: string
}

const SAMPLES: Sample[] = [
  { id: 'cv', label: 'Screens job applicants’ CVs', level: 'high', basis: 'Annex III, employment and hiring' },
  { id: 'loan', label: 'Decides who gets a loan', level: 'high', basis: 'Annex III, access to essential services' },
  { id: 'chat', label: 'Answers customers in a chat window', level: 'limited', basis: 'Article 50, transparency' },
  { id: 'spam', label: 'Filters spam out of an inbox', level: 'minimal', basis: 'No AI Act rules specific to this use' },
  {
    id: 'emotion',
    label: 'Reads employees’ moods through their webcams',
    level: 'unacceptable',
    basis: 'Article 5, unacceptable risk',
  },
]

/** Sample first question for the product website: pick a use, get a stamped first read. */
export default function RiskCheck() {
  const [selectedId, setSelectedId] = useState(SAMPLES[0].id)
  const name = useId()
  const sample = SAMPLES.find((s) => s.id === selectedId) ?? SAMPLES[0]
  const meta = RISK[sample.level]

  return (
    <div className="sheet overflow-hidden">
      <div className="px-4 pb-5 pt-4 sm:px-6 sm:pt-5">
        <fieldset className="min-w-0">
          <legend className="font-medium text-ink">What does your AI system do?</legend>
          <div className="mt-3 grid gap-2">
            {SAMPLES.map((s) => (
              <label key={s.id} className="choice">
                <input
                  type="radio"
                  name={name}
                  value={s.id}
                  checked={s.id === selectedId}
                  onChange={() => setSelectedId(s.id)}
                  className="h-4 w-4 flex-none accent-brand"
                />
                <span className="min-w-0">{s.label}</span>
              </label>
            ))}
          </div>
        </fieldset>
      </div>

      <div className="border-t border-line bg-canvas px-4 py-5 sm:px-6">
        <div className="flex flex-col-reverse items-start gap-4 sm:flex-row sm:justify-between sm:gap-6">
          <div aria-live="polite" aria-atomic="true" className="min-w-0">
            <p className="display text-[1.375rem] leading-tight">{meta.label}</p>
            <p className="meta mt-1">{sample.basis}</p>
            <p className="mt-3 flex items-center gap-2 text-sm text-ink">
              <CalendarClock className="h-4 w-4 flex-none" strokeWidth={1.75} aria-hidden="true" />
              {meta.when}
            </p>
          </div>
          {/* Keyed so the stamp lands again on every change */}
          <Stamp key={sample.id} text={meta.stamp} tone={meta.tone} className="mr-1 mt-1 flex-none self-end sm:self-start" />
        </div>

        <p className="mt-5 text-sm font-medium text-ink">What you’d have to do</p>
        <ul className="mt-2 max-w-[60ch] list-disc space-y-1 pl-5 text-[0.9375rem] marker:text-muted">
          {meta.duties.map((duty) => (
            <li key={duty}>{duty}</li>
          ))}
        </ul>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
          <p className="meta">A first read, not legal advice.</p>
          <Link to="/register" className="btn-primary btn-sm">
            Get the full assessment
          </Link>
        </div>
      </div>
    </div>
  )
}
