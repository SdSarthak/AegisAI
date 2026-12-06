import { useId, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import clsx from 'clsx'
import { Badge, ErrorState, SkeletonRows } from './ui'
import { analyticsApi, type GuardAuditLog as AuditEntry } from '../services/api'
import { apiErrorMessage } from '../utils/apiError'
import { parseServerDate } from '../utils/date'
import { decisionMeta } from '../utils/guard'

const PAGE_SIZE = 20

const DECISIONS = [
  { value: '', label: 'All decisions' },
  { value: 'allow', label: 'Passed' },
  { value: 'sanitize', label: 'Sanitized' },
  { value: 'block', label: 'Blocked' },
]

const PERIODS = [
  { value: 1, label: 'Last 24 hours' },
  { value: 7, label: 'Last 7 days' },
  { value: 30, label: 'Last 30 days' },
  { value: 0, label: 'All time' },
]

/** Which layer of the guard raised the flag, in plain words. */
const DETECTED_BY: Record<string, string> = {
  none: 'Nothing',
  regex: 'Pattern rules',
  ml: 'Classifier',
  combined: 'Both',
}

const percent = (value: number | null | undefined) =>
  typeof value === 'number' && Number.isFinite(value) ? `${Math.round(value * 100)}%` : '–'

function LogRow({ entry }: { entry: AuditEntry }) {
  const decision = decisionMeta(entry.decision)
  const at = parseServerDate(entry.scanned_at || entry.created_at)
  const valid = !Number.isNaN(at.getTime())
  const patterns = entry.matched_patterns?.length ?? 0

  return (
    <tr className="border-t border-line align-top">
      <td className="whitespace-nowrap py-3 pr-4 tabular-nums text-muted">
        {valid && (
          <time dateTime={at.toISOString()} title={at.toLocaleString()}>
            {at.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}{' '}
            {at.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
          </time>
        )}
      </td>
      <td className="py-3 pr-4">
        <Badge tone={decision.tone}>{decision.label}</Badge>
      </td>
      <td className="whitespace-nowrap py-3 pr-4 tabular-nums">{percent(entry.confidence)}</td>
      <td className="hidden whitespace-nowrap py-3 pr-4 sm:table-cell">
        {DETECTED_BY[entry.detection_type] ?? entry.detection_type}
      </td>
      <td className="hidden whitespace-nowrap py-3 pr-4 capitalize md:table-cell">
        {entry.intent} <span className="text-muted">({percent(entry.ml_confidence)})</span>
      </td>
      <td className="hidden whitespace-nowrap py-3 pr-4 tabular-nums lg:table-cell">{patterns}</td>
      <td className="hidden py-3 font-mono text-[0.8125rem] text-muted lg:table-cell" title={entry.prompt_hash}>
        {entry.prompt_hash.slice(0, 10)}
      </td>
    </tr>
  )
}

/**
 * Every prompt the guard checked for the signed-in user, newest first, with
 * what each layer of the guard made of it. Prompts appear as a hash only.
 */
export default function GuardAuditLog() {
  const id = useId()
  const [decision, setDecision] = useState('')
  const [days, setDays] = useState(7)
  const [page, setPage] = useState(0)

  const { data, isPending, isError, error, refetch, isPlaceholderData } = useQuery({
    queryKey: ['guard-audit-log', decision, days, page],
    queryFn: () =>
      analyticsApi.auditLogs({
        skip: page * PAGE_SIZE,
        limit: PAGE_SIZE,
        decision: decision || undefined,
        days: days || undefined,
      }),
    placeholderData: (previous) => previous,
  })

  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1

  return (
    <section aria-labelledby={`${id}-title`} className="min-w-0 border-t border-line pt-5">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <h2 id={`${id}-title`} className="section-title">
            Prompt guard log
          </h2>
          <p className="meta mt-0.5">
            Every prompt the guard checked for you, newest first. Prompts are kept as a hash only.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <label className="sr-only" htmlFor={`${id}-decision`}>
            Decision
          </label>
          <select
            id={`${id}-decision`}
            value={decision}
            onChange={(e) => {
              setDecision(e.target.value)
              setPage(0)
            }}
            className="field w-auto py-1.5"
          >
            {DECISIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <label className="sr-only" htmlFor={`${id}-period`}>
            Period
          </label>
          <select
            id={`${id}-period`}
            value={days}
            onChange={(e) => {
              setDays(Number(e.target.value))
              setPage(0)
            }}
            className="field w-auto py-1.5"
          >
            {PERIODS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {isPending ? (
        <div>
          <p role="status" className="sr-only">
            Loading the guard log
          </p>
          <SkeletonRows rows={5} />
        </div>
      ) : isError || !data ? (
        <ErrorState
          title="Couldn't load the guard log"
          message={apiErrorMessage(error, 'Try again.')}
          onRetry={() => refetch()}
        />
      ) : data.items.length === 0 ? (
        <p className="meta border-t border-line py-6">
          {decision || days ? 'No scans match these filters.' : 'No prompts checked yet.'}
        </p>
      ) : (
        <div className={clsx(isPlaceholderData && 'opacity-60')}>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">Prompt guard log, page {page + 1} of {pages}</caption>
              <thead className="meta">
                <tr className="border-b border-line-strong">
                  <th scope="col" className="whitespace-nowrap py-2 pr-4 text-left font-normal">
                    Checked
                  </th>
                  <th scope="col" className="whitespace-nowrap py-2 pr-4 text-left font-normal">
                    Decision
                  </th>
                  <th scope="col" className="whitespace-nowrap py-2 pr-4 text-left font-normal">
                    Confidence
                  </th>
                  <th scope="col" className="hidden whitespace-nowrap py-2 pr-4 text-left font-normal sm:table-cell">
                    Flagged by
                  </th>
                  <th scope="col" className="hidden whitespace-nowrap py-2 pr-4 text-left font-normal md:table-cell">
                    Classifier
                  </th>
                  <th scope="col" className="hidden whitespace-nowrap py-2 pr-4 text-left font-normal lg:table-cell">
                    Patterns
                  </th>
                  <th scope="col" className="hidden whitespace-nowrap py-2 text-left font-normal lg:table-cell">
                    Fingerprint
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((entry) => (
                  <LogRow key={entry.id} entry={entry} />
                ))}
              </tbody>
            </table>
          </div>
          <nav aria-label="Guard log pages" className="mt-3 flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              disabled={page === 0}
              className="btn-secondary btn-sm"
            >
              Newer
            </button>
            <span className="meta">
              {data.total.toLocaleString()} {data.total === 1 ? 'scan' : 'scans'} · page {page + 1} of {pages}
            </span>
            <button
              type="button"
              onClick={() => setPage((p) => Math.min(pages - 1, p + 1))}
              disabled={page >= pages - 1}
              className="btn-secondary btn-sm"
            >
              Older
            </button>
          </nav>
        </div>
      )}
    </section>
  )
}
