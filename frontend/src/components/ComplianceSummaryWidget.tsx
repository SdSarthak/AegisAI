import { useId } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { analyticsApi, type ComplianceWidgetSummary } from '../services/api'
import { ErrorState, Metric } from './ui'

const ITEMS: { key: keyof ComplianceWidgetSummary; label: string }[] = [
  { key: 'total', label: 'AI systems' },
  { key: 'compliant', label: 'Ready' },
  { key: 'pending_review', label: 'In review' },
  { key: 'high_risk', label: 'High risk' },
  { key: 'documents_missing', label: 'Without documents' },
]

/**
 * Account-wide counts from the analytics summary, as a quiet row of figures.
 * The overview page shows the same numbers in its headline, so it does not
 * render this; it stays available for other pages.
 */
export default function ComplianceSummaryWidget() {
  const titleId = useId()
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['compliance-widget-summary'],
    queryFn: () => analyticsApi.widgetSummary(),
  })

  return (
    <section aria-labelledby={titleId}>
      <div className="mb-3 flex items-baseline justify-between gap-4">
        <h2 id={titleId} className="section-title">
          Compliance summary
        </h2>
        <Link to="/ai-systems" className="link text-sm">
          View all
        </Link>
      </div>

      {isError ? (
        <ErrorState title="Unable to load the summary" onRetry={() => refetch()} />
      ) : (
        <div aria-busy={isLoading} className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {ITEMS.map((item) => (
            <Metric
              key={item.key}
              label={item.label}
              value={
                isLoading ? (
                  <span aria-hidden="true" className="skeleton my-1 block h-5 w-10" />
                ) : (
                  data?.[item.key] ?? 0
                )
              }
            />
          ))}
        </div>
      )}
    </section>
  )
}
