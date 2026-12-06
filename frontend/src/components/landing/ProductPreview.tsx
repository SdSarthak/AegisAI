import { ComplianceStatus, RiskBadge, SegmentBar } from '../ui'
import { HIGH_RISK_DEADLINE } from '../../utils/risk'

const DEADLINE = HIGH_RISK_DEADLINE.toLocaleDateString('en-GB', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
})

const SUMMARY = '4 ready, 2 in progress, 1 needs action'

const ROWS = [
  { name: 'CV screener', status: 'under_review', level: 'high' },
  { name: 'Support chatbot', status: 'compliant', level: 'limited' },
  { name: 'Webcam mood tracker', status: 'non_compliant', level: 'unacceptable' },
]

/** A still of the overview screen for the product website, filled with example data. */
export default function ProductPreview() {
  return (
    <figure className="sheet overflow-hidden text-ink">
      <figcaption className="sr-only">Preview of the AegisAI overview screen, with example data</figcaption>
      <div
        aria-hidden="true"
        className="flex items-center justify-between gap-3 border-b border-line px-4 py-2.5 text-[0.8125rem] text-muted sm:px-5"
      >
        <span>Example workspace</span>
        <span>Overview</span>
      </div>

      <div className="px-4 pb-5 pt-4 sm:px-5">
        <p className="display text-[1.1875rem] leading-snug">4 of 7 systems are ready for {DEADLINE}</p>
        <SegmentBar
          className="mt-3"
          label={SUMMARY}
          segments={[
            { value: 4, tone: 'ok' },
            { value: 2, tone: 'warn' },
            { value: 1, tone: 'danger' },
          ]}
        />
        <p aria-hidden="true" className="meta mt-2">
          {SUMMARY}
        </p>

        <ul role="list" className="mt-3">
          {ROWS.map((row) => (
            <li key={row.name} className="rule-row justify-between text-sm">
              <span className="flex min-w-0 items-center gap-3">
                <span className="truncate font-medium">{row.name}</span>
                <span className="hidden sm:block">
                  <ComplianceStatus status={row.status} />
                </span>
              </span>
              <RiskBadge level={row.level} />
            </li>
          ))}
        </ul>

        <p className="mt-3 rounded-md bg-wash px-3 py-2.5 text-sm">
          <span className="font-medium">Next step:</span> finish the assessment for Loan approval model
        </p>
      </div>
    </figure>
  )
}
