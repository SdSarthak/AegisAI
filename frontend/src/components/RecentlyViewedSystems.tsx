import { useId } from 'react'
import { Link } from 'react-router-dom'
import { getRecentlyViewed } from '../utils/recentlyViewed'
import { formatLastUpdated, formatRelativeTime } from '../utils/date'
import { RiskBadge } from './ui'

/** "3 days ago" for the row, the exact time for the tooltip. Null when the stored date is unreadable. */
function viewedAt(iso: string): { relative: string; exact: string } | null {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return null
  return { relative: formatRelativeTime(date).toLowerCase(), exact: formatLastUpdated(date) }
}

/** Systems the user opened lately, newest first. Renders nothing until there are some. */
export default function RecentlyViewedSystems() {
  const titleId = useId()
  const entries = getRecentlyViewed()

  if (entries.length === 0) {
    return null
  }

  return (
    <section aria-labelledby={titleId}>
      <h2 id={titleId} className="section-title mb-1">
        Recently viewed
      </h2>
      <ul>
        {entries.map((entry) => {
          const viewed = viewedAt(entry.viewed_at)
          return (
            <li key={entry.id} className="rule-row">
              <div className="min-w-0 flex-1 break-words">
                <Link
                  to={`/classification/${entry.id}`}
                  className="font-medium text-ink underline-offset-[3px] hover:underline"
                >
                  {entry.name}
                </Link>
                {viewed && (
                  <p className="meta">
                    <time dateTime={entry.viewed_at} title={viewed.exact}>
                      Viewed {viewed.relative}
                    </time>
                  </p>
                )}
              </div>
              <RiskBadge level={entry.risk_level} className="flex-none" />
            </li>
          )
        })}
      </ul>
    </section>
  )
}
